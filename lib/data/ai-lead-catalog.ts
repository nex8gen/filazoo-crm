import "server-only";
import type { LeadCatalogCompanyDetails, LeadCatalogPage } from "../ai-lead-catalog.ts";
import { publicResearchUrl } from "../ai/public-research-url.ts";
import type { WorkspaceViewer } from "../auth.ts";
import type { createSupabaseAdmin } from "../supabase/admin.ts";
import { LeadCatalogUnavailableError, readLeadCatalog } from "./lead-catalog-db.ts";

function readLeadCatalogFacets(
  viewer: WorkspaceViewer,
  field: "countries" | "categories",
  country: string | null,
): Promise<string[]> {
  return readLeadCatalog(viewer, async (db) => {
    const args = { p_workspace_id: viewer.workspaceId };
    const { data, error } = field === "categories" && country === null
      ? await db.rpc("read_lead_catalog_categories", args, { get: true })
      : await db.rpc("read_lead_catalog_facets", { ...args, p_country: country ?? undefined }, { get: true });
    if (error || !Array.isArray(data) || !data.every((value) => typeof value === "string")) {
      throw new LeadCatalogUnavailableError();
    }
    return data as string[];
  });
}

export function readLeadCatalogOptions(viewer: WorkspaceViewer) {
  return readLeadCatalogFacets(viewer, "countries", null);
}

export function readLeadCatalogCategories(viewer: WorkspaceViewer, country: string | null) {
  return readLeadCatalogFacets(viewer, "categories", country);
}

async function readDirectoryContacts(
  db: ReturnType<typeof createSupabaseAdmin>,
  companyKey: string,
  requestedPage: number,
  signal: AbortSignal,
): Promise<LeadCatalogCompanyDetails["contacts"]> {
  const pageSize = 25;
  const queryPage = (page: number) => {
    const start = (page - 1) * pageSize;
    return db.from("lead_catalog_contacts")
      .select("id,name,role,emails,phones,faxes", { count: "exact" })
      .eq("company_key", companyKey).order("name").order("id")
      .range(start, start + pageSize - 1).abortSignal(signal);
  };

  let page = requestedPage;
  let result = await queryPage(page);
  if (result.error?.code === "PGRST103" && page > 1) {
    const { count, error } = await db.from("lead_catalog_contacts")
      .select("id", { count: "exact", head: true }).eq("company_key", companyKey).abortSignal(signal);
    if (error || count === null) throw new LeadCatalogUnavailableError();
    page = Math.max(1, Math.ceil(count / pageSize));
    result = await queryPage(page);
  }
  if (result.error || result.count === null) throw new LeadCatalogUnavailableError();
  return { items: result.data ?? [], page, pageSize, total: result.count };
}

export function readLeadCatalogCompanyDetails(
  viewer: WorkspaceViewer,
  id: string,
  contactPage: number,
  signal: AbortSignal,
): Promise<LeadCatalogCompanyDetails | null> {
  return readLeadCatalog(viewer, async (db) => {
    const { data: company, error } = await db.from("lead_catalog_companies")
      .select("company_key,country,city,category,website")
      .eq("id", id).abortSignal(signal).maybeSingle();
    if (error) throw new LeadCatalogUnavailableError();
    if (!company) return null;

    const [{ data: memberships, error: membershipsError }, { data: profile, error: profileError }, contacts] = await Promise.all([
      db.from("lead_catalog_companies").select("category,city,website")
        .eq("country", company.country).eq("company_key", company.company_key)
        .not("category", "is", null).order("category").order("id").abortSignal(signal),
      db.from("lead_catalog_company_profiles").select("addresses,postal_codes,products")
        .eq("company_key", company.company_key).abortSignal(signal).maybeSingle(),
      readDirectoryContacts(db, company.company_key, contactPage, signal),
    ]);
    if (membershipsError || profileError) throw new LeadCatalogUnavailableError();

    const categories = new Set<string>();
    if (company.category) categories.add(company.category);
    let website = publicResearchUrl(company.website ?? undefined) ?? null;
    let city: string | null = company.city ?? null;
    for (const membership of memberships ?? []) {
      if (membership.category) categories.add(membership.category);
      website ??= publicResearchUrl(membership.website ?? undefined) ?? null;
      city ??= membership.city ?? null;
    }

    return {
      categories: [...categories],
      website,
      city,
      profile: profile ? { addresses: profile.addresses, postalCodes: profile.postal_codes, products: profile.products } : null,
      contacts,
    };
  });
}

export function searchLeadCatalog(viewer: WorkspaceViewer, input: { country: string | null; categories: readonly string[]; page: number }): Promise<LeadCatalogPage> {
  return readLeadCatalog(viewer, async (db) => {
    const { data, error } = await db.rpc("search_lead_catalog_companies", {
      p_workspace_id: viewer.workspaceId,
      p_country: input.country,
      p_categories: input.categories,
      p_page: input.page,
    });
    if (error || !data || !Array.isArray(data.companies)) throw new LeadCatalogUnavailableError();
    const result = data as LeadCatalogPage;
    return {
      page: result.page,
      pageSize: result.pageSize,
      total: result.total,
      companies: result.companies.map(({ id, name, country, city, category, website }) => ({
        id, name, country, city, category, website: publicResearchUrl(website ?? undefined) ?? null,
      })),
    };
  });
}

