begin;
set local lock_timeout = '5s';

create index lead_catalog_company_market_key_idx
  on public.lead_catalog_companies (country, company_key)
  where category is not null;

create function public.lookup_lead_catalog(
  p_workspace_id uuid, p_country text, p_query text, p_mode text,
  p_precise boolean, p_page integer, p_exact_categories text[] default '{}'
)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_query text := lower(btrim(p_query));
begin
  if p_workspace_id is distinct from crm_tenancy.workspace_id() then
    raise insufficient_privilege;
  end if;
  if p_query is null or length(v_query) not between 2 and 160
    or p_country is null or length(p_country) not between 1 and 100
    or p_mode is null or p_mode not in ('companies', 'contacts')
    or p_precise is null or p_page is null or p_page not between 1 and 10000 then
    raise invalid_parameter_value;
  end if;

  if p_mode = 'companies' then
    return (
      with matches as materialized (
        select distinct on (c.company_key)
          c.id, c.name, c.country, c.city, c.category, c.website,
          lower(c.name) = v_query as exact_name
        from public.lead_catalog_companies as c
        where c.country = p_country and c.category is not null
          and (
            case when p_precise then
              lower(c.name) = v_query
              or lower(c.category) = v_query
              or c.category = any(p_exact_categories)
              or exists (
                select 1
                from public.lead_catalog_company_profiles as p
                cross join lateral unnest(p.products) as product(value)
                where p.company_key = c.company_key and lower(btrim(product.value)) = v_query
              )
            else position(v_query in lower(c.name)) > 0 end
          )
        order by c.company_key, exact_name desc, (c.website is not null) desc, c.id
      ), bounds as (
        select count(*) as total, coalesce(bool_or(exact_name), false) as exact_name_match,
          greatest(1, least(p_page, (count(*) + 24) / 25))::integer as page
        from matches
      )
      select jsonb_build_object('total', b.total, 'page', b.page, 'pageSize', 25,
        'exactNameMatch', b.exact_name_match, 'companies', coalesce((
          select jsonb_agg(to_jsonb(result) - 'exact_name' order by result.exact_name desc, result.name, result.id)
          from (
            select * from matches order by exact_name desc, name, id limit 25 offset (b.page - 1) * 25
          ) as result
        ), '[]'::jsonb))
      from bounds as b
    );
  end if;

  return (
    with companies as materialized (
      select distinct on (c.company_key)
        c.company_key, c.id, c.name, c.country, c.city, c.category, c.website,
        case when p_precise then lower(c.name) = v_query
          else position(v_query in lower(c.name)) > 0 end as matched_name
      from public.lead_catalog_companies as c
      where c.country = p_country and c.category is not null
      order by c.company_key, matched_name desc, (c.website is not null) desc, c.id
    ), matches as materialized (
      select d.id, d.name, d.role, d.emails, d.phones, d.faxes, c.name as company_name,
        to_jsonb(c) - array['company_key','matched_name'] as company
      from companies as c
      join public.lead_catalog_contacts as d on d.company_key = c.company_key
      where c.matched_name
        or case when p_precise then lower(d.name) = v_query
          else position(v_query in lower(d.name)) > 0 end
        or exists (
          select 1 from unnest(d.emails) as email(value)
          where case when p_precise then lower(email.value) = v_query
            else position(v_query in lower(email.value)) > 0 end
        )
    ), bounds as (
      select count(*) as total, greatest(1, least(p_page, (count(*) + 24) / 25))::integer as page
      from matches
    )
    select jsonb_build_object('total', b.total, 'page', b.page, 'pageSize', 25,
      'contacts', coalesce((
        select jsonb_agg(to_jsonb(result) - 'company_name' order by result.name, result.company_name, result.id)
        from (select * from matches order by name, company_name, id limit 25 offset (b.page - 1) * 25) as result
      ), '[]'::jsonb))
    from bounds as b
  );
end;
$$;

create function public.read_lead_catalog_totals(p_workspace_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with companies as materialized (
    select distinct c.company_key, c.country
    from public.lead_catalog_companies as c
    where c.category is not null
      and p_workspace_id = (select crm_tenancy.workspace_id())
  )
  select jsonb_build_object('companies', count(distinct company_key),
    'countries', count(distinct country), 'contacts', (
      select count(*) from public.lead_catalog_contacts as d
      where exists (select 1 from companies as c where c.company_key = d.company_key)
    ))
  from companies;
$$;

revoke all on function public.lookup_lead_catalog(uuid, text, text, text, boolean, integer, text[]),
  public.read_lead_catalog_totals(uuid) from public, anon, authenticated, service_role;
grant execute on function public.lookup_lead_catalog(uuid, text, text, text, boolean, integer, text[]),
  public.read_lead_catalog_totals(uuid) to crm_workspace_server;

notify pgrst, 'reload schema';
commit;
