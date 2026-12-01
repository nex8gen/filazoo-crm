begin;

-- Admit the fixed-price image model to the existing reservation and credit ledger.
create or replace function crm_billing.reserve_ai_budget_before_credits(p_user_id uuid,p_model text,p_micros bigint) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare limits jsonb; reservation_id uuid; credit_mode boolean;
begin
 if p_micros is null or p_micros<=0 or p_model is null or p_model not in (
  'google/gemini-2.5-flash-lite','anthropic/claude-haiku-5.5','openai/gpt-6.2-sol',
  'google/gemini-3.5-flash-lite','openai/gpt-4.1-mini','openai/gpt-5-nano','bfl/flux-kontext-pro'
 ) then raise exception 'Invalid AI reservation'; end if;
 select credit_only into strict credit_mode from public.ai_budget_policy where workspace_id=crm_tenancy.workspace_id() and id for update;
 if not credit_mode then
  limits:=public.read_ai_budget(p_user_id);
  if limits->>'enabled'='false' then return jsonb_build_object('allowed',false,'reason','user_disabled'); end if;
  if p_micros>(limits#>>'{monthly,remainingMicros}')::bigint then return jsonb_build_object('allowed',false,'reason','workspace_monthly'); end if;
  if p_micros>(limits#>>'{daily,remainingMicros}')::bigint then return jsonb_build_object('allowed',false,'reason','user_daily'); end if;
  if p_micros>(limits#>>'{workspaceDaily,remainingMicros}')::bigint then return jsonb_build_object('allowed',false,'reason','workspace_daily'); end if;
 end if;
 insert into public.ai_budget_reservations(user_id,model,reserved_micros) values(p_user_id,p_model,p_micros) returning id into reservation_id;
 return jsonb_build_object('allowed',true,'reservationId',reservation_id);
end $$;

create or replace function public.reserve_ai_budget(p_user_id uuid,p_model text,p_micros bigint) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare w uuid:=crm_tenancy.workspace_id(); result jsonb;
begin
 if p_micros is null or p_micros<=0 or p_model is null or p_model not in (
  'google/gemini-2.5-flash-lite','anthropic/claude-haiku-5.5','openai/gpt-6.2-sol',
  'google/gemini-3.5-flash-lite','openai/gpt-4.1-mini','openai/gpt-5-nano','bfl/flux-kontext-pro'
 ) then raise exception 'Invalid AI reservation'; end if;
 -- Verify membership through tenant RLS before accessing the balance.
 if not exists(select 1 from public.workspace_members where workspace_id=w and user_id=p_user_id and activated_at is not null) then raise insufficient_privilege; end if;
 perform crm_billing.sync_included_credits(w);
 if not (crm_billing.entitlement(w)->>'active')::boolean then return jsonb_build_object('allowed',false,'reason','subscription_inactive'); end if;
 if p_micros>(crm_billing.credit_balance(w)->>'remainingMicros')::bigint then return jsonb_build_object('allowed',false,'reason','credits_exhausted'); end if;
 result:=crm_billing.reserve_ai_budget_before_credits(p_user_id,p_model,p_micros);
 if result->>'allowed'='true' then perform crm_billing.allocate_credits(p_user_id,(result->>'reservationId')::uuid,p_micros); end if;
 return result;
end $$;

commit;
