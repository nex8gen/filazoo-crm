begin;
set local lock_timeout = '5s';

create table public.workspace_website_performance (
  workspace_id uuid not null default crm_tenancy.workspace_id() references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('session', 'LCP', 'INP', 'CLS')),
  sample_id text not null check (sample_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  value double precision,
  recorded_at timestamptz not null default now(),
  primary key (workspace_id, kind, sample_id),
  check (
    (kind = 'session' and value is null)
    or (kind in ('LCP', 'INP') and value is not null and value between 0 and 600000)
    or (kind = 'CLS' and value is not null and value between 0 and 100)
  )
);
create index workspace_website_performance_window_idx on public.workspace_website_performance(workspace_id, recorded_at);
create index workspace_website_performance_retention_idx on public.workspace_website_performance(recorded_at);
alter table public.workspace_website_performance enable row level security;
revoke all on public.workspace_website_performance from public, anon, authenticated, crm_workspace_server;
grant select, insert, update(value) on public.workspace_website_performance to crm_workspace_server;
create policy workspace_website_performance_scope on public.workspace_website_performance to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));

create table public.workspace_website_performance_limits (
  workspace_id uuid not null default crm_tenancy.workspace_id() references public.workspaces(id) on delete cascade,
  rate_key text not null check (rate_key ~ '^[0-9a-f]{64}$'),
  bucket timestamptz not null,
  hits integer not null check (hits between 1 and 240),
  primary key (workspace_id, rate_key, bucket)
);
create index workspace_website_performance_limits_retention_idx on public.workspace_website_performance_limits(bucket);
alter table public.workspace_website_performance_limits enable row level security;
revoke all on public.workspace_website_performance_limits from public, anon, authenticated, crm_workspace_server;
grant select, insert, update(hits) on public.workspace_website_performance_limits to crm_workspace_server;
create policy workspace_website_performance_limits_scope on public.workspace_website_performance_limits to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));

create function public.record_workspace_website_performance(p_kind text, p_sample_id text, p_value double precision, p_rate_key text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  tenant uuid := crm_tenancy.workspace_id();
  accepted boolean;
begin
  -- A valid rendered page ticket can outlive the publication that issued it.
  if not exists (
    select 1 from public.workspace_portal_designs
    where workspace_id = tenant and singleton and published is not null
  ) then return false; end if;

  insert into public.workspace_website_performance_limits as limits (workspace_id, rate_key, bucket, hits)
    values (tenant, p_rate_key, date_bin(interval '15 minutes', now(), timestamptz '2020-01-01 00:00+00'), 1)
    on conflict (workspace_id, rate_key, bucket) do update set hits = limits.hits + 1
    where limits.hits < 240
    returning true into accepted;
  if accepted is distinct from true then return false; end if;

  insert into public.workspace_website_performance as sample (workspace_id, kind, sample_id, value)
    values (tenant, p_kind, p_sample_id, p_value)
    on conflict (workspace_id, kind, sample_id) do update set value = excluded.value
    where sample.value is distinct from excluded.value;
  return true;
end $$;

create function public.read_workspace_website_performance()
returns table(lcp_ms double precision, inp_ms double precision, cls double precision, sessions bigint)
language sql stable security invoker set search_path = '' as $$
  select percentile_cont(0.75) within group (order by value) filter (where kind = 'LCP'),
    percentile_cont(0.75) within group (order by value) filter (where kind = 'INP'),
    percentile_cont(0.75) within group (order by value) filter (where kind = 'CLS'),
    count(*) filter (where kind = 'session')
  from public.workspace_website_performance
  where workspace_id = (select crm_tenancy.workspace_id()) and recorded_at >= now() - interval '30 days';
$$;

revoke all on function public.record_workspace_website_performance(text, text, double precision, text),
  public.read_workspace_website_performance() from public, anon, authenticated;
grant execute on function public.record_workspace_website_performance(text, text, double precision, text),
  public.read_workspace_website_performance() to crm_workspace_server, service_role;

create extension if not exists pg_cron;
select cron.schedule('filazoo-website-performance-retention', '17 * * * *', $job$
  delete from public.workspace_website_performance_limits where bucket < now() - interval '2 hours';
  delete from public.workspace_website_performance where recorded_at < now() - interval '35 days';
$job$);
notify pgrst, 'reload schema';
commit;
