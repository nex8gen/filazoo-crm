import { connection } from "next/server";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { readPublicWebsitePublication } from "@/lib/data/public-website";
import { readWebsiteCatalogProduct } from "@/lib/data/website-catalog";
import { readWebsiteCustomerAccount } from "@/lib/data/website-customer-account";
import { readWebsitePageCommerce, websiteCatalogReturnHref, type WebsiteSearchParams } from "@/lib/data/website-page-commerce";
import { portalRequestHost } from "@/lib/portal-domains";
import { portalWebsiteDesign, visibleWebsiteRoute } from "@/lib/portal-website-design";
import { isWebsiteAccountRoute, websiteProductRouteSegment, websiteRouteFromSegments } from "@/lib/portal-website-routes";
import { mintWebsitePerformanceToken } from "@/lib/website-performance-token";
import { PortalWebsite } from "@/components/portal-website";
import { WebsitePerformanceReporter } from "@/components/website-performance-reporter";
import { WebsiteAccountPage } from "@/components/website-account-page";

export async function PublicWebsitePage({ params, searchParams }: { params: Promise<{ workspaceId: string; page?: string[] }>; searchParams?: Promise<WebsiteSearchParams> }) {
  await connection();
  const { workspaceId, page: segments } = await params;
  const page = websiteRouteFromSegments(segments);
  if (!page) notFound();
  const publication = await readPublicWebsitePublication(workspaceId);
  if (publication.status !== "published") notFound();
  const { design } = publication;
  const basePath = `/website/${workspaceId}`;
  if (isWebsiteAccountRoute(page)) return <WebsiteAccountPage design={design} workspaceId={workspaceId} basePath={basePath} page={page} />;
  const website = portalWebsiteDesign(design);
  const productSegment = websiteProductRouteSegment(page);
  const product = productSegment ? await readWebsiteCatalogProduct(workspaceId, productSegment) : undefined;
  if (productSegment ? !product : !visibleWebsiteRoute(website, page)) notFound();
  const account = website.header?.enabled !== false ? readWebsiteCustomerAccount(workspaceId).catch(() => null) : null;
  const commerce = product && productSegment ? { product, productTemplateId: publication.productTemplateAssignments?.[productSegment], catalogReturn: websiteCatalogReturnHref(website, basePath, await searchParams) }
    : await readWebsitePageCommerce(workspaceId, website, page, searchParams);
  const hostname = portalRequestHost((await headers()).get("host") || "");
  const token = hostname ? mintWebsitePerformanceToken(workspaceId, hostname) : null;
  return <>
    <PortalWebsite design={design} page={page} basePath={basePath} workspaceKey={workspaceId} accountSignedIn={Boolean(await account)} {...commerce} />
    {token && <WebsitePerformanceReporter workspaceId={workspaceId} token={token} />}
  </>;
}
