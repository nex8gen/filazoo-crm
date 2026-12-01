begin;
set local lock_timeout = '5s';

create table public.ai_projects (
  workspace_id uuid not null default crm_tenancy.workspace_id() references public.workspaces(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (name = btrim(name) and length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id, id)
);
create index ai_projects_user_idx on public.ai_projects(user_id);
create index ai_projects_list_idx on public.ai_projects(workspace_id, user_id, created_at desc, id);
alter table public.ai_projects enable row level security;
revoke all on public.ai_projects from public, anon, authenticated, crm_workspace_server;
grant select, insert on public.ai_projects to service_role, crm_workspace_server;
create policy ai_projects_owner on public.ai_projects to crm_workspace_server
  using (
    workspace_id = (select crm_tenancy.workspace_id())
    and user_id = (select nullif(current_setting('request.headers', true)::jsonb->>'x-crm-user-id', '')::uuid)
  )
  with check (
    workspace_id = (select crm_tenancy.workspace_id())
    and user_id = (select nullif(current_setting('request.headers', true)::jsonb->>'x-crm-user-id', '')::uuid)
  );

alter table public.ai_conversations
  add column project_id uuid,
  add constraint ai_conversations_project_fkey foreign key (workspace_id, user_id, project_id)
    references public.ai_projects(workspace_id, user_id, id) on delete cascade,
  add constraint ai_conversations_project_scope check (
    (project_id is null and scope not like 'project:%')
    or (project_id is not null and pathname = '/' and mode in ('chat', 'agent')
      and scope like 'project:' || project_id::text || ':%')
  );
create index ai_conversations_project_idx
  on public.ai_conversations(workspace_id, user_id, project_id, owner_role, access_key, archived, pinned desc, updated_at desc, id)
  where project_id is not null;
create policy ai_conversations_project_owner on public.ai_conversations as restrictive to crm_workspace_server
  using (
    project_id is null
    or user_id = (select nullif(current_setting('request.headers', true)::jsonb->>'x-crm-user-id', '')::uuid)
  )
  with check (
    project_id is null
    or user_id = (select nullif(current_setting('request.headers', true)::jsonb->>'x-crm-user-id', '')::uuid)
  );

create function public.search_project_ai_conversations(
  p_user_id uuid, p_role text, p_access_key text, p_project_id uuid,
  p_archived boolean, p_search text, p_offset integer
) returns setof public.ai_conversations
language sql stable security invoker set search_path = public, pg_temp as $$
  select c.* from public.ai_conversations c
  where c.workspace_id = crm_tenancy.workspace_id()
    and c.user_id = p_user_id and c.owner_role = p_role and c.access_key = p_access_key
    and c.project_id = p_project_id
    and c.archived = p_archived and c.version > 0 and c.created_at > now() - interval '7 days'
    and (p_search = '' or to_tsvector('simple', c.title) @@ plainto_tsquery('simple', p_search)
      or exists (select 1 from public.ai_chat_messages m where m.workspace_id = c.workspace_id and m.conversation_id = c.id
        and to_tsvector('simple', m.content) @@ plainto_tsquery('simple', p_search)))
  order by c.pinned desc, c.updated_at desc, c.id
  limit 31 offset greatest(0, least(p_offset, 10000));
$$;
revoke all on function public.search_project_ai_conversations(uuid, text, text, uuid, boolean, text, integer) from public, anon, authenticated;
grant execute on function public.search_project_ai_conversations(uuid, text, text, uuid, boolean, text, integer) to service_role, crm_workspace_server;

create or replace function public.search_page_ai_conversations(
  p_user_id uuid, p_role text, p_access_key text, p_pathname text,
  p_archived boolean, p_search text, p_offset integer
) returns setof public.ai_conversations
language sql stable security invoker set search_path = public, pg_temp as $$
  select c.* from public.ai_conversations c
  where c.user_id = p_user_id and c.owner_role = p_role and c.access_key = p_access_key
    and c.project_id is null and c.pathname = p_pathname and c.mode in ('chat', 'agent')
    and c.archived = p_archived and c.version > 0 and c.created_at > now() - interval '7 days'
    and (p_search = '' or to_tsvector('simple', c.title) @@ plainto_tsquery('simple', p_search)
      or exists (select 1 from public.ai_chat_messages m where m.workspace_id = c.workspace_id and m.conversation_id = c.id
        and to_tsvector('simple', m.content) @@ plainto_tsquery('simple', p_search)))
  order by c.pinned desc, c.updated_at desc, c.id
  limit 31 offset greatest(0, least(p_offset, 10000));
$$;

create or replace function public.search_workspace_ai_conversations(
  p_user_id uuid, p_role text, p_access_key text,
  p_archived boolean, p_search text, p_offset integer
) returns setof public.ai_conversations
language sql stable security invoker set search_path = public, pg_temp as $$
  select c.* from public.ai_conversations c
  where c.user_id = p_user_id and c.owner_role = p_role and c.access_key = p_access_key
    and c.project_id is null and c.archived = p_archived and c.version > 0 and c.created_at > now() - interval '7 days'
    and (p_search = '' or to_tsvector('simple', c.title) @@ plainto_tsquery('simple', p_search)
      or exists (select 1 from public.ai_chat_messages m where m.workspace_id = c.workspace_id and m.conversation_id = c.id
        and to_tsvector('simple', m.content) @@ plainto_tsquery('simple', p_search)))
  order by c.pinned desc, c.updated_at desc, c.id
  limit 31 offset greatest(0, least(p_offset, 10000));
$$;

commit;
