begin;

-- Extend only the model allowlists. Preserve tenant, subscription, credit and
-- membership checks and each installation's existing function permissions.
-- Keep Sol admitted until earlier deployments have finished their requests.
do $$
declare signature text; definition text;
begin
 foreach signature in array array[
  'public.reserve_ai_budget(uuid,text,bigint)',
  'crm_billing.reserve_ai_budget_before_credits(uuid,text,bigint)'
 ] loop
  select pg_get_functiondef(signature::regprocedure) into strict definition;
  if position('''openai/gpt-6.1-terra''' in definition)>0 then continue; end if;
  if position('''openai/gpt-6.2-sol''' in definition)=0 then
   raise exception 'Expected model allowlist missing in %',signature;
  end if;
  execute replace(definition,'''openai/gpt-6.2-sol''','''openai/gpt-6.2-sol'',''openai/gpt-6.1-terra''');
 end loop;
end $$;

commit;
