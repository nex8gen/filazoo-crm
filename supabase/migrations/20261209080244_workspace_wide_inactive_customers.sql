begin;
set local lock_timeout='5s';

-- Keep the existing RPC signature for assigned-customer workflows. This
-- overload has no default arguments so PostgREST can select it by argument name.
create function public.crm_dormant_customers(
  p_user_id uuid, p_months integer, p_company_id uuid, p_after uuid, p_workspace_wide boolean
)
returns table(company_id uuid, contact_id uuid, last_activity_at timestamptz, eligible boolean, owner_id uuid)
language sql stable security invoker set search_path='' as $$
  with tenant as materialized (
    select crm_tenancy.workspace_id() as id
  ), audience as materialized (
    select company.id, company.workspace_id, assignment.owner_id, assignment.next_followup_at, recipient.id as contact_id
    from tenant
    join public.companies company on company.workspace_id=tenant.id
    left join public.pipeline assignment on assignment.workspace_id=tenant.id and assignment.company_id=company.id
    join lateral (
      select contact.id from public.contacts contact
      where contact.workspace_id=tenant.id and contact.company_id=company.id
        and not contact.unsubscribed and contact.email is not null
        and not exists (
          select 1 from public.suppression suppression
          where suppression.workspace_id=tenant.id and lower(suppression.email)=lower(contact.email)
        )
      order by contact.created_at, contact.id limit 1
    ) recipient on true
    where company.status<>'disqualified'
      and (p_company_id is null or company.id=p_company_id)
      and (p_after is null or company.id>p_after)
      and (
        (p_workspace_wide is not true and assignment.owner_id=p_user_id)
        or (p_workspace_wide is true and (select exists (
          select 1 from public.workspace_members member
          where member.workspace_id=(select id from tenant) and member.user_id=p_user_id
            and member.role='admin' and member.activated_at is not null
        )))
      )
    order by company.id limit 100
  ), facts as (
    select audience.*, greatest(mail.last_at, purchases.last_at) as last_at,
      purchases.has_open, purchases.last_at is not null as has_purchase
    from audience
    left join lateral (
      select max(coalesce(email.sent_at,email.created_at)) as last_at
      from public.emails email
      join public.contacts contact on contact.workspace_id=email.workspace_id and contact.id=email.contact_id
      where email.workspace_id=audience.workspace_id and contact.company_id=audience.id
        and email.status in ('sent','received') and not email.automatic_response
        and (email.direction='received' or not exists (
          select 1 from public.flow_run_logs log
          where log.workspace_id=email.workspace_id and log.result->>'action'='email_sent'
            and log.result->>'messageId'=email.message_id
        ))
    ) mail on true
    left join lateral (
      select max(purchase.created_at) filter (where purchase.document->>'status' not in ('draft','cancelled')) as last_at,
        coalesce(bool_or(purchase.document->>'status' in ('confirmed','in_production','shipped')),false) as has_open
      from public.purchase_orders purchase
      where purchase.workspace_id=audience.workspace_id and purchase.company_id=audience.id
    ) purchases on true
  )
  select facts.id, facts.contact_id, facts.last_at,
    facts.last_at is not null and facts.last_at<=now()-make_interval(months=>greatest(1,least(p_months,24)))
    and not facts.has_open
    and (p_workspace_wide is true or facts.has_purchase or exists (
      select 1 from public.catalogs quote
      where quote.workspace_id=facts.workspace_id and quote.company_id=facts.id and quote.quote_status in ('shared','accepted')
    ))
    and (facts.next_followup_at is null or facts.next_followup_at<=now())
    and not exists (
      select 1 from public.email_message_followups pending
      join public.contacts contact on contact.workspace_id=pending.workspace_id and lower(contact.email)=lower(pending.recipient)
      where pending.workspace_id=facts.workspace_id and contact.company_id=facts.id
        and pending.status in ('scheduled','processing','uncertain')
    )
    and not exists (
      select 1 from public.email_auto_replies active
      join public.contacts contact on contact.workspace_id=active.workspace_id and lower(contact.email)=lower(active.recipient)
      where active.workspace_id=facts.workspace_id and contact.company_id=facts.id and active.enabled
    ), facts.owner_id
  from facts order by facts.id;
$$;

revoke all on function public.crm_dormant_customers(uuid,integer,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.crm_dormant_customers(uuid,integer,uuid,uuid,boolean) to crm_workspace_server,service_role;

create or replace function public.crm_dormant_customers(p_user_id uuid, p_months integer, p_company_id uuid default null, p_after uuid default null)
returns table(company_id uuid, contact_id uuid, last_activity_at timestamptz, eligible boolean)
language sql stable security invoker set search_path='' as $$
  select customer.company_id, customer.contact_id, customer.last_activity_at, customer.eligible
  from public.crm_dormant_customers(p_user_id,p_months,p_company_id,p_after,false) customer
  order by customer.company_id;
$$;

notify pgrst,'reload schema';

commit;
