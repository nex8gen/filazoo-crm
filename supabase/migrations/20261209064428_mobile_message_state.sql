begin;
set local lock_timeout = '5s';

create table public.mobile_message_thread_state (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  thread_id text not null check (length(thread_id) between 1 and 300),
  resolved_through timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, thread_id)
);
create index mobile_message_thread_state_actor_idx on public.mobile_message_thread_state (updated_by);

create table public.mobile_message_send_requests (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  sent boolean not null default false,
  primary key (workspace_id, actor_id, request_id)
);
create index mobile_message_send_requests_actor_idx on public.mobile_message_send_requests (actor_id);

alter table public.mobile_message_thread_state enable row level security;
alter table public.mobile_message_send_requests enable row level security;
revoke all on public.mobile_message_thread_state, public.mobile_message_send_requests from public, anon, authenticated, crm_workspace_server;
grant select, insert, update on public.mobile_message_thread_state, public.mobile_message_send_requests to crm_workspace_server;

create policy mobile_message_thread_scope on public.mobile_message_thread_state to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));
create policy mobile_message_send_scope on public.mobile_message_send_requests to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()) and actor_id = (
    select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-crm-user-id', '')::uuid
  ))
  with check (workspace_id = (select crm_tenancy.workspace_id()) and actor_id = (
    select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-crm-user-id', '')::uuid
  ));

commit;
