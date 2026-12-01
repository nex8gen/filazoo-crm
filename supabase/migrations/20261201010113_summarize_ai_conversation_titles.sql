-- Save the server-generated title in the same transaction as the reply.
create or replace function public.finish_ai_chat_turn(p_user_id uuid,p_conversation_id uuid,p_request_id uuid,p_user_message jsonb,p_response jsonb,p_summary text) returns void
language plpgsql security invoker set search_path = public,pg_temp as $$
declare
  c public.ai_conversations;
  action_id uuid;
  saved_title text;
  proposed_title text;
begin
  select * into c from public.ai_conversations where id=p_conversation_id and user_id=p_user_id for update;
  if not found then raise exception 'Conversation unavailable'; end if;
  if exists(select 1 from public.ai_chat_turns where request_id=p_request_id and conversation_id=c.id and status='completed') then return; end if;
  if c.active_request is distinct from p_request_id then raise exception 'Request does not own conversation'; end if;
  if jsonb_typeof(p_response->'output') <> 'string' then raise exception 'Missing assistant reply'; end if;

  saved_title := c.title;
  if c.version=0 and c.title='New conversation' then
    proposed_title := btrim(p_response#>>'{history,title}');
    if jsonb_typeof(p_response#>'{history,title}')='string' and char_length(proposed_title) between 1 and 120 then
      saved_title := proposed_title;
    else
      saved_title := left(coalesce(nullif(btrim(p_user_message->>'content'),''),'Image conversation'),120);
    end if;
  end if;
  if jsonb_typeof(p_response->'history')='object' then
    p_response := jsonb_set(p_response, '{history,title}', to_jsonb(saved_title));
  end if;

  for action_id in select (x->>'id')::uuid from jsonb_array_elements(coalesce(p_response->'actions','[]'::jsonb)) x loop
    update public.workspace_agent_actions set conversation_id=c.id where id=action_id and user_id=p_user_id and (conversation_id is null or conversation_id=c.id);
    if not found then raise exception 'Action does not belong to conversation owner'; end if;
  end loop;
  insert into public.ai_chat_messages(id,conversation_id,turn,role,content,metadata)
    values(p_request_id,c.id,c.version+1,'user',coalesce(p_user_message->>'content',''),jsonb_build_object('attachmentNames',coalesce(p_user_message->'attachmentNames','[]'::jsonb)));
  insert into public.ai_chat_messages(conversation_id,turn,role,content,metadata)
    values(c.id,c.version+1,'assistant',p_response->>'output',p_response-'output'-'history');
  update public.ai_chat_turns set status='completed',response=p_response where request_id=p_request_id and conversation_id=c.id;
  update public.ai_conversations set version=version+1,active_request=null,updated_at=now(),summary=left(p_summary,5000),title=saved_title where id=c.id;
end; $$;

-- Only retitle retained conversations whose title matches the original
-- first-message title and the replay that saved it. Keep history ordering.
with legacy as (
  select c.workspace_id, c.id, c.version, c.title as old_title,
    btrim(regexp_replace(c.title, '[[:space:]]+', ' ', 'g')) as opening
  from public.ai_conversations c
  join public.ai_chat_messages m
    on m.workspace_id = c.workspace_id and m.conversation_id = c.id and m.turn = 1 and m.role = 'user'
  join public.ai_chat_turns t
    on t.workspace_id = c.workspace_id and t.conversation_id = c.id and t.request_id = m.id and t.status = 'completed'
  where c.version > 0 and c.active_request is null
    and c.created_at > now() - interval '7 days'
    and c.title collate "C" = left(coalesce(nullif(btrim(m.content), ''), 'Image conversation'), 120)
    and c.title collate "C" = t.response #>> '{history,title}'
),
phrases as (
  select legacy.*,
    btrim((regexp_split_to_array(regexp_replace(opening,
      '^(please[[:space:]]+|(can|could|would|will) you([[:space:]]+please)?[[:space:]]+|help me[[:space:]]+|麻烦帮我|可以帮我|请帮我|帮我|请问|请)[[:space:]]*',
      '', 'i'), '[.!?;:]+[[:space:]]|[。！？；：]'))[1], ' .,!?;:。！？；：，') as headline
  from legacy
),
titles as (
  select workspace_id, id, version, old_title,
    case
      when opening ~* '^Create up to three prioritized review tasks for actionable findings in my current workflow analytics' then 'Create follow-up tasks'
      when opening ~* '^Help me plan an email campaign using our saved products and customer segments' then 'Plan a campaign'
      when opening ~* '^(hi|hello|hey)( there| NewAI)?[[:space:][:punct:]！？，。]*$' then 'Greeting'
      when opening ~ '^(你好|您好|哈喽|嗨|早上好|下午好|晚上好)[[:space:][:punct:]！？，。]*$' then '问候'
      when opening = 'Image conversation' then 'Attachment review'
      when opening ~* '(password|passphrase|api[ _-]?key|token|secret|密码|密钥|令牌)[[:space:]]*([:=：]| is | 为)' then
        case when opening ~ '[一-鿿]' then '账户安全' else 'Account security' end
      when opening ~* '(https?://|www\.|[[:alnum:]_.+-]+@[[:alnum:]_.-]+\.[[:alpha:]]{2,}|[[:digit:]]{7,})' then
        case when opening ~ '[一-鿿]' then '对话' else 'Conversation' end
      when headline ~ '[一-鿿]' then rtrim(left(headline, 24), ' .,!?;:。！？；：，')
      when char_length(headline) <= 48 then headline
      else regexp_replace(left(headline, 49), '[[:space:]]+[^[:space:]]*$', '')
    end as title
  from phrases
)
update public.ai_conversations c
set title = n.title
from titles n
where c.workspace_id = n.workspace_id and c.id = n.id and c.version = n.version
  and c.active_request is null and c.title collate "C" = n.old_title
  and char_length(n.title) between 1 and 48 and n.title is distinct from n.old_title;
