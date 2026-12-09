import "server-only";

import type { PortalWebsite } from "@/lib/portal-design";
import { safeWebsiteLink } from "@/lib/portal-website-blocks";
import { visibleWebsiteRoute, websiteCatalogLanding, websiteCatalogPageNumber, websitePageHasCatalog, websiteQuoteTarget } from "@/lib/portal-website-design";
import { websiteCatalogSearch, websiteProductSegmentPattern, websiteSectionUsesCatalog } from "@/lib/website-catalog";
import { resolveWebsitePageLayout } from "@/lib/website-page-templates";
import { readWebsiteCatalog, readWebsiteCatalogProduct } from "@/lib/data/website-catalog";

export type WebsiteSearchParams = {
  productsPage?: string | string[];
  q?: string | string[];
  sku?: string | string[];
  quote?: string | string[];
  from?: string | string[];
  section?: string | string[];
};

export async function readWebsitePageCommerce(workspaceId: string, website: PortalWebsite, route: string, searchParams?: Promise<WebsiteSearchParams>) {
  const hasCatalog = websitePageHasCatalog(website, route);
  const isQuoteTarget = websiteQuoteTarget(website)?.route === route;
  if (!hasCatalog && !isQuoteTarget) return {};

  const query = await searchParams;
  const quote = query?.quote;
  const quoteProduct = isQuoteTarget && typeof quote === "string" && websiteProductSegmentPattern.test(quote)
    ? readWebsiteCatalogProduct(workspaceId, quote).catch(() => null)
    : undefined;
  if (!hasCatalog) {
    const product = await quoteProduct;
    return product ? { quoteProduct: product } : {};
  }

  const page = websiteCatalogPageNumber(query?.productsPage);
  const catalogSearch = route === "products" ? websiteCatalogSearch(query?.q) : undefined;
  const catalogSkuOnly = route === "products" && query?.sku === "1";
  const [catalog, product] = await Promise.all([
    readWebsiteCatalog(workspaceId, { page, query: catalogSearch, ...(catalogSkuOnly ? { skuOnly: true } : {}) }).catch(() => null),
    quoteProduct,
  ]);
  return {
    catalog: catalog ?? { products: [], page, hasNextPage: false },
    ...(!catalog ? { catalogUnavailable: true } : {}),
    ...(catalogSearch ? { catalogSearch } : {}),
    ...(catalogSkuOnly ? { catalogSkuOnly: true } : {}),
    ...(product ? { quoteProduct: product } : {}),
  };
}

export function websiteCatalogReturnHref(website: PortalWebsite, basePath: string, query?: WebsiteSearchParams) {
  if (!query) return undefined;
  const origin = query.from;
  if (typeof origin !== "string" || !visibleWebsiteRoute(website, origin) || !websitePageHasCatalog(website, origin)) return undefined;
  const href = safeWebsiteLink(origin, basePath);
  if (!href) return undefined;

  const source = origin === "products" ? websiteCatalogLanding(website)
    : website.pages.find(page => (page.id === "home" ? "home" : `pages/${page.id}`) === origin);
  const section = source && resolveWebsitePageLayout(website, source).sections.find(section => section.id === query.section && websiteSectionUsesCatalog(section));
  const page = websiteCatalogPageNumber(query.productsPage);
  const search = origin === "products" ? websiteCatalogSearch(query.q) : undefined;
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  if (origin === "products" && query.sku === "1") params.set("sku", "1");
  if (page > 1) params.set("productsPage", String(page));
  return `${href}${params.size ? `?${params}` : ""}${section ? `#section-${section.id}` : ""}`;
}
