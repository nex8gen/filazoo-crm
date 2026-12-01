begin;

insert into public.lead_catalog_companies (source_key, company_key, name, country, category) values
  ('lookup-atlas-1', 'lookup-atlas', 'Atlas Toys', 'Canada', 'Toys'),
  ('lookup-atlas-2', 'lookup-atlas', 'Atlas Toys', 'Canada', 'Games'),
  ('lookup-atlas-germany', 'lookup-atlas-germany', 'Atlas Toys', 'Germany', 'Toys'),
  ('lookup-other', 'lookup-other', 'Other 100%_ Buyer', 'Canada', 'Printed Toys'),
  ('lookup-uncategorized', 'lookup-uncategorized', 'Uncategorized', 'Brazil', null);
insert into public.lead_catalog_company_profiles (company_key, products) values
  ('lookup-atlas', array['Wooden puzzles']);
insert into public.lead_catalog_contacts (source_key, company_key, name, emails, phones, faxes)
select 'lookup-contact-' || n, 'lookup-atlas', 'Test Contact ' || lpad(n::text, 2, '0'),
  array['sample-' || n || '@example.test'], array['+1 555-0100'], array['+1 555-0102']
from generate_series(1, 26) as n;
insert into public.lead_catalog_contacts (source_key, company_key, name) values
  ('lookup-contact-germany', 'lookup-atlas-germany', 'Test Contact Germany'),
  ('lookup-contact-orphan', 'lookup-orphan', 'Orphan contact');

do $$
begin
  if has_function_privilege('authenticated', 'public.lookup_lead_catalog(uuid,text,text,text,boolean,integer,text[])', 'execute')
    or has_function_privilege('anon', 'public.read_lead_catalog_totals(uuid)', 'execute')
  then
    raise exception 'Directory lookup grants must require a workspace server';
  end if;
end $$;

set local role crm_workspace_server;
select set_config('crm.workspace_id', 'dca7109f-0000-4100-8000-000000000001', true);
select set_config('request.headers', '{}', true);

do $$
declare
  workspace constant uuid := 'dca7109f-0000-4100-8000-000000000001';
begin
  if public.read_lead_catalog_totals(workspace) <> '{"companies":0,"contacts":0,"countries":0}'::jsonb
    or (public.lookup_lead_catalog(workspace,'Canada','Atlas','companies',false,1)->>'total')::int <> 0
    or (public.lookup_lead_catalog(workspace,null,'Test','contacts',false,1)->>'total')::int <> 0
    or (public.search_lead_catalog_companies(workspace,null,array['Toys'],1)->>'total')::int <> 0
    or public.read_lead_catalog_categories(workspace) <> '[]'::jsonb then
    raise exception 'Workspace jobs without an actor cannot access the directory';
  end if;
end $$;

select set_config('request.headers', '{"x-crm-user-id":"dca7109f-0000-4100-8000-000000000011"}', true);

do $$
declare
  workspace constant uuid := 'dca7109f-0000-4100-8000-000000000001';
  other_workspace constant uuid := 'dca7109f-0000-4100-8000-000000000002';
  result jsonb;
begin
  if public.read_lead_catalog_totals(workspace) <> '{"companies":3,"contacts":27,"countries":2}'::jsonb
    or public.read_lead_catalog_totals(other_workspace) <> '{"companies":0,"contacts":0,"countries":0}'::jsonb then
    raise exception 'Directory totals must count unique categorized companies and contacts with parent rows';
  end if;

  result := public.lookup_lead_catalog(workspace,'Canada','  ATLAS TOYS ','companies',false,1);
  if (result->>'total')::int <> 1 or (result->>'exactNameMatch')::boolean is not true
    or result->'companies'->0 ?| array['source_key','company_key','exact_name']
  then
    raise exception 'Direct company lookup must recognize exact names case-insensitively, deduplicate, and project safe fields';
  end if;
  result := public.lookup_lead_catalog(workspace,'Canada','atlas','companies',true,1);
  if (result->>'total')::int <> 0 then
    raise exception 'Precise company lookup cannot match a company substring';
  end if;
  result := public.lookup_lead_catalog(workspace,'Canada','wooden puzzles','companies',true,1);
  if (result->>'total')::int <> 1 or (result->>'exactNameMatch')::boolean then
    raise exception 'Precise company lookup must match exact products';
  end if;
  result := public.lookup_lead_catalog(workspace,'Canada','Games','companies',true,1);
  if (result->>'total')::int <> 1 or result->'companies'->0->>'category' <> 'Games' then
    raise exception 'Precise company lookup must match exact categories';
  end if;
  result := public.lookup_lead_catalog(workspace,'Canada','%_','companies',false,1);
  if (result->>'total')::int <> 1 or result->'companies'->0->>'name' <> 'Other 100%_ Buyer' then
    raise exception 'Treat wildcard characters in user input literally';
  end if;

  result := public.lookup_lead_catalog(workspace,'Canada','atlas','contacts',false,100);
  if (result->>'total')::int <> 26 or (result->>'page')::int <> 2 or jsonb_array_length(result->'contacts') <> 1
    or result->'contacts'->0->>'name' <> 'Test Contact 26'
    or result->'contacts'->0->'company'->>'name' <> 'Atlas Toys'
    or result->'contacts'->0 ?| array['source_key','company_key','company_name']
    or result->'contacts'->0->'company' ?| array['source_key','company_key','matched_name']
  then
    raise exception 'Contact lookup must page by country, deduplicate membership joins, and project safe fields';
  end if;
  result := public.lookup_lead_catalog(workspace,'Canada','sample-1@example.test','contacts',true,1);
  if (result->>'total')::int <> 1 or result->'contacts'->0->'emails'->>0 <> 'sample-1@example.test' then
    raise exception 'Precise contacts must resolve full emails';
  end if;
  result := public.lookup_lead_catalog(workspace,'Canada','test contact 02','contacts',true,1);
  if (result->>'total')::int <> 1 then
    raise exception 'Precise contacts must resolve exact names';
  end if;

  result := public.lookup_lead_catalog(workspace,null,'atlas','companies',false,1);
  if (result->>'total')::int <> 2 or jsonb_array_length(result->'companies') <> 2 then
    raise exception 'Company name search must include all countries when the filter is null';
  end if;
  result := public.lookup_lead_catalog(workspace,null,'Games','companies',true,1);
  if (result->>'total')::int <> 1 or result->'companies'->0->>'category' <> 'Games' then
    raise exception 'Precise company category search must support all countries';
  end if;
  result := public.lookup_lead_catalog(workspace,null,'atlas','contacts',false,2);
  if (result->>'total')::int <> 27 or (result->>'page')::int <> 2
    or jsonb_array_length(result->'contacts') <> 2
    or result->'contacts'->1->'company'->>'country' <> 'Germany' then
    raise exception 'Contact search must page across countries with a null filter';
  end if;
  result := public.lookup_lead_catalog(workspace,null,'sample-1@example.test','contacts',true,1);
  if (result->>'total')::int <> 1 or result->'contacts'->0->'company'->>'country' <> 'Canada' then
    raise exception 'Exact contact email search must support all countries';
  end if;
  if public.read_lead_catalog_facets(workspace) <> '["Canada", "Germany"]'::jsonb
    or public.read_lead_catalog_categories(workspace) <> '["Games", "Printed Toys", "Toys"]'::jsonb
    or public.read_lead_catalog_categories(other_workspace) <> '[]'::jsonb
    or (public.search_lead_catalog_companies(workspace,null,array['Toys'],1)->>'total')::int <> 2
    or (public.search_lead_catalog_companies(workspace,'Canada',array['Toys'],1)->>'total')::int <> 1
    or (public.search_lead_catalog_companies(other_workspace,null,array['Toys'],1)->>'total')::int <> 0 then
    raise exception 'Global category matching must preserve facets, country filters, and workspace scope';
  end if;

  begin
    perform public.lookup_lead_catalog(other_workspace,null,'atlas','contacts',false,1);
    raise exception 'Contact lookup accepted an unauthorized workspace';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
