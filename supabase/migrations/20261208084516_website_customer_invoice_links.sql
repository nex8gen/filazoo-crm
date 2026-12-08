begin;
set local lock_timeout = '5s';

-- Linking requires both the storefront and the exact invoice's member session.
create table public.website_customer_invoice_links (
  workspace_id uuid not null default crm_tenancy.workspace_id(),
  website_account_id uuid not null,
  invoice_id uuid not null,
  credential_version integer not null check (credential_version >= 0),
  primary key (workspace_id, website_account_id, invoice_id),
  foreign key (workspace_id, website_account_id) references public.website_customer_accounts(workspace_id, id) on delete cascade,
  foreign key (workspace_id, invoice_id) references public.invoices(workspace_id, id) on delete cascade
);
create index website_customer_invoice_links_invoice_idx on public.website_customer_invoice_links(workspace_id, invoice_id);

alter table public.website_customer_invoice_links enable row level security;
revoke all on public.website_customer_invoice_links from public, anon, authenticated, crm_workspace_server;
grant select, insert, update on public.website_customer_invoice_links to crm_workspace_server;
create policy website_customer_invoice_links_scope on public.website_customer_invoice_links to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()))
  with check (workspace_id = (select crm_tenancy.workspace_id()));

-- Keep an invoice session opened from the website bound to that exact website session.
alter table public.customer_portal_sessions
  add column website_session_hash text,
  add constraint customer_portal_sessions_website_member check (website_session_hash is null or kind = 'member'),
  add constraint customer_portal_sessions_website_session_fk
    foreign key (workspace_id, website_session_hash) references public.website_customer_sessions(workspace_id, token_hash) on delete cascade;
create index customer_portal_sessions_website_session_idx on public.customer_portal_sessions(workspace_id, website_session_hash)
  where website_session_hash is not null;

notify pgrst, 'reload schema';
commit;
