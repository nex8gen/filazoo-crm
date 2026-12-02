begin;
set local lock_timeout='5s';

create table crm_billing.subscription_discount_campaigns (
 id uuid primary key default gen_random_uuid(),
 code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(),
 expires_at timestamptz check (expires_at > created_at),
 revoked_at timestamptz
);
alter table crm_billing.subscription_discount_campaigns enable row level security;
revoke all on crm_billing.subscription_discount_campaigns from public,anon,authenticated,crm_workspace_server;
grant select,insert,update on crm_billing.subscription_discount_campaigns to service_role;
create policy subscription_discount_campaigns_service
 on crm_billing.subscription_discount_campaigns for all to service_role using (true) with check (true);

-- Each claim keeps the existing audited, one-to-one order/discount relationship.
alter table crm_billing.subscription_discounts
 add column campaign_id uuid references crm_billing.subscription_discount_campaigns(id),
 add constraint subscription_discounts_campaign_user unique (campaign_id,user_id);

alter table public.subscription_orders drop constraint subscription_orders_period_months_check;
alter table public.subscription_orders add constraint subscription_orders_period_months_check check (
 period_months in (1,12) or (period_months=2 and subscription_discount_id is not null)
);

-- Retain frozen paid prices and add the gross price for the two-month promotion.
do $$
declare previous_rule text;
begin
 select pg_get_expr(conbin,conrelid) into strict previous_rule from pg_constraint
  where conrelid='public.subscription_orders'::regclass and conname='subscription_catalog_price';
 alter table public.subscription_orders drop constraint subscription_catalog_price;
 execute 'alter table public.subscription_orders add constraint subscription_catalog_price check (
  case when period_months=2 then
   catalog_version=6 and kind=''subscription'' and (
    (plan_id=''starter'' and seats=1 and discount_amount_fen=27800)
    or (plan_id=''pro'' and seats=2 and discount_amount_fen=85800)
    or (plan_id=''business'' and seats=5 and discount_amount_fen=185800)
   )
  else ('||previous_rule||') end
 )';
end $$;

create or replace function public.check_subscription_discount(p_user_id uuid,p_workspace_id uuid,p_code_hash text) returns jsonb
language plpgsql set search_path='' as $$
declare campaign crm_billing.subscription_discount_campaigns;
begin
 if not exists(select 1 from crm_tenancy.verified_user(p_user_id))
 then raise exception 'This discount code is not available for your account'; end if;

 select * into campaign from crm_billing.subscription_discount_campaigns where code_hash=p_code_hash;
 if found then
  if p_workspace_id is not null or campaign.revoked_at is not null
   or (campaign.expires_at is not null and campaign.expires_at<=now())
   or exists(select 1 from crm_billing.subscription_discounts where campaign_id=campaign.id and user_id=p_user_id)
  then raise exception 'This discount code is not available for your account'; end if;
  return jsonb_build_object('discountPercent',100,'periodMonths',2);
 end if;

 if not exists(select 1 from crm_billing.subscription_discounts where code_hash=p_code_hash and user_id=p_user_id
  and campaign_id is null and revoked_at is null and expires_at>now() and redeemed_order_id is null)
 then raise exception 'This discount code is not available for your account'; end if;
 if p_workspace_id is not null and not exists(select 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
  where w.id=p_workspace_id and w.owner_id=p_user_id and m.user_id=p_user_id and m.role='admin' and m.activated_at is not null)
 then raise insufficient_privilege using message='Only the workspace owner can subscribe'; end if;
 return jsonb_build_object('discountPercent',100);
end $$;

create or replace function public.redeem_subscription_discount(p_user_id uuid,p_workspace_id uuid,p_name text,p_plan_id text,p_period_months integer,p_out_trade_no text,p_code_hash text) returns jsonb
language plpgsql set search_path='' as $$
declare
 campaign crm_billing.subscription_discount_campaigns;
 d crm_billing.subscription_discounts;
 o public.subscription_orders;
 package jsonb;
 seed jsonb;
 start_at timestamptz;
 end_at timestamptz;
 first_commercial boolean;
 workspace uuid:=p_workspace_id;
 member_name text;
 granted_months integer:=p_period_months;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 select display_name into member_name from crm_tenancy.verified_user(p_user_id);
 if not found then raise exception 'Verify your email before subscribing'; end if;
 if p_period_months is null or p_period_months not in (1,12) then raise exception 'Choose a valid workspace package'; end if;

 -- Compatible shared locks allow simultaneous redemptions by different users
 -- while ordering campaign revocation against an in-flight checkout.
 select * into campaign from crm_billing.subscription_discount_campaigns where code_hash=p_code_hash for share;
 if found then
  if p_workspace_id is not null or campaign.revoked_at is not null
  then raise exception 'This discount code is not available for your account'; end if;
  granted_months:=2;
  select * into d from crm_billing.subscription_discounts
   where campaign_id=campaign.id and user_id=p_user_id for update;
 else
  select * into d from crm_billing.subscription_discounts
   where code_hash=p_code_hash and user_id=p_user_id and campaign_id is null for update;
  if not found then raise exception 'This discount code is not available for your account'; end if;
 end if;
 if d.revoked_at is not null then raise exception 'This discount code is not available for your account'; end if;

 -- An interrupted checkout can return its existing order without granting time again.
 if d.redeemed_order_id is not null then
  select x.* into o from public.subscription_orders x join public.workspaces w on w.id=x.workspace_id
   join public.workspace_members m on m.workspace_id=w.id and m.user_id=p_user_id
   where x.id=d.redeemed_order_id and x.user_id=p_user_id and w.owner_id=p_user_id and m.role='admin' and m.activated_at is not null;
  if not found or o.status<>'paid' or o.plan_id is distinct from p_plan_id or o.period_months is distinct from granted_months
   or (p_workspace_id is not null and o.workspace_id<>p_workspace_id)
  then raise exception 'This discount code has already been used'; end if;
  return to_jsonb(o);
 end if;

 perform public.check_subscription_discount(p_user_id,p_workspace_id,p_code_hash);
 package:=crm_billing.package_catalog_v6(p_plan_id);
 if package is null then raise exception 'Choose a valid workspace package'; end if;
 if campaign.id is not null then
  -- The standard checkout resumes unfinished workspaces when its ID is omitted.
  -- This promotion creates a fresh workspace, then uses the standard order checks.
  if p_name is null or length(btrim(p_name)) not between 2 and 80
  then raise exception 'Enter a workspace name (2–80 characters)'; end if;
  if (select count(*) from public.workspaces where owner_id=p_user_id)>=10
  then raise exception 'Workspace limit reached'; end if;
  workspace:=gen_random_uuid();
  insert into public.workspaces(id,name,slug,owner_id)
   values(workspace,btrim(p_name),'workspace-'||workspace::text,p_user_id);
  insert into public.workspace_members(workspace_id,user_id,role,display_name,activated_at)
   values(workspace,p_user_id,'admin',member_name,now());
  insert into public.ai_budget_policy(id,workspace_id) values(true,workspace);
  insert into crm_billing.subscription_discounts (code_hash,user_id,campaign_id)
   values(encode(sha256(uuid_send(gen_random_uuid())),'hex'),p_user_id,campaign.id)
   returning * into d;
 end if;

 seed:=public.create_current_package_subscription_order(p_user_id,workspace,p_name,p_plan_id,(package->>'seats')::integer,'subscription',p_out_trade_no,
  case when campaign.id is not null then 1 else p_period_months end);
 select * into strict o from public.subscription_orders where id=(seed->>'id')::uuid for update;
 if o.out_trade_no is distinct from p_out_trade_no then raise exception 'Finish the existing checkout or wait for it to expire before changing plans'; end if;
 if o.status<>'pending' or o.subscription_discount_id is not null then raise exception 'Order is no longer payable'; end if;
 first_commercial:=not exists(select 1 from public.subscription_orders where workspace_id=o.workspace_id and status='paid' and kind='subscription' and catalog_version>=2);
 select greatest(now(),coalesce(max(period_end),now())) into start_at from public.subscription_orders where workspace_id=o.workspace_id and status='paid' and kind='subscription';
 end_at:=case when campaign.id is not null
  then ((start_at at time zone 'Asia/Shanghai')+interval '2 months') at time zone 'Asia/Shanghai'
  else start_at+make_interval(months=>granted_months) end;
 update public.subscription_orders
  set discount_amount_fen=amount_fen*case when campaign.id is not null then 2 else 1 end,
   amount_fen=0,subscription_discount_id=d.id,status='paid',paid_at=now(),
   period_months=granted_months,period_start=start_at,period_end=end_at
  where id=o.id returning * into o;
 update crm_billing.subscription_discounts set redeemed_order_id=o.id where id=d.id;
 if first_commercial then update public.ai_budget_policy set monthly_micros=1000000000000,daily_micros=1000000000000,minimum_shares=1 where workspace_id=o.workspace_id; end if;
 update public.ai_budget_policy set credit_only=true where workspace_id=o.workspace_id;
 perform crm_billing.sync_included_credits(o.workspace_id);
 return to_jsonb(o);
end $$;

-- Use the same anniversary logic and separate included-credit grants as annual orders.
do $$
declare source text; updated text;
begin
 select pg_get_functiondef('crm_billing.entitlement_before_complimentary(uuid)'::regprocedure) into source;
 updated:=replace(source,'if o.period_months=12 then','if o.period_months>1 then');
 if updated=source then raise exception 'Review multi-month subscription entitlements before rollout'; end if;
 source:=replace(updated,'generate_series(0,11)','generate_series(0,o.period_months-1)');
 if source=updated then raise exception 'Review subscription month boundaries before rollout'; end if;
 execute source;

 select pg_get_functiondef('crm_billing.sync_credits_before_complimentary(uuid)'::regprocedure) into source;
 updated:=replace(source,'if e->>''periodMonths''=''12'' then','if (e->>''periodMonths'')::integer>1 then');
 if updated=source then raise exception 'Review multi-month subscription credits before rollout'; end if;
 source:=replace(updated,'generate_series(0,11)','generate_series(0,(e->>''periodMonths'')::integer-1)');
 if source=updated then raise exception 'Review included credit schedule before rollout'; end if;
 execute source;
end $$;

notify pgrst,'reload schema';
commit;
