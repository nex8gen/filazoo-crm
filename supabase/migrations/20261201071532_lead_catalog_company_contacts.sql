begin;
set local lock_timeout = '5s';

-- A company can appear in several directory categories. The existing company
-- key groups those memberships so profiles and contacts are imported once.
create table public.lead_catalog_company_profiles (
  company_key text primary key check (company_key = btrim(company_key) and octet_length(company_key) between 1 and 512),
  addresses text[] not null default '{}',
  postal_codes text[] not null default '{}',
  products text[] not null default '{}'
);

create table public.lead_catalog_contacts (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique check (source_key = btrim(source_key) and octet_length(source_key) between 1 and 512),
  company_key text not null check (company_key = btrim(company_key) and octet_length(company_key) between 1 and 512),
  name text check (length(btrim(name)) > 0),
  role text check (length(btrim(role)) > 0),
  emails text[] not null default '{}',
  phones text[] not null default '{}',
  faxes text[] not null default '{}',
  check (name is not null or cardinality(emails) + cardinality(phones) + cardinality(faxes) > 0)
);
create index lead_catalog_contacts_company_idx on public.lead_catalog_contacts (company_key);

alter table public.lead_catalog_company_profiles enable row level security;
alter table public.lead_catalog_contacts enable row level security;
revoke all on public.lead_catalog_company_profiles, public.lead_catalog_contacts
  from public, anon, authenticated, crm_workspace_server, service_role;
grant select on public.lead_catalog_company_profiles, public.lead_catalog_contacts to crm_workspace_server;
grant select, insert, update on public.lead_catalog_company_profiles, public.lead_catalog_contacts to service_role;

-- The tenancy hook only grants the workspace server role after validating the
-- actor's active membership. Background requests without an actor cannot read.
create policy lead_catalog_profile_member_read on public.lead_catalog_company_profiles for select to crm_workspace_server
  using (
    (select nullif(current_setting('crm.workspace_id', true), '')) is not null
    and (select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-crm-user-id', '')) is not null
  );
create policy lead_catalog_contact_member_read on public.lead_catalog_contacts for select to crm_workspace_server
  using (
    (select nullif(current_setting('crm.workspace_id', true), '')) is not null
    and (select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-crm-user-id', '')) is not null
  );

notify pgrst, 'reload schema';
commit;
