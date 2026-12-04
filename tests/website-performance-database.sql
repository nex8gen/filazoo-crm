-- Rollback-only verification using synthetic website traffic.
begin;
do $$
declare
  site_a uuid := gen_random_uuid();
  site_b uuid := gen_random_uuid();
  stats record;
  source_key text := repeat('a', 64);
begin
  insert into public.workspaces(id, name, slug) values
    (site_a, 'Performance test A', 'performance-test-' || site_a),
    (site_b, 'Performance test B', 'performance-test-' || site_b);
  insert into public.workspace_portal_designs(workspace_id, draft, published, published_at)
    values (site_a, '{}', '{}', now());
  insert into public.workspace_website_performance(workspace_id, kind, sample_id, value, recorded_at)
    values (site_a, 'LCP', 'old-page', 10000, now() - interval '31 days'),
      (site_a, 'session', 'old-session', null, now() - interval '31 days'),
      (site_b, 'INP', 'other-page', 2000, now());

  perform set_config('crm.workspace_id', site_a::text, true);
  perform set_config('role', 'crm_workspace_server', true);
  perform public.record_workspace_website_performance('session', 'visit-a', null, source_key);
  perform public.record_workspace_website_performance('session', 'visit-a', null, source_key);
  perform public.record_workspace_website_performance('session', 'visit-b', null, source_key);
  perform public.record_workspace_website_performance('LCP', 'page-1', 100, source_key);
  perform public.record_workspace_website_performance('LCP', 'page-2', 200, source_key);
  perform public.record_workspace_website_performance('LCP', 'page-3', 300, source_key);
  perform public.record_workspace_website_performance('LCP', 'page-4', 600, source_key);
  perform public.record_workspace_website_performance('LCP', 'page-4', 500, source_key);
  perform public.record_workspace_website_performance('CLS', 'page-1', 0, source_key);
  select * into stats from public.read_workspace_website_performance();
  if stats.sessions <> 2 or stats.lcp_ms is distinct from 350::double precision
    or stats.inp_ms is not null or stats.cls is distinct from 0::double precision then
    raise exception 'Incorrect workspace percentile, deduplication, or 30-day filtering: %', stats;
  end if;
  if exists (select 1 from public.workspace_website_performance where workspace_id = site_b) then
    raise exception 'Direct read crossed workspace boundary';
  end if;
  begin
    insert into public.workspace_website_performance(workspace_id, kind, sample_id, value)
      values (site_b, 'CLS', 'foreign-page', 0);
    raise exception 'Direct write crossed workspace boundary';
  exception when insufficient_privilege then null; end;

  for attempt in 1..240 loop
    if not public.record_workspace_website_performance('session', 'visit-a', null, repeat('b', 64)) then
      raise exception 'Throttled before reaching the limit';
    end if;
  end loop;
  if public.record_workspace_website_performance('session', 'blocked', null, repeat('b', 64)) then
    raise exception 'Accepted a report above the rate limit';
  end if;

  perform set_config('crm.workspace_id', site_b::text, true);
  select * into stats from public.read_workspace_website_performance();
  if stats.sessions <> 0 or stats.inp_ms is distinct from 2000::double precision or stats.lcp_ms is not null then
    raise exception 'Metrics were not isolated between workspaces: %', stats;
  end if;
  if public.record_workspace_website_performance('session', 'unpublished', null, source_key) then
    raise exception 'Accepted traffic for an unpublished site';
  end if;
end $$;
reset role;

do $$
begin
  if has_table_privilege('anon', 'public.workspace_website_performance', 'select')
    or has_table_privilege('authenticated', 'public.workspace_website_performance', 'insert')
    or has_function_privilege('anon', 'public.record_workspace_website_performance(text,text,double precision,text)', 'execute')
    or has_function_privilege('authenticated', 'public.read_workspace_website_performance()', 'execute') then
    raise exception 'Unexpected direct Data API privileges';
  end if;
end $$;
rollback;
