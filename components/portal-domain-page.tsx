import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { findPortalDomain } from "@/lib/data/portal-domain-routing";
import { readPublicWebsitePublication } from "@/lib/data/public-website";
import { readWebsiteCatalogProduct } from "@/lib/data/website-catalog";
import { readWebsiteCustomerAccount } from "@/lib/data/website-customer-account";
import { readWebsitePageCommerce, websiteCatalogReturnHref, type WebsiteSearchParams } from "@/lib/data/website-page-commerce";
import { portalRequestHost } from "@/lib/portal-domains";
import { defaultPortalDesign } from "@/lib/portal-design";
import { portalWebsiteDesign, publicWebsiteDesign, visibleWebsiteRoute } from "@/lib/portal-website-design";
import { isWebsiteAccountRoute, websiteProductRouteSegment } from "@/lib/portal-website-routes";
import { mintWebsitePerformanceToken } from "@/lib/website-performance-token";
import { PortalWebsite } from "@/components/portal-website";
import { WebsitePerformanceReporter } from "@/components/website-performance-reporter";
import { WebsiteAccountPage } from "@/components/website-account-page";

export async function PortalDomainPage({ page = "home", searchParams }: { page?: string; searchParams?: Promise<WebsiteSearchParams> }) {
  const hostname = portalRequestHost((await headers()).get("host") || "");
  const domain = await findPortalDomain(hostname);
  if (!domain || domain.status !== "connected") notFound();
  const publication = await readPublicWebsitePublication(domain.workspace_id);
  if (isWebsiteAccountRoute(page)) {
    if (publication.status !== "published") notFound();
    return <WebsiteAccountPage design={publication.design} workspaceId={domain.workspace_id} page={page} />;
  }
  if (publication.status === "unavailable" || (publication.status === "unpublished" && !await workspaceHasFeature(domain.workspace_id, "website"))) notFound();
  if ((page === "products" || page === "chat") && publication.status !== "published") notFound();
  const design = publication.status === "published" ? publication.design : publicWebsiteDesign(defaultPortalDesign());
  const website = portalWebsiteDesign(design);
  const productSegment = websiteProductRouteSegment(page);
  const product = productSegment && publication.status === "published" ? await readWebsiteCatalogProduct(domain.workspace_id, productSegment) : undefined;
  if (productSegment ? !product : !visibleWebsiteRoute(website, page)) notFound();
  const account = publication.status === "published" && website.header?.enabled !== false
    ? readWebsiteCustomerAccount(domain.workspace_id).catch(() => null) : null;
  const commerce = product && productSegment && publication.status === "published"
    ? { product, productTemplateId: publication.productTemplateAssignments?.[productSegment], catalogReturn: websiteCatalogReturnHref(website, "", await searchParams) }
    : publication.status === "published" ? await readWebsitePageCommerce(domain.workspace_id, website, page, searchParams) : {};
  const token = publication.status === "published" && hostname ? mintWebsitePerformanceToken(domain.workspace_id, hostname) : null;
  return <>
    <PortalWebsite design={design} page={page} workspaceKey={domain.workspace_id} accountSignedIn={Boolean(await account)} {...commerce} />
    {token && <WebsitePerformanceReporter workspaceId={domain.workspace_id} token={token} />}
  </>;
}
