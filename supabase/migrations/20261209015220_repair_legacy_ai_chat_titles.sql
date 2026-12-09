-- The original completion RPC saved the opening message as the title, even
-- when the application had supplied a shorter title in the completed reply.
with first_turns as (
  select c.workspace_id, c.id, c.version, c.title as old_title,
    left(coalesce(nullif(btrim(m.content), ''), 'Image conversation'), 120) as raw_title,
    btrim(regexp_replace(m.content, '[[:space:]]+', ' ', 'g')) as opening,
    case when jsonb_typeof(t.response #> '{history,title}') = 'string'
      then btrim(regexp_replace(t.response #>> '{history,title}', '[[:space:]]+', ' ', 'g')) end as replay_title
  from public.ai_conversations c
  join public.ai_chat_messages m
    on m.workspace_id = c.workspace_id and m.conversation_id = c.id and m.turn = 1 and m.role = 'user'
  join public.ai_chat_turns t
    on t.workspace_id = m.workspace_id and t.conversation_id = m.conversation_id
    and t.request_id = m.id and t.status = 'completed'
  where c.version > 0 and c.active_request is null and c.created_at > now() - interval '7 days'
),
patterns as (
  select
    '^(please[[:space:]]+|(can|could|would|will) you([[:space:]]+please)?[[:space:]]+|help me[[:space:]]+|麻烦帮我|可以帮我|请帮我|帮我|请问|请)[[:space:]]*' as old_filler,
    '^(hi|hello|hey)([[:space:]]+(there|NewAI|Ein|Rob)|[,，][[:space:]]*(NewAI|Ein|Rob|爱因|萝卜))?([[:space:][:punct:]！？，。]|👋)*$|^good (morning|afternoon|evening)([,，]?[[:space:]]+(NewAI|Ein|Rob|爱因|萝卜))?([[:space:][:punct:]！？，。]|👋)*$|^(你好|您好|哈[啰喽]|嗨|早上好|下午好|晚上好)([,，]?[[:space:]]*(NewAI|Ein|Rob|爱因|萝卜))?([[:space:][:punct:]！？，。]|👋)*$' as greeting,
    '((\m|(?<=_))(password|passwd|passphrase|pin|api[ _-]?key|([a-z]+[ _-]?)?token|([a-z]+[ _-]?)?secret|authorization|credentials?)\M[[:space:]]*([:=：]|\m(is|are)\M)|\mauthorization[[:space:]]+bearer\M|(密码|口令|令牌|密钥)[[:space:]]*([:=：]|是|为))' as credential,
    '([a-z][a-z0-9+.-]*://|www\.|([[:alnum:]-]+\.)+[[:alpha:]]{2,}|[[:alnum:]_.+-]+@[[:alnum:].-]+|[[:digit:]]{6,}|([[:digit:]][ ().-]*){8,}|\m[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\M|\m(sk-|gh[pousr]_|github_pat_|xox[a-z]-)[a-z0-9_-]{6,}\M|\m[a-z][a-z0-9]*[-_][0-9][a-z0-9_-]*\M|\m[a-z0-9_]{24,}\M|\m(record|customer|company|invoice|quotation|order|task)[[:space:]]+((id|no\.?)\M[[:space:]:#]*|#[[:space:]]*)[a-z0-9_-]+|(^|[[:space:]])/[a-z]+/)' as identifier
),
phrases as (
  select f.*, p.*,
    opening ~ '^[一-鿿]' or coalesce(replay_title ~ '[一-鿿]', false) as chinese,
    btrim((regexp_split_to_array(regexp_replace(btrim(regexp_replace(raw_title, '[[:space:]]+', ' ', 'g')), old_filler, '', 'i'),
      '[.!?;:]+[[:space:]]|[。！？；：]'))[1], ' .,!?;:。！？；：，') as old_headline,
    btrim(regexp_replace(opening, '^(?:(?:hi|hello|hey)(?:[,，]?[[:space:]]+(?:there|NewAI|Ein|Rob)\M)?\M[,!，！[:space:]]+|(?:please\M|(?:can|could|would|will)(?: you(?: please)?)?\M|help me(?: to)?\M|i (?:want|need|would like) (?:you )?to\M|tell me(?: about)?\M)[[:space:],!：:]+|(?:你好|您好|麻烦帮我|可以帮我|请帮我|帮我|请问|请)[[:space:]，！：]*)+', '', 'i')) as request
  from first_turns f cross join patterns p
),
classified as (
  select p.*,
    case
      when old_headline ~ '[一-鿿]' then rtrim(left(old_headline, 24), ' .,!?;:。！？；：，')
      when char_length(old_headline) <= 48 then old_headline
      else regexp_replace(left(old_headline, 49), '[[:space:]]+[^[:space:]]*$', '')
    end as old_excerpt,
    case
      when opening ~* credential then case when chinese then '账户安全' else 'Account security' end
      when opening ~* greeting then case when chinese then '问候' else 'Greeting' end
      when opening = '' then case when chinese then '查看附件' else 'Attachment review' end
      when request ~* '^((create|make|draft|prepare|generate)([[:space:]]+(a|an|new|draft))*[[:space:]]+(invoice|invioce)\M|(创建|开具|生成|起草)(一[张份])?(发票|账单))' then
        case when chinese then '创建发票' else 'Invoice creation' end
      when request ~* '^(analyze (the |this )?customer (shown|on this page)\M|分析(当前|这个|本页的|此)客户)' then
        case when chinese then '客户分析' else 'Customer analysis' end
      when request ~* '^(who is falling behind\?|compare (active )?sales teammates\M|谁的业绩正在落后)' then
        case when chinese then '销售团队业绩' else 'Sales team performance' end
      when request ~* '^create up to three prioritized review tasks for actionable findings in my current workflow analytics' then 'Create follow-up tasks'
      when request ~* '^plan an email campaign using our saved products and customer segments' then 'Plan a campaign'
    end as known_topic
  from phrases p
),
topics as (
  select c.*,
    btrim(regexp_replace((regexp_split_to_array(regexp_replace(request,
      '^(?:(?:what (?:is|are)|how (?:do|can) (?:i|we)|how to)\M[[:space:]]+|什么是|如何|怎样)[[:space:]]*', '', 'i'),
      '[.!?;:]+([[:space:]]|$)|[。！？；：，]|,[[:space:]]|[[:space:]]+(using|based on|including|make sure)[[:space:]]', 'i'))[1],
      '[[:cntrl:]<>*_#`]+', ' ', 'g'), ' .,!?;:。！？；：，') as topic
  from classified c
  where old_title collate "C" = raw_title
    or (replay_title collate "C" = old_title and (
      (lower(old_title) = lower(left(opening, char_length(old_title)))
        and substr(opening, char_length(old_title) + 1, 1) !~ '[[:alnum:]]')
      or (lower(old_title) = lower(left(request, char_length(old_title)))
        and substr(request, char_length(old_title) + 1, 1) !~ '[[:alnum:]]')
    ))
    -- The preceding migration may have replaced an exact raw/replay match
    -- with this excerpt while keeping the original replay for provenance.
    or (replay_title collate "C" = btrim(regexp_replace(raw_title, '[[:space:]]+', ' ', 'g')) and old_title collate "C" = old_excerpt)
),
selected as (
  select workspace_id, id, version, old_title,
    case
      when known_topic is not null then known_topic
      when char_length(replay_title) between 1 and 48
        and lower(replay_title) <> lower(opening) and replay_title collate "C" <> raw_title
        and replay_title !~* credential and replay_title !~* identifier
        and replay_title !~ '[<>*_#`\[\]?？]'
        and replay_title !~* '[[:space:]](at|for|from|of|to|with|and|the|a|an)$' then replay_title
      when opening !~* identifier and topic ~ '[[:alnum:]一-鿿]' then
        upper(left(topic, 1)) || substr(case
          when char_length(topic) <= 48 then topic
          when chinese then left(topic, 24)
          else regexp_replace(left(topic, 49), '[[:space:]]+[^[:space:]]*$', '')
        end, 2)
      else case when chinese then '对话' else 'Conversation' end
    end as proposed_title
  from topics
),
titles as (
  select workspace_id, id, version, old_title,
    regexp_replace(proposed_title, '([[:space:]]+(at|for|from|of|to|with|and|the|a|an))+$', '', 'i') as title
  from selected
)
update public.ai_conversations c
set title = t.title
from titles t
where c.workspace_id = t.workspace_id and c.id = t.id and c.version = t.version
  and c.active_request is null and c.title collate "C" = t.old_title
  and char_length(t.title) between 1 and 48 and t.title collate "C" <> t.old_title;
