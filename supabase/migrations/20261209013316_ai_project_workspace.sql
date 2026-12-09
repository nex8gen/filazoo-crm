begin;
set local lock_timeout = '5s';

alter table public.ai_projects
  add column instructions text not null default '',
  add constraint ai_projects_instructions_length check (length(instructions) <= 8000);
grant update (name, instructions) on public.ai_projects to crm_workspace_server;

create table public.ai_project_resources (
  workspace_id uuid not null,
  user_id uuid not null,
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  slot smallint not null check (slot between 1 and 10),
  kind text not null check (kind in ('note', 'link', 'file')),
  name text not null check (name = btrim(name) and length(name) between 1 and 160),
  content text not null default '' check (length(content) <= 12000),
  url text not null default '',
  media_type text not null default '',
  size integer not null default 0,
  file_data bytea,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (workspace_id, user_id, project_id, id),
  foreign key (workspace_id, user_id, project_id)
    references public.ai_projects(workspace_id, user_id, id) on delete cascade,
  check (case when removed_at is not null then
    content = '' and url = '' and media_type = '' and size = 0 and file_data is null
    else
      (kind = 'note' and length(content) > 0 and url = '' and media_type = '' and size = 0 and file_data is null)
      or (kind = 'link' and length(url) <= 2000 and url ~ '^https?://[^/[:space:]]'
        and media_type = '' and size = 0 and file_data is null)
      or (kind = 'file' and url = '' and media_type ~ '^[a-z0-9.+-]+/[a-z0-9.+-]+$'
        and length(media_type) <= 120 and size between 1 and 1500000
        and file_data is not null and octet_length(file_data) = size)
  end)
);
create unique index ai_project_resources_active_slot
  on public.ai_project_resources(workspace_id, user_id, project_id, slot)
  where removed_at is null;

alter table public.ai_project_resources enable row level security;
revoke all on public.ai_project_resources from public, anon, authenticated, service_role, crm_workspace_server;
grant select, insert on public.ai_project_resources to service_role, crm_workspace_server;
grant update (removed_at, content, url, media_type, size, file_data) on public.ai_project_resources to service_role, crm_workspace_server;
create policy ai_project_resources_owner on public.ai_project_resources to crm_workspace_server
  using (
    workspace_id = (select crm_tenancy.workspace_id())
    and user_id = (select nullif(current_setting('request.headers', true)::jsonb->>'x-crm-user-id', '')::uuid)
  )
  with check (
    workspace_id = (select crm_tenancy.workspace_id())
    and user_id = (select nullif(current_setting('request.headers', true)::jsonb->>'x-crm-user-id', '')::uuid)
  );

create function public.add_ai_project_resource(
  p_workspace_id uuid, p_user_id uuid, p_project_id uuid, p_kind text,
  p_name text, p_content text, p_url text, p_media_type text, p_size integer, p_file_data bytea
) returns setof public.ai_project_resources
language plpgsql security invoker set search_path = '' as $$
declare
  available_slot smallint;
begin
  -- Serialize additions to the same project. Each active row owns one of ten slots.
  perform 1 from public.ai_projects p
  where p.workspace_id = p_workspace_id and p.user_id = p_user_id and p.id = p_project_id
  for no key update;
  if not found then return; end if;

  select slot_number into available_slot
  from generate_series(1, 10) as slots(slot_number)
  where not exists (
    select 1 from public.ai_project_resources r
    where r.workspace_id = p_workspace_id and r.user_id = p_user_id and r.project_id = p_project_id
      and r.slot = slot_number and r.removed_at is null
  )
  order by slot_number
  limit 1;
  if available_slot is null then
    raise exception using errcode = 'PT409', message = 'This project already has 10 resources.';
  end if;

  return query
  insert into public.ai_project_resources(
    workspace_id, user_id, project_id, slot, kind, name, content, url, media_type, size, file_data
  ) values (
    p_workspace_id, p_user_id, p_project_id, available_slot, p_kind, p_name, p_content, p_url, p_media_type, p_size, p_file_data
  )
  returning *;
end;
$$;
revoke all on function public.add_ai_project_resource(uuid, uuid, uuid, text, text, text, text, text, integer, bytea)
  from public, anon, authenticated, service_role, crm_workspace_server;
grant execute on function public.add_ai_project_resource(uuid, uuid, uuid, text, text, text, text, text, integer, bytea)
  to crm_workspace_server;

commit;
