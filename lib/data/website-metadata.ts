import "server-only";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { findPortalDomain } from "@/lib/data/portal-domain-routing";
import { getPublicWebsite } from "@/lib/data/public-website";
import { readWebsiteCatalogProduct } from "@/lib/data/website-catalog";
import { portalRequestHost } from "@/lib/portal-domains";
import { portalWebsiteDesign, portalWebsiteHref, visibleWebsiteRoute, websiteCatalogLanding, type PublicWebsiteDesign } from "@/lib/portal-website-design";
import { portalWebsiteText } from "@/lib/portal-website-presentation";
import { isWebsiteAccountRoute, isWebsiteRoute, websiteProductRouteSegment } from "@/lib/portal-website-routes";
import type { WebsiteCatalogProduct } from "@/lib/website-catalog";
import { websitePageContentText } from "@/lib/website-page-content";

function websiteMetadata(design: PublicWebsiteDesign | null, page: string, product?: WebsiteCatalogProduct | null, origin?: string): Metadata {
  const website = design && portalWebsiteDesign(design);
  const icons = design?.faviconUrl ? { icon: design.faviconUrl } : undefined;
  if (page === "chat") {
    const label = portalWebsiteText(website?.appearance?.language ?? "en", "Chat support");
    const brand = website && visibleWebsiteRoute(website, page) ? website.header?.brandName || design?.brandName : undefined;
    return { title: { absolute: brand ? `${label} · ${brand}` : label }, description: null, referrer: "no-referrer", robots: { index: false, follow: false }, icons: brand ? icons : undefined };
  }
  if (isWebsiteAccountRoute(page)) {
    const label = page === "account/sign-in" ? "Sign in" : page === "account/sign-up" ? "Sign up" : website?.header?.accountLabel || "Customer account";
    const brand = website?.header?.brandName || design?.brandName;
    return { title: { absolute: brand ? `${label} · ${brand}` : label }, description: null, referrer: "no-referrer", robots: { index: false, follow: false }, icons };
  }
  if (!design || !website || (!product && !visibleWebsiteRoute(website, page))) {
    return { title: { absolute: "Website" }, description: null, referrer: "no-referrer", robots: { index: false, follow: false } };
  }

  const brand = website.header?.brandName || design.brandName;
  const currentPage = website.pages.find(item => page === (item.id === "home" ? "home" : `pages/${item.id}`));
  const post = website.blogPosts?.find(item => page === `blog/${item.slug}`);
  let label = product?.name ?? post?.title ?? (page === "home" ? undefined : currentPage?.title);
  if (page === "blog") label = "Blog";
  if (page === "products") {
    const landing = websiteCatalogLanding(website);
    label = landing && ["category", "products"].includes(landing.id) ? landing.title : "Products";
  }
  return {
    title: { absolute: currentPage?.seoTitle || (label ? `${label} · ${brand}` : brand) },
    description: currentPage?.seoDescription || post?.excerpt || (currentPage?.bodyHtml && websitePageContentText(currentPage.bodyHtml).slice(0, 160)) || (website.announcement ?? design.announcement).trim() || null,
    alternates: origin ? { canonical: new URL(portalWebsiteHref(page), origin).href } : undefined,
    referrer: "no-referrer",
    icons,
  };
}

async function publishedWebsiteMetadata(workspaceId: string, page: string, origin?: string) {
  const design = await getPublicWebsite(workspaceId);
  const segment = websiteProductRouteSegment(page);
  const product = design && segment ? await readWebsiteCatalogProduct(workspaceId, segment) : undefined;
  return websiteMetadata(design, page === "pages/home" ? "home" : page, product, origin);
}

export async function publicWebsiteMetadata(workspaceId: string, page: string): Promise<Metadata> {
  const metadata = isWebsiteRoute(page) ? await publishedWebsiteMetadata(workspaceId, page) : websiteMetadata(null, page);
  return { ...metadata, robots: { index: false, follow: false } };
}

export async function portalDomainMetadata(page = "home"): Promise<Metadata> {
  if (!isWebsiteRoute(page)) return websiteMetadata(null, page);
  const hostname = portalRequestHost((await headers()).get("host") || "");
  const domain = await findPortalDomain(hostname);
  return domain?.status === "connected" ? publishedWebsiteMetadata(domain.workspace_id, page, `https://${hostname}`) : websiteMetadata(null, page);
}
