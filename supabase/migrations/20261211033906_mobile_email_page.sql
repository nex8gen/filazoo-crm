begin;
set local lock_timeout='5s';

-- Native inbox lists, including search and read status, need three folders and no
-- tags, follow-up counts, owner avatars or profiles. Authorization, source
-- precedence and thread links match crm_email_list_page.
create or replace function public.crm_mobile_email_page(
  p_actor uuid,p_mailbox uuid,p_folders jsonb,p_personal boolean,p_owner uuid default null,
  p_folder text default 'inbox',p_query text default '',p_source text default 'all',p_tag text default '',
  p_followup text default 'all',p_actions jsonb default '[]',p_page integer default 1,p_thread text default null
) returns jsonb language sql stable security invoker set search_path='' set jit=off set work_mem='16MB' as $$
with recursive provider as (
  select (m-'html'-'body') as raw,coalesce(public.crm_mail_id(m->>'messageId'),m->>'id') identity,s.mailbox_key,f->>'path' path,f->>'kind' kind,
    case when p_query='' then '' else concat_ws(' ',m->>'subject',m->>'contact',m->>'contactName',m->>'preview',m->>'body',m->>'to',m->>'attachments') end search_text,
    case f->>'kind' when 'sent' then 5 when 'inbox' then 4 when 'drafts' then 3 when 'spam' then 2 when 'trash' then 2 when 'custom' then 1 else 0 end priority
  from jsonb_array_elements(p_folders) f
  join public.mailbox_sync_state s on s.workspace_id=(select crm_tenancy.workspace_id()) and s.mailbox_key=f->>'key'
  cross join lateral jsonb_array_elements(s.messages) m
  where coalesce((m->>'providerRemoved')::boolean,false)=false
), provider_dedup as (
  select distinct on(provider.identity)
    provider.identity,
    raw||jsonb_build_object('mailboxId',p_mailbox,'mailboxKey',mailbox_key,'providerFolder',path,'providerKind',kind,
      'body','','bodyLoaded',false,'source','mailbox','direction',coalesce(raw->>'direction',case when kind='sent' then 'outbound' else 'inbound' end),
      'folder',coalesce(raw->>'folder',case when kind in ('archive','trash') then kind else 'inbox' end)) item,
    search_text,priority
  from provider where identity is not null
  order by provider.identity,priority desc,mailbox_key
), source_items as (
  select item,search_text,priority from provider_dedup
  union all
  select jsonb_build_object('id','sent-'||s.id,'mailboxId',s.mailbox_id,'from',s.from_email,'to',coalesce(nullif(s.to_recipients,'[]'::jsonb),jsonb_build_array(jsonb_build_object('address',s.to_email))),
    'cc',s.cc_recipients,'bcc',s.bcc_recipients,'direction','outbound','status',case when s.status='sent' then 'Sent' else 'Failed' end,
    'subject',coalesce(s.subject,''),'contact',s.to_email,'company','Direct email','preview','','body','','html',null,'_listPayload','sent',
    'bodyLoaded',true,'timestamp',s.sent_at,'messageId',s.message_id,'threadId',s.thread_key,'inReplyTo',s.in_reply_to,'references',s.reference_ids,
    'attachments',(select coalesce(jsonb_agg(jsonb_build_object('filename',a->>'filename','contentType',a->>'contentType','size',a->'size','cid',a->>'cid')),'[]'::jsonb) from jsonb_array_elements(coalesce(nullif(s.attachments,'null'::jsonb),'[]'::jsonb)) a),
    'providerFolder',pd.item->'providerFolder','providerKind',pd.item->'providerKind','providerLocations',pd.item->'providerLocations','uid',pd.item->'uid','uidValidity',pd.item->'uidValidity','mailboxKey',pd.item->'mailboxKey',
    'read',pd.item->'read','starred',pd.item->'starred','folder',pd.item->'folder'),
    case when p_query='' then '' else concat_ws(' ',s.subject,s.to_email,s.body,s.to_recipients,s.attachments) end,10
  from public.mailbox_sent_messages s left join provider_dedup pd on pd.identity=public.crm_mail_id(s.message_id)
  where s.workspace_id=(select crm_tenancy.workspace_id()) and s.user_id=p_actor and s.mailbox_id=p_mailbox
  union all
  select jsonb_build_object('id',e.id,'crmEmailId',e.id,'mailboxId',e.mailbox_id,'direction',case when e.direction='received' then 'inbound' else 'outbound' end,
    'status',case when e.direction='received' then 'Received' else initcap(replace(e.status,'_',' ')) end,'subject',coalesce(e.subject,'(No subject)'),
    'contact',ct.email,'company',coalesce(c.name,'Unknown company'),'companyId',c.id,'contactName',ct.name,
    'preview','','body','','_listPayload','crm',
    'bodyLoaded',e.message_id is null or e.direction<>'received','source','crm','timestamp',coalesce(e.sent_at,e.created_at),'threadId',e.thread_id,'messageId',e.message_id),
    case when p_query='' then '' else concat_ws(' ',e.subject,e.body,ct.email,ct.name,c.name) end,1
  from public.emails e join public.contacts ct on ct.workspace_id=e.workspace_id and ct.id=e.contact_id
  left join public.companies c on c.workspace_id=ct.workspace_id and c.id=ct.company_id
  where not p_personal and e.workspace_id=(select crm_tenancy.workspace_id()) and e.mailbox_id=p_mailbox
    and (e.direction='received' or e.status in ('draft','pending_approval','approved','scheduled')) and coalesce(e.subject,'') !~* '\[sample\]'
  union all
  select jsonb_build_object('id','shopify-'||s.webhook_id,'direction','inbound','status','Shopify enquiry','subject','Shopify enquiry from '||s.company_name,
    'contact',s.email,'company',s.company_name,'contactName',s.full_name,'source','shopify','threadId','shopify:'||s.webhook_id,
    'timestamp',s.created_at,'body','','bodyLoaded',true,'_listPayload','shopify','leadRow',jsonb_build_object('webhook_id',s.webhook_id)),
    case when p_query='' then '' else concat_ws(' ',s.company_name,s.email,s.full_name,s.raw_payload,s.tags) end,2
  from public.shopify_leads s where not p_personal and s.workspace_id=(select crm_tenancy.workspace_id()) and s.status='processed' and s.duplicate_of is null
  union all
  select jsonb_build_object('id','meta-lead-'||s.leadgen_id,'direction','inbound','status','Meta lead form','subject','Meta enquiry from '||coalesce(s.full_name,s.email),
    'contact',s.email,'company',coalesce(s.full_name,s.email),'companyId',s.company_id,'contactName',s.full_name,'source','crm','threadId','meta-lead:'||s.leadgen_id,
    'timestamp',s.created_at,'body','A customer submitted a Meta lead form.','bodyLoaded',true,'_listPayload','meta','leadRow',jsonb_build_object('leadgen_id',s.leadgen_id)),
    case when p_query='' then '' else concat_ws(' ',s.full_name,s.email,s.field_data) end,2
  from public.meta_leads s where not p_personal and s.workspace_id=(select crm_tenancy.workspace_id()) and s.company_id is not null and s.email is not null
), contact_context as materialized (
  -- Resolve each address once, rather than scanning contacts for every message.
  select distinct on(lower(ct.email::text)) lower(ct.email::text) email,ct.company_id,c.name,ct.name contact_name,ct.role contact_role
  from public.contacts ct join public.companies c on c.workspace_id=ct.workspace_id and c.id=ct.company_id
  where ct.workspace_id=(select crm_tenancy.workspace_id())
    and (p_owner is null or exists(select 1 from public.pipeline p where p.workspace_id=ct.workspace_id and p.company_id=ct.company_id and p.owner_id=p_owner))
  order by lower(ct.email::text),ct.id
), dedup as materialized (
  select distinct on(coalesce(public.crm_mail_id(item->>'messageId'),item->>'id')) item,search_text
  from source_items where p_owner is null or lower(item->>'contact') in(select email from contact_context)
  order by coalesce(public.crm_mail_id(item->>'messageId'),item->>'id'),priority desc,item->>'id'
), messages as materialized (
  select d.item || jsonb_build_object('read',case when nullif(d.item->>'providerFolder','') is not null then coalesce((d.item->>'read')::boolean,false) else coalesce(s.is_read,(d.item->>'read')::boolean,false) end,
    'starred',case when nullif(d.item->>'providerFolder','') is not null then coalesce((d.item->>'starred')::boolean,false) else coalesce(s.starred,(d.item->>'starred')::boolean,false) end,
    'folder',case when nullif(d.item->>'providerFolder','') is not null then coalesce(d.item->>'folder','inbox') else coalesce(s.folder,d.item->>'folder','inbox') end,
    'followUpAt',s.follow_up_at,'companyId',case when p_owner is not null then context.company_id::text else coalesce(d.item->>'companyId',context.company_id::text) end) item,
    concat_ws(' ',d.search_text,context.name) search_text,coalesce(nullif(btrim(d.item->>'threadId'),''),'message:'||coalesce(public.crm_mail_id(d.item->'references'->>0),public.crm_mail_id(d.item->>'inReplyTo'),public.crm_mail_id(d.item->>'messageId')),'local:'||(d.item->>'id')) thread_key
  from dedup d left join public.email_inbox_state s on s.workspace_id=(select crm_tenancy.workspace_id()) and s.user_id=p_actor and s.message_key=d.item->>'id'
  left join contact_context context on context.email=lower(d.item->>'contact')
), links as materialized (
  select m.thread_key a,k b from messages m cross join lateral (
    select 'message:'||public.crm_mail_id(m.item->>'messageId') k union select 'message:'||public.crm_mail_id(m.item->>'inReplyTo')
    union select 'message:'||public.crm_mail_id(v) from jsonb_array_elements_text(coalesce(nullif(m.item->'references','null'::jsonb),'[]'::jsonb)) v
    -- Historical outbound replies without RFC metadata join the newest matching inbound.
    union select parent.thread_key from lateral (select x.thread_key from messages x where m.item->>'direction'='outbound' and m.item->>'subject' ~* '^\s*re\s*:'
      and nullif(m.item->>'threadId','') is null and nullif(m.item->>'inReplyTo','') is null and coalesce(jsonb_array_length(nullif(m.item->'references','null'::jsonb)),0)=0
      and x.item->>'direction'='inbound' and lower(x.item->>'contact')=lower(m.item->>'contact')
      and lower(regexp_replace(x.item->>'subject','^\s*((re|fw|fwd)\s*:\s*)+','','i'))=lower(regexp_replace(m.item->>'subject','^\s*((re|fw|fwd)\s*:\s*)+','','i'))
      and (x.item->>'timestamp')::timestamptz between (m.item->>'timestamp')::timestamptz-interval '30 days' and (m.item->>'timestamp')::timestamptz
      order by (x.item->>'timestamp')::timestamptz desc limit 1) parent
  ) refs where k is not null

), edges as materialized (
  select a,b from links where a<>b union select b,a from links where a<>b
), walk(node,root) as (
  -- A thread opened from mobile carries the canonical root returned by the list.
  -- Visit only its connected component when reading a thread, its body or an image.
  select thread_key,thread_key from messages where p_thread is null or thread_key=p_thread
  union select e.b,w.root from walk w join edges e on e.a=w.node
), roots as (select node,min(root) root from walk group by node),
grouped as materialized (
  select m.*,r.root from messages m join roots r on r.node=m.thread_key
), conversations as (
  select root,max((item->>'timestamp')::timestamptz) last_at from grouped group by root
  having (p_thread is null or min(thread_key)=p_thread)
    and bool_or(p_query='' or position(lower(p_query) in lower(search_text))>0)
    and bool_or(p_source='all' or (p_source='unread' and item->>'direction'='inbound' and not (item->>'read')::boolean))
    and bool_or(item->>'providerKind' is distinct from 'spam' and case p_folder
      when 'inbox' then item->>'folder'='inbox' and item->>'direction'='inbound' and coalesce(item->>'providerKind','inbox')='inbox'
      when 'all' then item->>'folder'<>'trash'
      when 'sent' then item->>'folder'<>'trash' and item->>'direction'='outbound' else false end)
), ordered as (
  select root,row_number() over(order by last_at desc,root) ordinal from conversations
), bounds as (
  select count(*) total,greatest(1,least(p_page,greatest(1,ceil(count(*)::numeric/30)::integer))) page from ordered
), chosen as (
  select o.* from ordered o,bounds b where ordinal>(b.page-1)*30 and ordinal<=b.page*30
), page_payloads as (
  -- Full bodies/form payloads are materialized only for the chosen page.
  select (g.item-'_listPayload') || case g.item->>'_listPayload'
    when 'sent' then jsonb_build_object('body',case when p_thread is not null then sent.body else '' end,'html',case when p_thread is not null then sent.body_html end,'preview',left(regexp_replace(sent.body,'\s+',' ','g'),160))
    when 'crm' then jsonb_build_object('preview',left(regexp_replace(coalesce(crm.body,''),'\s+',' ','g'),160),'body',case when p_thread is not null and (crm.message_id is null or crm.direction<>'received') then coalesce(crm.body,'No email body available.') else '' end)
    when 'shopify' then jsonb_build_object('leadRow',to_jsonb(shopify),'body',coalesce(shopify.raw_payload->>'contact[body]','A customer submitted the Shopify B2B enquiry form.'))
    when 'meta' then jsonb_build_object('leadRow',to_jsonb(meta)) else '{}'::jsonb end || jsonb_build_object('listConversationKey',c.root) item,c.ordinal
  from chosen c join grouped g on g.root=c.root
  left join public.mailbox_sent_messages sent on sent.workspace_id=(select crm_tenancy.workspace_id()) and sent.user_id=p_actor and sent.mailbox_id=p_mailbox and sent.id=case when g.item->>'_listPayload'='sent' then substring(g.item->>'id' from 6)::uuid end
  left join public.emails crm on crm.workspace_id=(select crm_tenancy.workspace_id()) and crm.mailbox_id=p_mailbox and crm.id=case when g.item->>'_listPayload'='crm' then (g.item->>'crmEmailId')::uuid end
  left join public.shopify_leads shopify on shopify.workspace_id=(select crm_tenancy.workspace_id()) and shopify.webhook_id=case when g.item->>'_listPayload'='shopify' then g.item->'leadRow'->>'webhook_id' end
  left join public.meta_leads meta on meta.workspace_id=(select crm_tenancy.workspace_id()) and meta.leadgen_id=case when g.item->>'_listPayload'='meta' then g.item->'leadRow'->>'leadgen_id' end

), page_context as (
  select payload.item || jsonb_build_object('company',coalesce(c.name,payload.item->>'company')) item,payload.ordinal
  from page_payloads payload left join public.companies c
    on c.workspace_id=(select crm_tenancy.workspace_id()) and c.id::text=payload.item->>'companyId'
)
select jsonb_build_object('emails',coalesce((select jsonb_agg(item order by ordinal,(item->>'timestamp')::timestamptz,item->>'id') from page_context),'[]'::jsonb),
  'contextComplete',true,'total',b.total,'page',b.page,'pageSize',30,'folderCounts','{}'::jsonb,'followupCounts','{}'::jsonb) from bounds b;
$$;
revoke all on function public.crm_mobile_email_page(uuid,uuid,jsonb,boolean,uuid,text,text,text,text,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.crm_mobile_email_page(uuid,uuid,jsonb,boolean,uuid,text,text,text,text,text,jsonb,integer,text) to service_role,crm_workspace_server;
notify pgrst,'reload schema';
commit;
