import { connection } from "next/server";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { getPublicWebsite } from "@/lib/data/public-website";
import { readWebsiteCatalogProduct } from "@/lib/data/website-catalog";
import { readWebsitePageCommerce, websiteCatalogReturnHref, type WebsiteSearchParams } from "@/lib/data/website-page-commerce";
import { portalRequestHost } from "@/lib/portal-domains";
import { portalWebsiteDesign, visibleWebsiteRoute } from "@/lib/portal-website-design";
import { websiteProductRouteSegment, websiteRouteFromSegments } from "@/lib/portal-website-routes";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import { mintWebsitePerformanceToken } from "@/lib/website-performance-token";
import { PortalWebsite } from "@/components/portal-website";
import { WebsitePerformanceReporter } from "@/components/website-performance-reporter";

export async function PublicWebsitePage({ params, searchParams }: { params: Promise<{ workspaceId: string; page?: string[] }>; searchParams?: Promise<WebsiteSearchParams> }) {
  await connection();
  const { workspaceId, page: segments } = await params;
  const page = websiteRouteFromSegments(segments);
  if (!page) notFound();
  const design = await getPublicWebsite(workspaceId);
  if (!design) notFound();
  const basePath = `/website/${workspaceId}`;
  if (page === "account") {
    const presentation = portalWebsitePresentation(design);
    const t = (text: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(presentation.lang, text);
    return <main className="portal-website-theme portal-website-account grid min-h-svh place-items-center p-6" {...presentation} data-no-translate>
      <section className="w-full max-w-md rounded-2xl border bg-background p-8 text-center shadow-sm">
        <LockKeyhole className="mx-auto size-7 text-muted-foreground" />
        <p className="mt-5 text-sm text-muted-foreground">{design.brandName}</p>
        <h1 className="mt-2 text-xl font-semibold">{t("Your customer account")}</h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("Open the secure link shared by your team or scan the QR code on your invoice.")}</p>
        <a href={basePath} className="mt-6 inline-block text-sm underline">{t("Back to website")}</a>
      </section>
    </main>;
  }
  const website = portalWebsiteDesign(design);
  const productSegment = websiteProductRouteSegment(page);
  const product = productSegment ? await readWebsiteCatalogProduct(workspaceId, productSegment) : undefined;
  if (productSegment ? !product : !visibleWebsiteRoute(website, page)) notFound();
  const commerce = product ? { product, catalogReturn: websiteCatalogReturnHref(website, basePath, await searchParams) }
    : await readWebsitePageCommerce(workspaceId, website, page, searchParams);
  const hostname = portalRequestHost((await headers()).get("host") || "");
  const token = hostname ? mintWebsitePerformanceToken(workspaceId, hostname) : null;
  return <>
    <PortalWebsite design={design} page={page} basePath={basePath} workspaceKey={workspaceId} {...commerce} />
    {token && <WebsitePerformanceReporter workspaceId={workspaceId} token={token} />}
  </>;
}
