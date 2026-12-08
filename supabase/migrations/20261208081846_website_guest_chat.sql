begin;
set local lock_timeout = '5s';

create table public.website_chat_threads (
  workspace_id uuid not null default crm_tenancy.workspace_id() references public.workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  primary key (workspace_id, id),
  unique (workspace_id, token_hash)
);

create table public.website_chat_messages (
  workspace_id uuid not null default crm_tenancy.workspace_id(),
  thread_id uuid not null,
  id uuid not null,
  sender text not null check (sender in ('customer', 'staff')),
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  staff_id uuid references auth.users(id) on delete set null,
  primary key (workspace_id, thread_id, id),
  foreign key (workspace_id, thread_id) references public.website_chat_threads(workspace_id, id) on delete cascade,
  check (sender = 'staff' or staff_id is null)
);
create index website_chat_messages_workspace_time_idx on public.website_chat_messages(workspace_id, created_at desc, id desc);
create index website_chat_messages_thread_time_idx on public.website_chat_messages(workspace_id, thread_id, created_at desc, id desc);
create index website_chat_messages_staff_idx on public.website_chat_messages(staff_id);

alter table public.website_chat_threads enable row level security;
alter table public.website_chat_messages enable row level security;
revoke all on public.website_chat_threads, public.website_chat_messages from public, anon, authenticated, crm_workspace_server;
grant select, insert on public.website_chat_threads, public.website_chat_messages to crm_workspace_server;
create policy website_chat_threads_scope on public.website_chat_threads to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));
create policy website_chat_messages_scope on public.website_chat_messages to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));

-- Start a conversation only on its first message. Retried sends reuse the
-- same conversation and idempotency key, including concurrent first sends.
create function public.send_website_guest_message(p_token_hash text, p_id uuid, p_body text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  tenant uuid := crm_tenancy.workspace_id();
  chat_id uuid;
begin
  insert into public.website_chat_threads (workspace_id, token_hash)
  values (tenant, p_token_hash)
  on conflict (workspace_id, token_hash) do nothing
  returning id into chat_id;

  if chat_id is null then
    select id into chat_id
    from public.website_chat_threads
    where workspace_id = tenant and token_hash = p_token_hash and expires_at > now();
  end if;

  if chat_id is not null then
    insert into public.website_chat_messages (workspace_id, thread_id, id, sender, body)
    values (tenant, chat_id, p_id, 'customer', p_body)
    on conflict (workspace_id, thread_id, id) do nothing;
  end if;
  return chat_id;
end;
$$;
revoke all on function public.send_website_guest_message(text, uuid, text) from public, anon, authenticated;
grant execute on function public.send_website_guest_message(text, uuid, text) to crm_workspace_server;

notify pgrst, 'reload schema';
commit;
