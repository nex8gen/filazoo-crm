begin;
set local lock_timeout = '5s';

-- Storefront credentials are independent of staff identities and invoice accounts.
create table public.website_customer_accounts (
  workspace_id uuid not null default crm_tenancy.workspace_id() references public.workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 320),
  password_hash text not null check (password_hash ~ '^scrypt-v1:[0-9a-f]{32}:[0-9a-f]{128}$'),
  created_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, email)
);

create table public.website_customer_sessions (
  workspace_id uuid not null default crm_tenancy.workspace_id(),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  account_id uuid not null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  primary key (workspace_id, token_hash),
  foreign key (workspace_id, account_id) references public.website_customer_accounts(workspace_id, id) on delete cascade
);
create index website_customer_sessions_account_idx on public.website_customer_sessions(workspace_id, account_id);
create index website_customer_sessions_expiry_idx on public.website_customer_sessions(workspace_id, expires_at);

alter table public.website_customer_accounts enable row level security;
alter table public.website_customer_sessions enable row level security;
revoke all on public.website_customer_accounts, public.website_customer_sessions from public, anon, authenticated, crm_workspace_server;
grant select, insert on public.website_customer_accounts to crm_workspace_server;
grant select, insert, delete on public.website_customer_sessions to crm_workspace_server;
create policy website_customer_accounts_scope on public.website_customer_accounts to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));
create policy website_customer_sessions_scope on public.website_customer_sessions to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));

-- Create the account and its first session atomically, even on concurrent sign-ups.
create function public.register_website_customer(p_email text, p_password_hash text, p_token_hash text)
returns boolean language sql security invoker set search_path = '' as $$
  with account as (
    insert into public.website_customer_accounts (email, password_hash)
    values (p_email, p_password_hash)
    on conflict (workspace_id, email) do nothing
    returning workspace_id, id
  ), session as (
    insert into public.website_customer_sessions (workspace_id, account_id, token_hash)
    select workspace_id, id, p_token_hash from account
    returning 1
  )
  select exists (select 1 from session);
$$;
revoke all on function public.register_website_customer(text, text, text) from public, anon, authenticated;
grant execute on function public.register_website_customer(text, text, text) to crm_workspace_server;

notify pgrst, 'reload schema';
commit;
