begin;
set local lock_timeout = '5s';

-- Retain historical research for database administrators. The application no
-- longer reads or writes it, including through the service role.
revoke all privileges on table
  public.ai_lead_searches,
  public.ai_lead_feedback,
  public.ai_lead_buyer_profiles,
  public.ai_lead_company_history
from public, anon, authenticated, crm_workspace_server, service_role;

drop function if exists public.save_ai_lead(uuid, text, uuid);
notify pgrst, 'reload schema';
commit;
