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

  insert into public.workspace_website_performance(workspace_id, kind, sample_id, value, recorded_at)
    values (site_a, 'LCP', 'cutoff-page', 0, now() - interval '168 hours'),
      (site_a, 'session', 'cutoff-visit', null, now() - interval '168 hours'),
      (site_a, 'INP', 'before-cutoff', 80, now() - interval '168 hours' - interval '1 microsecond'),
      (site_a, 'session', 'previous-visit', null, now() - interval '240 hours'),
      (site_a, 'session', 'older-visit', null, now() - interval '600 hours'),
      (site_a, 'INP', 'future-page', 1000, now() + interval '1 hour');

  select * into stats from public.read_workspace_website_performance_period(7);
  if stats.sessions <> 3 or stats.lcp_ms is distinct from 300::double precision
    or stats.inp_ms is not null or stats.cls is distinct from 0::double precision
    or jsonb_array_length(stats.trend) <> 7
    or (stats.trend -> 0) is distinct from '{"lcp_ms":0,"inp_ms":null,"cls":null,"sessions":1}'::jsonb
    or (stats.trend -> 1) is distinct from '{"lcp_ms":null,"inp_ms":null,"cls":null,"sessions":0}'::jsonb
    or (stats.trend -> 6) is distinct from '{"lcp_ms":350,"inp_ms":null,"cls":0,"sessions":2}'::jsonb then
    raise exception 'Incorrect seven-day range, percentiles, or trend buckets: %', stats;
  end if;

  select * into stats from public.read_workspace_website_performance_period(14);
  if stats.sessions <> 4 or stats.inp_ms is distinct from 80::double precision
    or jsonb_array_length(stats.trend) <> 14 or (stats.trend -> 4 -> 'sessions') is distinct from '1'::jsonb then
    raise exception 'Incorrect fourteen-day range or trend buckets: %', stats;
  end if;

  select * into stats from public.read_workspace_website_performance_period(30);
  if stats.sessions <> 5 or stats.inp_ms is distinct from 80::double precision
    or jsonb_array_length(stats.trend) <> 30 or (stats.trend -> 5 -> 'sessions') is distinct from '1'::jsonb then
    raise exception 'Incorrect thirty-day range or trend buckets: %', stats;
  end if;

  begin
    perform public.read_workspace_website_performance_period(90);
    raise exception 'Accepted an unsupported website performance period';
  exception when invalid_parameter_value then null; end;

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
  select * into stats from public.read_workspace_website_performance_period(7);
  if stats.sessions <> 0 or stats.inp_ms is distinct from 2000::double precision or stats.lcp_ms is not null
    or (stats.trend -> 6) is distinct from '{"lcp_ms":null,"inp_ms":2000,"cls":null,"sessions":0}'::jsonb then
    raise exception 'Trend metrics were not isolated between workspaces: %', stats;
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
    or has_function_privilege('authenticated', 'public.read_workspace_website_performance()', 'execute')
    or has_function_privilege('anon', 'public.read_workspace_website_performance_period(integer)', 'execute')
    or has_function_privilege('authenticated', 'public.read_workspace_website_performance_period(integer)', 'execute') then
    raise exception 'Unexpected direct Data API privileges';
  end if;
end $$;
rollback;
