begin;
set local lock_timeout = '5s';

create table public.lead_catalog_companies (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique check (source_key = btrim(source_key) and length(source_key) between 1 and 512),
  company_key text not null check (company_key = btrim(company_key) and octet_length(company_key) between 1 and 512),
  name text not null check (name = btrim(name) and length(name) between 1 and 500),
  country text not null check (country = btrim(country) and length(country) between 1 and 100),
  city text check (city = btrim(city) and length(city) between 1 and 160),
  category text check (category = btrim(category) and length(category) between 1 and 160),
  website text check (length(website) between 1 and 2000)
);
create index lead_catalog_company_market_idx
  on public.lead_catalog_companies (country, category, company_key)
  where category is not null;

alter table public.lead_catalog_companies enable row level security;
revoke all on public.lead_catalog_companies from public, anon, authenticated, crm_workspace_server, service_role;
grant select on public.lead_catalog_companies to crm_workspace_server;
grant select, insert, update on public.lead_catalog_companies to service_role;
-- The tenancy pre-request hook validates the actor's active membership before
-- granting the workspace server role. Keep background requests without an actor out.
create policy lead_catalog_member_read on public.lead_catalog_companies for select to crm_workspace_server
  using (
    (select nullif(current_setting('crm.workspace_id', true), '')) is not null
    and (select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-crm-user-id', '')) is not null
  );

create function public.read_lead_catalog_facets(p_workspace_id uuid, p_country text default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(labels.label order by labels.label), '[]'::jsonb)
  from (
    select distinct c.country as label
    from public.lead_catalog_companies as c
    where p_country is null and c.category is not null
      and p_workspace_id = (select crm_tenancy.workspace_id())
    union all
    select distinct c.category as label
    from public.lead_catalog_companies as c
    where c.country = p_country and c.category is not null
      and p_workspace_id = (select crm_tenancy.workspace_id())
  ) as labels;
$$;

create function public.search_lead_catalog_companies(
  p_workspace_id uuid, p_country text, p_categories text[], p_page integer default 1
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as materialized (
    select distinct on (c.company_key) c.id, c.name, c.country, c.city, c.category, c.website
    from public.lead_catalog_companies as c
    where p_workspace_id = (select crm_tenancy.workspace_id())
      and c.country = p_country and c.category is not null and c.category = any(p_categories)
      and cardinality(p_categories) between 1 and 8
    order by c.company_key, array_position(p_categories, c.category), c.id
  ), bounds as (
    select count(*) as total,
      greatest(1, least(coalesce(p_page, 1), 10000, ((count(*) + 24) / 25)))::integer as page
    from matches
  )
  select jsonb_build_object('total', b.total, 'page', b.page, 'pageSize', 25,
    'companies', coalesce((
      select jsonb_agg(to_jsonb(result) order by result.name, result.id)
      from (select * from matches order by name, id limit 25 offset (b.page - 1) * 25) as result
    ), '[]'::jsonb))
  from bounds as b;
$$;

revoke all on function public.read_lead_catalog_facets(uuid, text),
  public.search_lead_catalog_companies(uuid, text, text[], integer) from public, anon, authenticated, service_role;
grant execute on function public.read_lead_catalog_facets(uuid, text),
  public.search_lead_catalog_companies(uuid, text, text[], integer) to crm_workspace_server;
notify pgrst, 'reload schema';
commit;
