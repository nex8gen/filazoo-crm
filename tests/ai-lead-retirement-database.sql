-- Run after the directory and legacy retirement migrations.
do $$
declare
  table_name text;
  archived_table regclass;
  app_role text;
begin
  foreach table_name in array array[
    'public.ai_lead_searches',
    'public.ai_lead_feedback',
    'public.ai_lead_buyer_profiles',
    'public.ai_lead_company_history'
  ] loop
    archived_table := to_regclass(table_name);
    if not exists (select 1 from pg_class where oid = archived_table and relrowsecurity) then
      raise exception 'Archived relation % must retain its data and RLS', table_name;
    end if;

    foreach app_role in array array['anon', 'authenticated', 'crm_workspace_server', 'service_role'] loop
      if has_table_privilege(app_role, archived_table, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_any_column_privilege(app_role, archived_table, 'SELECT, INSERT, UPDATE, REFERENCES') then
        raise exception 'Retired relation % is accessible to %', table_name, app_role;
      end if;
    end loop;
  end loop;

  if to_regprocedure('public.save_ai_lead(uuid,text,uuid)') is not null then
    raise exception 'The legacy lead save function must be retired';
  end if;

  if not has_function_privilege('crm_workspace_server', 'public.read_lead_catalog_facets(uuid,text)', 'EXECUTE')
    or not has_function_privilege('crm_workspace_server', 'public.search_lead_catalog_companies(uuid,text,text[],integer)', 'EXECUTE')
    or not has_table_privilege('service_role', 'public.lead_catalog_companies', 'INSERT') then
    raise exception 'Shared directory access must survive retirement';
  end if;
end $$;
