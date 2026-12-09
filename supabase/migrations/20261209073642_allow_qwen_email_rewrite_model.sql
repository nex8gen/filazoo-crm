begin;

-- Extend the reservation model allowlists and preserve the credit and membership checks.
do $$
declare signature text; definition text;
begin
 foreach signature in array array[
  'public.reserve_ai_budget(uuid,text,bigint)',
  'crm_billing.reserve_ai_budget_before_credits(uuid,text,bigint)'
 ] loop
  select pg_get_functiondef(signature::regprocedure) into strict definition;
  if position('''alibaba/qwen3.7-flash''' in definition)>0 then continue; end if;
  if position('''openai/gpt-6.1-terra''' in definition)=0 then
   raise exception 'Expected model allowlist missing in %',signature;
  end if;
  execute replace(definition,'''openai/gpt-6.1-terra''','''openai/gpt-6.1-terra'',''alibaba/qwen3.7-flash''');
 end loop;
end $$;

commit;
