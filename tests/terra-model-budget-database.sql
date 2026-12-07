-- Verify pricing admission and tenant isolation without a provider call or
-- permanent changes to a member's credits. Run after the Terra migration.
begin;
do $$
declare member_id uuid; w uuid; result jsonb; denied boolean;
begin
 select m.user_id,m.workspace_id into strict member_id,w
 from public.workspace_members m
 where m.activated_at is not null and m.role='admin'
  and (crm_billing.entitlement(m.workspace_id)->>'active')::boolean
  and (crm_billing.credit_balance(m.workspace_id)->>'remainingMicros')::bigint>0
 order by m.created_at limit 1;
 perform set_config('crm.workspace_id',w::text,true);
 perform set_config('role','crm_workspace_server',true);
 result:=public.reserve_ai_budget(member_id,'openai/gpt-6.1-terra',1);
 if result->>'allowed'<>'true' then raise exception 'Terra reservation denied: %',result; end if;
 if not exists(select 1 from public.ai_budget_reservations
  where id=(result->>'reservationId')::uuid and workspace_id=w
   and user_id=member_id and model='openai/gpt-6.1-terra' and reserved_micros=1)
  then raise exception 'Reservation lost tenant or member attribution'; end if;
 perform public.settle_ai_budget(member_id,(result->>'reservationId')::uuid,0);
 denied:=false;
 begin
  perform public.reserve_ai_budget(gen_random_uuid(),'openai/gpt-6.1-terra',1);
 exception when insufficient_privilege then denied:=true;
 end;
 if not denied then raise exception 'Non-member could reserve credits'; end if;
 if has_function_privilege('anon','public.reserve_ai_budget(uuid,text,bigint)','EXECUTE')
  or has_function_privilege('authenticated','public.reserve_ai_budget(uuid,text,bigint)','EXECUTE')
  then raise exception 'Reservation RPC exposed to browser roles'; end if;
end $$;
rollback;
