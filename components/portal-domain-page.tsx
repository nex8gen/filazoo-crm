import { headers, cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { findPortalDomain } from "@/lib/data/portal-domain-routing";
import { withWorkspaceContext } from "@/lib/workspace-context";
import { findPublishedPortalDesign } from "@/lib/data/portal-design";
import { readPublicWebsitePublication } from "@/lib/data/public-website";
import { readWebsiteCatalogProduct } from "@/lib/data/website-catalog";
import { readWebsitePageCommerce, websiteCatalogReturnHref, type WebsiteSearchParams } from "@/lib/data/website-page-commerce";
import { createSupabaseControl } from "@/lib/supabase/control";
import { portalCookie } from "@/lib/data/customer-portal";
import { portalHash } from "@/lib/customer-portal-crypto";
import { portalRequestHost } from "@/lib/portal-domains";
import { defaultPortalDesign } from "@/lib/portal-design";
import { portalWebsiteDesign, publicWebsiteDesign, visibleWebsiteRoute } from "@/lib/portal-website-design";
import { websiteProductRouteSegment } from "@/lib/portal-website-routes";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import { mintWebsitePerformanceToken } from "@/lib/website-performance-token";
import { PortalWebsite } from "@/components/portal-website";
import { WebsitePerformanceReporter } from "@/components/website-performance-reporter";

export async function PortalDomainPage({ page = "home", searchParams }: { page?: string; searchParams?: Promise<WebsiteSearchParams> }) {
  const hostname = portalRequestHost((await headers()).get("host") || "");
  const domain = await findPortalDomain(hostname);
  if (!domain || domain.status !== "connected") notFound();
  if (page !== "account") {
    const publication = await readPublicWebsitePublication(domain.workspace_id);
    if (publication.status === "unavailable" || (publication.status === "unpublished" && !await workspaceHasFeature(domain.workspace_id, "website"))) notFound();
    if (page === "products" && publication.status !== "published") notFound();
    const design = publication.status === "published" ? publication.design : publicWebsiteDesign(defaultPortalDesign());
    const website = portalWebsiteDesign(design);
    const productSegment = websiteProductRouteSegment(page);
    const product = productSegment && publication.status === "published" ? await readWebsiteCatalogProduct(domain.workspace_id, productSegment) : undefined;
    if (productSegment ? !product : !visibleWebsiteRoute(website, page)) notFound();
    const commerce = product ? { product, catalogReturn: websiteCatalogReturnHref(website, "", await searchParams) }
      : publication.status === "published" ? await readWebsitePageCommerce(domain.workspace_id, website, page, searchParams) : {};
    const token = publication.status === "published" && hostname ? mintWebsitePerformanceToken(domain.workspace_id, hostname) : null;
    return <>
      <PortalWebsite design={design} page={page} workspaceKey={domain.workspace_id} {...commerce} />
      {token && <WebsitePerformanceReporter workspaceId={domain.workspace_id} token={token} />}
    </>;
  }
  // The public website never reads or serializes a customer's invoice or session.
  const design = await withWorkspaceContext(domain.workspace_id, findPublishedPortalDesign) ?? defaultPortalDesign();
  const token = (await cookies()).get(portalCookie)?.value;
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const { data, error } = await createSupabaseControl().from("customer_portal_sessions").select("invoice_id").eq("workspace_id", domain.workspace_id).eq("token_hash", portalHash(token)).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw new Error("Unable to check your portal session.");
    if (data) redirect(`/customer/invoices/${data.invoice_id}`);
  }
  const presentation = portalWebsitePresentation(design);
  const t = (text: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(presentation.lang, text);
  return <main className="portal-website-theme portal-website-account grid min-h-svh place-items-center p-6" {...presentation} data-no-translate>
    <section className="w-full max-w-md rounded-2xl border bg-background p-8 text-center shadow-sm">
      <span className="mx-auto grid size-12 place-items-center rounded-xl bg-primary/10 text-primary"><LockKeyhole /></span>
      <p className="mt-6 text-sm text-muted-foreground">{design.brandName}</p>
      <h1 className="mt-2 text-2xl font-semibold">{t("Your customer account")}</h1>
      <p className="mt-4 text-sm leading-6 text-muted-foreground">{t("Open the secure link shared by your sales team, or scan the QR code on your invoice, to view your orders, invoices, and messages.")}</p>
      {design.supportEmail && <a className="mt-6 inline-block text-sm font-medium text-primary" href={`mailto:${design.supportEmail}`}>{t("Contact your team")}</a>}
      <Link href="/" className="mt-6 block text-sm text-muted-foreground">{t("Back to website")}</Link>
    </section>
  </main>;
}
