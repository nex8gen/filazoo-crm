-- Verify audience isolation and eligibility in a rollback-only transaction.
begin;
set local statement_timeout='30s';

do $$
declare
  tenant uuid:=gen_random_uuid();
  other_tenant uuid:=gen_random_uuid();
  administrator uuid:=gen_random_uuid();
  teammate uuid:=gen_random_uuid();
  own_company uuid:=gen_random_uuid();
  assigned_company uuid:=gen_random_uuid();
  unassigned_company uuid:=gen_random_uuid();
  untouched_company uuid:=gen_random_uuid();
  external_company uuid:=gen_random_uuid();
  own_contact uuid:=gen_random_uuid();
  assigned_contact uuid:=gen_random_uuid();
  unassigned_contact uuid:=gen_random_uuid();
  untouched_contact uuid:=gen_random_uuid();
  external_contact uuid:=gen_random_uuid();
  old_activity timestamptz:=now()-interval '2 months';
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
    (administrator,administrator||'@example.invalid',now(),'{}'),
    (teammate,teammate||'@example.invalid',now(),'{}');
  insert into public.workspaces(id,name,slug) values
    (tenant,'Inactive audience fixture','qa-dormant-'||tenant),
    (other_tenant,'Inactive isolation fixture','qa-dormant-'||other_tenant);
  update public.workspace_subscriptions set grandfathered=true where workspace_id in (tenant,other_tenant);
  insert into public.workspace_members(workspace_id,user_id,role,activated_at) values
    (tenant,administrator,'admin',now()), (tenant,teammate,'operator',now()),
    (other_tenant,administrator,'operator',now());

  insert into public.companies(workspace_id,id,name,created_at) values
    (tenant,own_company,'QA owner DO NOT CONTACT',old_activity),
    (tenant,assigned_company,'QA teammate DO NOT CONTACT',old_activity),
    (tenant,unassigned_company,'QA unassigned DO NOT CONTACT',old_activity),
    (tenant,untouched_company,'QA untouched DO NOT CONTACT',old_activity),
    (other_tenant,external_company,'QA outside workspace DO NOT CONTACT',old_activity);
  insert into public.pipeline(workspace_id,company_id,owner_id) values
    (tenant,own_company,administrator), (tenant,assigned_company,teammate), (other_tenant,external_company,administrator)
    on conflict (workspace_id,company_id) do update set owner_id=excluded.owner_id;
  insert into public.contacts(workspace_id,id,company_id,email,verification_status) values
    (tenant,own_contact,own_company,own_contact||'@example.invalid','valid'),
    (tenant,assigned_contact,assigned_company,assigned_contact||'@example.invalid','valid'),
    (tenant,unassigned_contact,unassigned_company,unassigned_contact||'@example.invalid','valid'),
    (tenant,untouched_contact,untouched_company,untouched_contact||'@example.invalid','valid'),
    (other_tenant,external_contact,external_company,external_contact||'@example.invalid','valid');
  insert into public.emails(workspace_id,contact_id,direction,status,owner_id,automatic_response,created_at) values
    (tenant,own_contact,'received','received',administrator,false,old_activity),
    (tenant,assigned_contact,'received','received',teammate,false,old_activity),
    (tenant,unassigned_contact,'sent','sent',administrator,false,old_activity),
    (tenant,untouched_contact,'received','received',administrator,true,old_activity),
    (other_tenant,external_contact,'received','received',administrator,false,old_activity);
  insert into public.catalogs(workspace_id,user_id,company_id,product_skus,product_snapshot,currency,price_date,version,quote_status,quote_document)
    values(tenant,administrator,own_company,'{}','[]','USD',current_date,1,'shared',jsonb_build_object('reference','QA-QUOTE-'||own_company,'issueDate',current_date,'validUntil',current_date+7));

  assert not has_function_privilege('authenticated','public.crm_dormant_customers(uuid,integer,uuid,uuid,boolean)','execute'), 'Browser must not access either audience';
  assert not has_function_privilege('anon','public.crm_dormant_customers(uuid,integer,uuid,uuid,boolean)','execute'), 'Anonymous requests must not access the audience';
  perform set_config('crm.workspace_id',tenant::text,true);
  perform set_config('role','crm_workspace_server',true);

  assert (select count(*)=1 and bool_and(eligible and company_id=own_company) from public.crm_dormant_customers(administrator,1)), 'Legacy signature retains its assigned-customer and quotation gates';
  assert not (select eligible from public.crm_dormant_customers(teammate,1,assigned_company,null,false)), 'Assigned-customer mode still requires a quotation or order';
  assert not exists(select 1 from public.crm_dormant_customers(teammate,1,null,null,true)), 'Non-admins cannot request a workspace-wide activity read';
  assert (select owner_id=teammate and eligible and last_activity_at=old_activity from public.crm_dormant_customers(administrator,1,assigned_company,null,true)), 'Admin gets the current assignment and can qualify another teammate''s customer without a quotation';
  assert (select owner_id is null and eligible from public.crm_dormant_customers(administrator,1,unassigned_company,null,true)), 'Admin can qualify an unassigned company with verified activity';
  assert (select not eligible and last_activity_at is null from public.crm_dormant_customers(administrator,1,untouched_company,null,true)), 'Creation dates and automatic replies cannot establish inactivity';
  assert not exists(select 1 from public.crm_dormant_customers(administrator,1,external_company,null,true)), 'Company filters cannot cross workspaces';
  assert not exists(select 1 from public.crm_dormant_customers(administrator,1,assigned_company,assigned_company,true)), 'Keyset pagination excludes the previous cursor';

  update public.pipeline set next_followup_at=now()+interval '1 day' where company_id=assigned_company;
  assert not (select eligible from public.crm_dormant_customers(administrator,1,assigned_company,null,true)), 'Future manual follow-up blocks workspace-wide enrollment';
  update public.pipeline set next_followup_at=null,owner_id=administrator where company_id=assigned_company;
  assert (select owner_id=administrator from public.crm_dormant_customers(administrator,1,assigned_company,null,true)), 'Eligibility reads the latest assignment';
  insert into public.emails(contact_id,direction,status,automatic_response,created_at)
    values(assigned_contact,'received','received',false,now());
  assert not (select eligible from public.crm_dormant_customers(administrator,1,assigned_company,null,true)), 'A recent customer reply resets eligibility';
  update public.contacts set unsubscribed=true where id=unassigned_contact;
  assert not exists(select 1 from public.crm_dormant_customers(administrator,1,unassigned_company,null,true)), 'An unsubscribed address cannot be selected';

  perform set_config('crm.workspace_id',other_tenant::text,true);
  assert not exists(select 1 from public.crm_dormant_customers(administrator,1,null,null,true)), 'An admin role in another workspace never grants access';
end $$;

rollback;
