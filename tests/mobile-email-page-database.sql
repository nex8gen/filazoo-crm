begin;
set local statement_timeout='15s';

-- Synthetic snapshot keys and a random mailbox isolate the fixture from staff mail.
do $test$
declare
  tenant uuid:=crm_tenancy.workspace_id(); actor uuid:=gen_random_uuid(); box uuid:=gen_random_uuid();
  k text:=replace(gen_random_uuid()::text,'-',''); addresses jsonb; messages jsonb;
  opts record; legacy jsonb; mobile jsonb; a jsonb; b jsonb; root text; signature text;
  web_fields text[]:=array['providerLocations','category','ownerId','ownerName','customerProfile'];
begin
  addresses:=jsonb_build_array(jsonb_build_object('key',k,'path','INBOX','kind','inbox'),
    jsonb_build_object('key',k||'sent','path','Sent','kind','sent'));
  select jsonb_agg(jsonb_build_object('id',k||n,'messageId','<'||k||n||'@example.invalid>',
    'subject','Mobile fixture '||n,'contact',k||'@example.invalid','timestamp',now()-make_interval(mins=>n),
    'preview','saved preview','body','searchable body '||n,'direction','inbound','status','Received',
    'folder',case when n>74 then 'trash' else 'inbox' end,'read',n%2=0,'starred',n%4=0,'uid',n,'uidValidity',9))
    into messages from generate_series(1,77) n;
  messages:=messages||jsonb_build_array(jsonb_build_object('id',k||'child','messageId','<'||k||'child@example.invalid>',
    'subject','Re: Mobile fixture 72','contact',k||'@example.invalid','direction','inbound','status','Received','uid',100,'uidValidity',9,
    'timestamp',now()-interval '3 hours','inReplyTo','<'||k||'72@example.invalid>','references',jsonb_build_array('<'||k||'72@example.invalid>'),
    'attachments',jsonb_build_array(jsonb_build_object('partId','2','cid','logo','contentType','image/png','size',501))));
  insert into public.mailbox_sync_state(workspace_id,mailbox_key,messages,synced_at) values(tenant,k,messages,now()),
    (tenant,k||'sent',jsonb_build_array(jsonb_build_object('id',k||'sent','messageId','<'||k||'sent@example.invalid>',
    'subject','Re: Mobile fixture 72','contact',k||'@example.invalid','direction','outbound','status','Sent',
    'timestamp',now()-interval '30 minutes','body','Sent preview','uid',1,'uidValidity',4)),now());
  for opts in select * from (values ('inbox','all','',1),('all','all','',2),('sent','all','',1),
     ('inbox','unread','',2),('all','all','searchable body 72',1),('all','all','',9999)) v(folder,src,query,page)
  loop
    legacy:=public.crm_email_list_page(actor,box,addresses,true,p_folder=>opts.folder,p_source=>opts.src,p_query=>opts.query,p_page=>opts.page);
    mobile:=public.crm_mobile_email_page(actor,box,addresses,true,p_folder=>opts.folder,p_source=>opts.src,p_query=>opts.query,p_page=>opts.page);
    if (legacy->'total',legacy->'page',legacy->'pageSize') is distinct from (mobile->'total',mobile->'page',mobile->'pageSize') then
      raise exception 'Mobile pagination changed for %',opts;
    end if;
    select jsonb_agg(m-web_fields order by seq) into a from jsonb_array_elements(legacy->'emails') with ordinality v(m,seq);
    select jsonb_agg(m-web_fields order by seq) into b from jsonb_array_elements(mobile->'emails') with ordinality v(m,seq);
    if a is distinct from b then raise exception 'Mobile list rows changed for %',opts; end if;
  end loop;
  root:='message:<'||k||'72@example.invalid>';
  legacy:=public.crm_email_list_page(actor,box,addresses,true,p_folder=>'all',p_thread=>root);
  mobile:=public.crm_mobile_email_page(actor,box,addresses,true,p_folder=>'all',p_thread=>root);
  select jsonb_agg(m-web_fields order by seq) into a from jsonb_array_elements(legacy->'emails') with ordinality v(m,seq) where m->>'listConversationKey'=root;
  select jsonb_agg(m-web_fields order by seq) into b from jsonb_array_elements(mobile->'emails') with ordinality v(m,seq);
  if a is distinct from b or jsonb_array_length(b)<>3 then raise exception 'Mobile exact thread lost references, legacy replies, or included unrelated conversations'; end if;
  if jsonb_array_length(public.crm_mobile_email_page(actor,box,addresses,true,p_folder=>'all',p_thread=>'missing')->'emails')<>0 then raise exception 'Unknown thread returned rows'; end if;
  if jsonb_array_length(public.crm_mobile_email_page(actor,box,addresses,false,p_owner=>actor,p_folder=>'all',p_thread=>root)->'emails')<>0 then raise exception 'Unassigned thread returned private rows'; end if;
  signature:='public.crm_mobile_email_page(uuid,uuid,jsonb,boolean,uuid,text,text,text,text,text,jsonb,integer,text)';
  if has_function_privilege('anon',signature,'execute') or has_function_privilege('authenticated',signature,'execute') or
    not has_function_privilege('crm_workspace_server',signature,'execute') then raise exception 'Unexpected mobile RPC access'; end if;
end $test$;
rollback;
