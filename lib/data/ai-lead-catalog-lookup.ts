import "server-only";
import type { LeadCatalogCompany, LeadCatalogCompanyLookupPage, LeadCatalogContactPage, LeadCatalogSearchMode, LeadCatalogTotals } from "../ai-lead-catalog.ts";
import { publicResearchUrl } from "../ai/public-research-url.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { getLeadCatalogExactCategories } from "../lead-catalog-categories.ts";
import { LeadCatalogUnavailableError, readLeadCatalog } from "./lead-catalog-db.ts";

type LookupInput = {
  country: string | null;
  query: string;
  mode: LeadCatalogSearchMode;
  precise: boolean;
  page: number;
};

function directoryCompany({ id, name, country, city, category, website }: LeadCatalogCompany): LeadCatalogCompany {
  return { id, name, country, city, category, website: publicResearchUrl(website ?? undefined) ?? null };
}

export function lookupLeadCatalog(viewer: WorkspaceViewer, input: LookupInput, signal: AbortSignal): Promise<LeadCatalogCompanyLookupPage | LeadCatalogContactPage> {
  return readLeadCatalog(viewer, async (db) => {
    const { data, error } = await db.rpc("lookup_lead_catalog", {
      p_workspace_id: viewer.workspaceId,
      p_country: input.country,
      p_query: input.query,
      p_mode: input.mode,
      p_precise: input.precise,
      p_page: input.page,
      p_exact_categories: input.precise && input.mode === "companies" ? getLeadCatalogExactCategories(input.query) : undefined,
    }).abortSignal(signal);
    if (error || !data) throw new LeadCatalogUnavailableError();

    if (input.mode === "contacts") {
      if (!Array.isArray(data.contacts)) throw new LeadCatalogUnavailableError();
      const { contacts, page, pageSize, total } = data as LeadCatalogContactPage;
      return {
        contacts: contacts.map(({ id, name, role, emails, phones, faxes, company }) => ({
          id, name, role, emails, phones, faxes, company: directoryCompany(company),
        })),
        page, pageSize, total,
      };
    }

    if (!Array.isArray(data.companies) || typeof data.exactNameMatch !== "boolean") throw new LeadCatalogUnavailableError();
    const { companies, exactNameMatch, page, pageSize, total } = data as LeadCatalogCompanyLookupPage;
    return { companies: companies.map(directoryCompany), exactNameMatch, page, pageSize, total };
  });
}

export function readLeadCatalogTotals(viewer: WorkspaceViewer): Promise<LeadCatalogTotals> {
  return readLeadCatalog(viewer, async (db) => {
    const { data, error } = await db.rpc("read_lead_catalog_totals", { p_workspace_id: viewer.workspaceId }, { get: true });
    if (error || !data) throw new LeadCatalogUnavailableError();
    const { companies, contacts, countries } = data as LeadCatalogTotals;
    if (![companies, contacts, countries].every(count => Number.isSafeInteger(count) && count >= 0)) {
      throw new LeadCatalogUnavailableError();
    }
    return { companies, contacts, countries };
  });
}
