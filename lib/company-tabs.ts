export const companyTabs = ["profile", "conversations", "purchase-orders", "analyse", "history"] as const;
export type CompanyTab = typeof companyTabs[number];

export function isCompanyProfilePath(pathname: string | null) {
  return /^\/companies\/[^/]+\/?$/.test(pathname ?? "");
}

export function companyTab(value: unknown): CompanyTab {
  if (value === "email") return "conversations";
  if (value === "invoices" || value === "customer-portal") return "purchase-orders";
  return typeof value === "string" && companyTabs.some(tab => tab === value) ? value as CompanyTab : "profile";
}

export function companyTabHref(companyId: string, search: string, tab: CompanyTab) {
  const params = new URLSearchParams(search);
  const portalView = params.get("view") === "portal" || params.get("tab") === "customer-portal";
  if (tab === "profile") params.delete("tab"); else params.set("tab", tab);
  if (tab !== "conversations") params.delete("compose");
  if (portalView) {
    if (tab === "purchase-orders") params.set("view", "portal");
    else {
      params.delete("view");
      params.delete("invoiceId");
    }
  }
  const query = params.toString();
  return `/companies/${encodeURIComponent(companyId)}${query ? `?${query}` : ""}`;
}
