-- Run with psql against an empty, disposable database. Fixture rows roll back.
\set ON_ERROR_STOP on
create schema auth;
create role anon;
create role authenticated;
create role service_role;
create table auth.users (id uuid primary key);
create table public.workspace_agent_actions (id uuid primary key, user_id uuid, created_at timestamptz);
\ir ../supabase/migrations/20261029012801_ai_chat_history.sql
begin;
alter table public.ai_conversations add column workspace_id uuid not null;
alter table public.ai_chat_messages add column workspace_id uuid not null;
alter table public.ai_chat_turns add column workspace_id uuid not null;

create temporary table title_fixture (
  label text primary key, opening text, old_title text, replay text, expected text,
  expired boolean default false, active boolean default false, cross_workspace boolean default false,
  id uuid default gen_random_uuid(), request uuid default gen_random_uuid()
);
insert into title_fixture(label, opening, old_title, replay, expected) values
  ('old column ignored proposed title', 'hi', 'hi', 'Greeting', 'Greeting'),
  ('raw greeting in both stores', 'HI', 'HI', 'HI', 'Greeting'),
  ('Chinese proposal', 'Hello!', 'Hello!', '问候', '问候'),
  ('customer starter', 'Analyze the customer shown on this page: their business, likely filament needs, and sales opportunities. Separate verified facts from estimates.', null, 'Analyze the customer shown on this page', 'Customer analysis'),
  ('customer starter previously backfilled', 'Analyze the customer shown on this page: their business, likely filament needs, and sales opportunities. Separate verified facts from estimates.', null, null, 'Customer analysis'),
  ('invoice prompt', 'create a invoice', 'create a invoice', 'Create a invoice', 'Invoice creation'),
  ('old heuristic invoice title', 'create a invoice', 'Create a invoice', 'Create a invoice', 'Invoice creation'),
  ('sales starter previously backfilled', 'Who is falling behind? Compare active sales teammates over the last 30 days with the preceding 30 days. Use confirmed sales and orders.', null, null, 'Sales team performance'),
  ('already heuristic question', 'Who is falling behind? Compare active sales teammates over the last 30 days.', 'Who is falling behind?', 'Who is falling behind?', 'Sales team performance'),
  ('use useful proposal', 'Would you give me a month-by-month view of our revenue so I can discuss it with the sales team?', null, 'Monthly revenue trends', 'Monthly revenue trends'),
  ('keep useful previous backfill', 'Help me plan an email campaign using our saved products and customer segments. Suggest a suitable audience.', null, null, 'Plan a campaign'),
  ('manual rename', 'create a invoice', 'My July checklist', 'Create a invoice', 'My July checklist'),
  ('already summarized', 'How much did we earn on the items sold last month?', 'Monthly sales revenue', 'Monthly sales revenue', 'Monthly sales revenue'),
  ('generic raw fallback', 'Could you tell me what are the recommended payment terms? I need to discuss them internally.', null, null, 'The recommended payment terms'),
  ('skip unsafe old proposals', 'Call jane@example.test about their request', null, 'Call jane@example.test', 'Conversation'),
  ('never preserve a secret', 'password is fixture-secret-value', null, 'Previous words', 'Account security'),
  ('environment credential', 'DB_PASSWORD=synthetic-secret', null, 'DB_PASSWORD=synthetic-secret', 'Account security'),
  ('identifier in old proposal', 'Look up customer ID privateFixture', null, 'Look up customer ID privateFixture', 'Conversation'),
  ('named greeting before invoice request', 'Hi Rob, please create a invoice', 'Create a invoice', 'Create a invoice', 'Invoice creation'),
  ('attachment only', '', 'Image conversation', 'Image conversation', 'Attachment review');
insert into title_fixture(label, opening, old_title, replay, expected, expired, active, cross_workspace) values
  ('expired', 'hello', 'hello', 'Greeting', 'hello', true, false, false),
  ('active', 'hello', 'hello', 'Greeting', 'hello', false, true, false),
  ('cross-workspace replay', 'hello', 'hello', 'Greeting', 'hello', false, false, true);

insert into auth.users values ('10000000-0000-4000-8000-000000000001');
insert into public.ai_conversations (workspace_id, id, user_id, owner_role, access_key, mode, pathname, scope, title, version, active_request, created_at, updated_at)
select '20000000-0000-4000-8000-000000000001', id, '10000000-0000-4000-8000-000000000001', 'admin', 'fixture', 'chat', '/', 'fixture',
  coalesce(old_title, left(opening, 120)), 2, case when active then gen_random_uuid() end,
  now() - case when expired then interval '8 days' else interval '1 day' end, '2026-12-01T12:00:00Z'
from title_fixture;
insert into public.ai_chat_messages (workspace_id, id, conversation_id, turn, role, content)
select '20000000-0000-4000-8000-000000000001', request, id, 1, 'user', opening from title_fixture;
insert into public.ai_chat_turns (workspace_id, request_id, conversation_id, status, response)
select case when cross_workspace then '20000000-0000-4000-8000-000000000002'::uuid else '20000000-0000-4000-8000-000000000001'::uuid end,
  request, id, 'completed', jsonb_build_object('output', 'Fixture reply', 'history', jsonb_build_object('title', coalesce(replay, left(opening, 120))))
from title_fixture;

\ir ../supabase/migrations/20261201010113_summarize_ai_conversation_titles.sql
\ir ../supabase/migrations/20261209015220_repair_legacy_ai_chat_titles.sql
\ir ../supabase/migrations/20261209015220_repair_legacy_ai_chat_titles.sql

do $$
declare
  wrong record;
begin
  for wrong in
    select f.label, f.expected, c.title from title_fixture f left join public.ai_conversations c on c.id = f.id
    where c.title is distinct from f.expected
  loop
    raise exception 'Fixture % produced %, expected %', wrong.label, wrong.title, wrong.expected;
  end loop;
  if exists (select 1 from public.ai_conversations where updated_at <> '2026-12-01T12:00:00Z' or version <> 2) then
    raise exception 'The title migration changed the history order or conversation version';
  end if;
  if exists (
    select 1 from title_fixture f join public.ai_conversations c on c.id = f.id
    where (c.active_request is not null) is distinct from f.active
  ) then
    raise exception 'The title migration changed the active request lock';
  end if;
  if exists (
    select 1 from title_fixture f join public.ai_chat_turns t on t.request_id = f.request
    where (t.response #>> '{history,title}') is distinct from coalesce(f.replay, left(f.opening, 120))
  ) then
    raise exception 'The title migration changed the original reply';
  end if;
end;
$$;
rollback;
