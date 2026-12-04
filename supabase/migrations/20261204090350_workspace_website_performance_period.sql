begin;
set local lock_timeout = '5s';

create function public.read_workspace_website_performance_period(p_days integer)
returns table(lcp_ms double precision, inp_ms double precision, cls double precision, sessions bigint, trend jsonb)
language plpgsql stable security invoker set search_path = '' as $$
declare
  window_end timestamptz := now();
  window_start timestamptz;
  last_bucket timestamptz := window_end - interval '24 hours';
begin
  if p_days is null or p_days not in (7, 14, 30) then
    raise exception 'Unsupported website performance period' using errcode = '22023';
  end if;
  window_start := window_end - p_days * interval '24 hours';

  return query
  with samples as (
    select least(date_bin(interval '24 hours', sample.recorded_at, window_start), last_bucket) as bucket,
      sample.kind, sample.value
    from public.workspace_website_performance as sample
    where sample.workspace_id = (select crm_tenancy.workspace_id())
      and sample.recorded_at between window_start and window_end
  ), statistics as (
    select sample.bucket,
      percentile_cont(0.75) within group (order by sample.value) filter (where sample.kind = 'LCP') as lcp_ms,
      percentile_cont(0.75) within group (order by sample.value) filter (where sample.kind = 'INP') as inp_ms,
      percentile_cont(0.75) within group (order by sample.value) filter (where sample.kind = 'CLS') as cls,
      count(*) filter (where sample.kind = 'session') as sessions
    from samples as sample
    group by grouping sets ((sample.bucket), ())
  ), daily_trend as (
    select jsonb_agg(jsonb_build_object(
      'lcp_ms', daily.lcp_ms,
      'inp_ms', daily.inp_ms,
      'cls', daily.cls,
      'sessions', coalesce(daily.sessions, 0)
    ) order by buckets.start) as points
    from generate_series(window_start, last_bucket, interval '24 hours') as buckets(start)
    left join statistics as daily on daily.bucket = buckets.start
  )
  select totals.lcp_ms, totals.inp_ms, totals.cls, totals.sessions, daily_trend.points
  from statistics as totals cross join daily_trend
  where totals.bucket is null;
end $$;

revoke all on function public.read_workspace_website_performance_period(integer) from public, anon, authenticated;
grant execute on function public.read_workspace_website_performance_period(integer) to crm_workspace_server, service_role;

notify pgrst, 'reload schema';
commit;
