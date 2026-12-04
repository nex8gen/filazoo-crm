begin;
set local lock_timeout = '5s';

-- Storage probes insert a row in a rolled-back transaction or savepoint
-- before Storage knows the actual size. Check quota when the real size arrives.
create or replace function crm_billing.enforce_document_storage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  workspace_id uuid;
  cap bigint;
  used bigint;
  bytes bigint;
  previous bigint := 0;
begin
  if new.bucket_id <> 'workspace-documents' or new.metadata->>'size' is null then
    return new;
  end if;

  begin
    workspace_id := split_part(new.name, '/', 1)::uuid;
  exception when invalid_text_representation then
    return new;
  end;

  perform pg_advisory_xact_lock(hashtextextended(workspace_id::text, 1));
  cap := (crm_billing.entitlement(workspace_id)#>>'{limits,documentBytes}')::bigint;
  if cap is null then return new; end if;

  bytes := (new.metadata->>'size')::bigint;
  if tg_op = 'UPDATE' and old.bucket_id = new.bucket_id and old.name = new.name then
    previous := coalesce((old.metadata->>'size')::bigint, 0);
    if bytes <= previous then return new; end if;
  end if;

  select coalesce(sum((metadata->>'size')::bigint), 0) into used
  from storage.objects
  where bucket_id = 'workspace-documents' and name like workspace_id::text || '/%';

  if used - previous + bytes > cap then
    raise exception 'Plan limit reached: document storage. Remove unused files or add capacity.';
  end if;
  return new;
end $$;

-- Keep the size mandatory for persisted objects. Read the row as it stands at
-- commit so that temporary, rolled-back, or subsequently completed rows pass.
create function crm_billing.require_document_storage_size() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  object_name text;
  workspace_id uuid;
begin
  select name into object_name
  from storage.objects
  where id = new.id and bucket_id = 'workspace-documents' and metadata->>'size' is null;
  if not found then return null; end if;

  begin
    workspace_id := split_part(object_name, '/', 1)::uuid;
  exception when invalid_text_representation then
    return null;
  end;

  perform pg_advisory_xact_lock(hashtextextended(workspace_id::text, 1));
  if crm_billing.entitlement(workspace_id)#>>'{limits,documentBytes}' is not null then
    raise exception 'Document upload size is required';
  end if;
  return null;
end $$;

revoke all on function crm_billing.require_document_storage_size() from public;

create constraint trigger require_document_storage_size
after insert or update of id, metadata, name, bucket_id on storage.objects
deferrable initially deferred
for each row
when (new.bucket_id = 'workspace-documents' and new.metadata->>'size' is null)
execute function crm_billing.require_document_storage_size();

commit;
