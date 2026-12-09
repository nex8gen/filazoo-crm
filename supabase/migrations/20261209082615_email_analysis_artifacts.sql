begin;

-- Server-derived artifacts can be reused for another authorized view of the same evidence.
create table public.email_analysis_artifacts (
  workspace_id uuid not null default crm_tenancy.workspace_id(),
  company_id uuid not null,
  kind text not null check (kind in ('summary', 'research', 'company_findings')),
  scope_hash text not null check (scope_hash ~ '^[a-f0-9]{64}$'),
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  output text check (length(output) <= 300000),
  generated_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  primary key (workspace_id, company_id, kind, input_hash),
  foreign key (workspace_id, company_id) references public.companies(workspace_id, id) on delete cascade,
  check ((output is null) = (generated_at is null)),
  check ((lease_token is null) = (lease_until is null))
);
create index email_analysis_artifacts_completed_scope_idx
  on public.email_analysis_artifacts (workspace_id, company_id, kind, scope_hash)
  where generated_at is not null;

alter table public.email_analysis_artifacts enable row level security;
revoke all on public.email_analysis_artifacts from public, anon, authenticated;
grant select, insert, update on public.email_analysis_artifacts to crm_workspace_server, service_role;
-- WITH CHECK defaults to this predicate too. Mailbox and evidence access are checked by the route.
create policy email_analysis_artifacts_current_access on public.email_analysis_artifacts to crm_workspace_server
  using (workspace_id = (select crm_tenancy.workspace_id()) and exists (
    select 1 from public.workspace_members m
    where m.workspace_id = email_analysis_artifacts.workspace_id
      and m.user_id = (select nullif(nullif(current_setting('request.headers', true), '')::jsonb->>'x-crm-user-id', '')::uuid)
      and m.activated_at is not null
      and (m.role = 'admin' or exists (
        select 1 from public.pipeline p
        where p.workspace_id = email_analysis_artifacts.workspace_id
          and p.company_id = email_analysis_artifacts.company_id
          and p.owner_id = m.user_id
      ))
  ));
notify pgrst, 'reload schema';

commit;
