-- Run in a transaction ending in rollback. The fixture creates synthetic accounts only.
do $$
declare
 first_user uuid:=gen_random_uuid();
 second_user uuid:=gen_random_uuid();
 unverified_user uuid:=gen_random_uuid();
 code text:=encode(sha256(uuid_send(gen_random_uuid())),'hex');
 promo_id uuid;
 old_workspace uuid;
 new_workspace uuid;
 preview jsonb;
 first_order jsonb;
 second_order jsonb;
 retry_order jsonb;
 entitlement jsonb;
 denied boolean;
 starts_at timestamptz;
 ends_at timestamptz;
begin
 if has_table_privilege('authenticated','crm_billing.subscription_discount_campaigns','select')
  or has_table_privilege('anon','crm_billing.subscription_discount_campaigns','select')
  or has_table_privilege('crm_workspace_server','crm_billing.subscription_discount_campaigns','select')
 then raise exception 'FAIL: campaign table is not private'; end if;

 insert into auth.users(id,aud,role,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
 values(first_user,'authenticated','authenticated',first_user||'@example.invalid',now(),'{}','{}',now(),now()),
  (second_user,'authenticated','authenticated',second_user||'@other.example.invalid',now(),'{}','{}',now(),now()),
  (unverified_user,'authenticated','authenticated',unverified_user||'@example.invalid',null,'{}','{}',now(),now());
 insert into crm_billing.subscription_discount_campaigns (code_hash) values (code) returning id into promo_id;

 perform set_config('role','service_role',true);
 old_workspace:=(public.create_current_package_subscription_order(first_user,null,'Unfinished checkout','starter',1,'subscription',
  'FZ'||replace(gen_random_uuid()::text,'-',''),1)->>'workspace_id')::uuid;
 preview:=public.check_subscription_discount(first_user,null,code);
 if preview is distinct from jsonb_build_object('discountPercent',100,'periodMonths',2)
 then raise exception 'FAIL: promo preview does not advertise two months: %',preview; end if;

 denied:=false;
 begin perform public.check_subscription_discount(first_user,old_workspace,code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: campaign previews for an existing workspace'; end if;

 denied:=false;
 begin perform public.redeem_subscription_discount(first_user,old_workspace,null,'starter',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: campaign redeems on an existing workspace'; end if;

 denied:=false;
 begin perform public.redeem_subscription_discount(unverified_user,null,'Unverified user','starter',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: unverified account redeemed the campaign'; end if;

 denied:=false;
 begin perform public.redeem_subscription_discount(second_user,null,'','starter',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: invalid workspace name redeemed the campaign'; end if;
 perform public.check_subscription_discount(second_user,null,code);

 first_order:=public.redeem_subscription_discount(first_user,null,'First workspace','business',12,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 new_workspace:=(first_order->>'workspace_id')::uuid;
 starts_at:=(first_order->>'period_start')::timestamptz;
 ends_at:=(first_order->>'period_end')::timestamptz;
 if new_workspace=old_workspace or first_order->>'status' is distinct from 'paid'
  or (first_order->>'catalog_version')::integer is distinct from 6
  or (first_order->>'period_months')::integer is distinct from 2
  or (first_order->>'amount_fen')::integer is distinct from 0
  or (first_order->>'discount_amount_fen')::integer is distinct from 185800
  or first_order->>'subscription_discount_id' is null or first_order->>'alipay_trade_no' is not null
  or ends_at is distinct from (((starts_at at time zone 'Asia/Shanghai')+interval '2 months') at time zone 'Asia/Shanghai')
 then raise exception 'FAIL: wrong order for annual input using campaign: %',first_order; end if;

 retry_order:=public.redeem_subscription_discount(first_user,null,'First workspace','business',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 if retry_order->>'id' is distinct from first_order->>'id' then raise exception 'FAIL: retry granted another order'; end if;

 denied:=false;
 begin perform public.redeem_subscription_discount(first_user,null,'Different workspace','starter',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: same account used campaign for a different order'; end if;

 update crm_billing.subscription_discount_campaigns
  set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where code_hash=code;
 denied:=false;
 begin perform public.redeem_subscription_discount(second_user,null,'Expired campaign','starter',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: expired campaign redeemed'; end if;

 update crm_billing.subscription_discount_campaigns set expires_at=null,revoked_at=now() where code_hash=code;
 denied:=false;
 begin perform public.check_subscription_discount(second_user,null,code);
 exception when raise_exception then denied:=true; end;
 if not denied then raise exception 'FAIL: revoked campaign previews'; end if;
 update crm_billing.subscription_discount_campaigns set revoked_at=null where code_hash=code;

 second_order:=public.redeem_subscription_discount(second_user,null,'Second workspace','starter',1,'FZ'||replace(gen_random_uuid()::text,'-',''),code);
 if second_order->>'workspace_id' is not distinct from first_order->>'workspace_id'
  or (second_order->>'period_months')::integer is distinct from 2
  or (second_order->>'discount_amount_fen')::integer is distinct from 27800
 then raise exception 'FAIL: another verified account could not redeem the same campaign: %',second_order; end if;

 perform set_config('role','postgres',true);
 entitlement:=crm_billing.entitlement(new_workspace);
 if (entitlement->>'active')::boolean is distinct from true or entitlement->>'plan' is distinct from 'business'
  or (entitlement->>'periodMonths')::integer is distinct from 2
  or (entitlement->>'resetsAt')::timestamptz is distinct from (((starts_at at time zone 'Asia/Shanghai')+interval '1 month') at time zone 'Asia/Shanghai')
 then raise exception 'FAIL: wrong entitlement for campaign workspace: %',entitlement; end if;

 if (select count(*) from crm_billing.credit_grants where workspace_id=new_workspace and kind='included' and amount_micros=15000000)<>2
  or (crm_billing.credit_balance(new_workspace)->>'remainingMicros')::bigint is distinct from 15000000
  or not exists(select 1 from crm_billing.credit_grants
   where workspace_id=new_workspace and kind='included' and expires_at=ends_at)
 then raise exception 'FAIL: campaign did not grant two separate monthly credit allowances'; end if;

 if (select count(*) from crm_billing.subscription_discounts d where d.campaign_id=promo_id and d.redeemed_order_id is not null)<>2
 then raise exception 'FAIL: campaign did not record one redemption per account'; end if;
end $$;
select 'shared subscription discount verification passed' as result;
