begin;

insert into public.workspaces (id, name, slug) values
  ('dca7109f-0000-4100-8000-000000000001', 'Directory fixture one', 'directory-fixture-one'),
  ('dca7109f-0000-4100-8000-000000000002', 'Directory fixture two', 'directory-fixture-two');

insert into public.lead_catalog_companies (source_key, company_key, name, country, category)
select 'directory-fixture-source-' || row,
  'directory-fixture-company-' || row,
  'Company ' || lpad(row::text, 2, '0'), 'United States', 'Industrial, machinery'
from generate_series(1, 26) as row;

insert into public.lead_catalog_companies (source_key, company_key, name, country, category) values
  ('directory-fixture-de', 'directory-fixture-company-de', 'Company Germany', 'Germany', '3D printing'),
  ('directory-fixture-alternate', 'directory-fixture-company-1', 'Company 01', 'United States', 'Manufacturing'),
  ('directory-fixture-uncategorized', 'directory-fixture-company-au', 'Company Australia', 'Australia', null);

do $$
begin
  if has_table_privilege('authenticated', 'public.lead_catalog_companies', 'select')
    or has_table_privilege('crm_workspace_server', 'public.lead_catalog_companies', 'insert')
    or has_function_privilege('anon', 'public.read_lead_catalog_facets(uuid,text)', 'execute')
    -- service_role can inherit crm_workspace_server, so check direct grants.
    or exists (
      select 1 from pg_proc p cross join lateral aclexplode(p.proacl) grants
      where p.oid in ('public.read_lead_catalog_facets(uuid,text)'::regprocedure,
        'public.search_lead_catalog_companies(uuid,text,text[],integer)'::regprocedure)
        and grants.grantee = 'service_role'::regrole and grants.privilege_type = 'EXECUTE'
    )
    or has_function_privilege('authenticated', 'public.search_lead_catalog_companies(uuid,text,text[],integer)', 'execute')
  then
    raise exception 'Unexpected directory privileges';
  end if;
end $$;

set local role crm_workspace_server;
select set_config('crm.workspace_id', 'dca7109f-0000-4100-8000-000000000001', true);

do $$
begin
  if public.read_lead_catalog_facets('dca7109f-0000-4100-8000-000000000001') <> '[]'::jsonb then
    raise exception 'A background request without a validated member must see an empty directory';
  end if;
end $$;

select set_config('request.headers', '{"x-crm-user-id":"dca7109f-0000-4100-8000-000000000011"}', true);

do $$
declare
  tenant_id constant uuid := 'dca7109f-0000-4100-8000-000000000001';
  other_id constant uuid := 'dca7109f-0000-4100-8000-000000000002';
  result jsonb;
begin
  if (select count(*) from public.lead_catalog_companies) <> 29
    or public.read_lead_catalog_facets(other_id) <> '[]'::jsonb
    or public.read_lead_catalog_facets(tenant_id) <> '["Germany", "United States"]'::jsonb
    or public.read_lead_catalog_facets(tenant_id, 'United States') <> '["Industrial, machinery", "Manufacturing"]'::jsonb
  then
    raise exception 'Directory facets must follow country and caller workspace';
  end if;

  result := public.search_lead_catalog_companies(tenant_id, 'United States', array['Industrial, machinery'], 1);
  if (result->>'total')::int <> 26 or (result->>'page')::int <> 1
    or jsonb_array_length(result->'companies') <> 25
    or result->'companies'->0->>'name' <> 'Company 01'
    or result->'companies'->0 ? 'source_key'
    or result->'companies'->0 ? 'company_key'
    or result->'companies'->0 ? 'workspace_id'
  then
    raise exception 'Directory results must be paginated, ordered and limited to safe fields';
  end if;

  result := public.search_lead_catalog_companies(tenant_id, 'United States', array['Manufacturing', 'Industrial, machinery'], 1);
  if (result->>'total')::int <> 26 or result->'companies'->0->>'category' <> 'Manufacturing' then
    raise exception 'Count a company once across matched categories and keep its strongest category';
  end if;

  result := public.search_lead_catalog_companies(tenant_id, 'United States', array['Industrial, machinery', '3D printing'], 90);
  if (result->>'total')::int <> 26 or (result->>'page')::int <> 2
    or jsonb_array_length(result->'companies') <> 1 or result->'companies'->0->>'name' <> 'Company 26'
  then
    raise exception 'Out-of-range pages must clamp to the last page and preserve the country filter';
  end if;

  result := public.search_lead_catalog_companies(other_id, 'United States', array['Industrial, machinery'], 1);
  if (result->>'total')::int <> 0 or jsonb_array_length(result->'companies') <> 0 then
    raise exception 'The company search accepted a mismatched workspace argument';
  end if;
end $$;

select set_config('crm.workspace_id', 'dca7109f-0000-4100-8000-000000000002', true);
select set_config('request.headers', '{"x-crm-user-id":"dca7109f-0000-4100-8000-000000000012"}', true);

do $$
begin
  if public.read_lead_catalog_facets('dca7109f-0000-4100-8000-000000000002') <> '["Germany", "United States"]'::jsonb then
    raise exception 'Authenticated members from different workspaces must see the same reference directory';
  end if;
end $$;

rollback;
