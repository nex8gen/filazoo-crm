-- Exercise storage metadata on a migrated development database as postgres.
-- All fixtures are rolled back. No file is uploaded.
begin;

do $$
declare
  actor uuid := gen_random_uuid();
  workspace_id uuid;
  purchase jsonb;
  cap bigint;
  other_bucket text := 'storage-probe-test-' || gen_random_uuid()::text;
  image_path text;
  denied boolean;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data)
    values (actor, actor || '@storage-probe.invalid', now(), '{}');
  purchase := public.create_current_package_subscription_order(
    actor, null, 'Document storage probe test', 'starter', 1, 'subscription',
    'FZ' || replace(gen_random_uuid()::text, '-', ''), 1
  );
  workspace_id := (purchase->>'workspace_id')::uuid;
  perform public.confirm_subscription_payment(
    purchase->>'out_trade_no', '202612040000001973', 13900, 'TRADE_SUCCESS'
  );
  cap := (crm_billing.entitlement(workspace_id)#>>'{limits,documentBytes}')::bigint;
  if cap is null or cap < 3 then raise exception 'FAIL: missing fixture document allowance'; end if;

  image_path := workspace_id || '/website-images/' || gen_random_uuid() || '.webp';
  insert into storage.objects(bucket_id, name, metadata)
    values ('workspace-documents', workspace_id || '/other-document', jsonb_build_object('size', cap - 2));

  -- A signed URL probe has no metadata. The direct upload probe has a
  -- content-length hint instead of the backend-verified size.
  begin
    insert into storage.objects(bucket_id, name) values ('workspace-documents', image_path);
    insert into storage.objects(bucket_id, name, metadata)
      values ('workspace-documents', image_path || '.probe', '{"mimetype":"image/webp","contentLength":10}');
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
  if exists (select 1 from storage.objects where name in (image_path, image_path || '.probe')) then
    raise exception 'FAIL: permission probes persisted';
  end if;

  -- The backend supplies its verified size on commit. The probe size hint
  -- does not count against the allowance.
  insert into storage.objects(bucket_id, name, metadata)
    values ('workspace-documents', image_path, '{"size":2,"mimetype":"image/webp"}');

  denied := false;
  begin
    insert into storage.objects(bucket_id, name, metadata)
      values ('workspace-documents', workspace_id || '/over-quota', '{"size":1}');
  exception when raise_exception then
    denied := sqlerrm like 'Plan limit reached: document storage.%';
  end;
  if not denied then raise exception 'FAIL: completed upload exceeded document quota'; end if;

  denied := false;
  begin
    update storage.objects set metadata = '{"contentLength":2}' where name = image_path;
    set constraints storage.require_document_storage_size immediate;
  exception when raise_exception then
    denied := sqlerrm = 'Document upload size is required';
  end;
  if not denied then raise exception 'FAIL: committed update removed the verified size'; end if;

  denied := false;
  begin
    insert into storage.objects(bucket_id, name, metadata)
      values ('workspace-documents', workspace_id || '/missing-size', '{"contentLength":1}');
    set constraints storage.require_document_storage_size immediate;
  exception when raise_exception then
    denied := sqlerrm = 'Document upload size is required';
  end;
  if not denied then raise exception 'FAIL: committed insert omitted the verified size'; end if;

  update storage.objects set metadata = '{"size":1}' where name = image_path;
  insert into storage.objects(bucket_id, name)
    values ('workspace-documents', workspace_id || '/completed-in-transaction');
  update storage.objects set metadata = '{"size":1}' where name = workspace_id || '/completed-in-transaction';
  insert into storage.buckets(id, name) values (other_bucket, other_bucket);
  insert into storage.objects(bucket_id, name) values (other_bucket, workspace_id || '/untracked-object');
  set constraints storage.require_document_storage_size immediate;

  if (select sum((metadata->>'size')::bigint) from storage.objects
      where bucket_id = 'workspace-documents' and name like workspace_id::text || '/%') <> cap then
    raise exception 'FAIL: final document usage did not match the verified sizes';
  end if;
end $$;

rollback;
select 'Document storage upload probes, final quota and size checks passed' as result;
