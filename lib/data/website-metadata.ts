import "server-only";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { findPortalDomain } from "@/lib/data/portal-domain-routing";
import { getPublicWebsite } from "@/lib/data/public-website";
import { readWebsiteCatalogProduct } from "@/lib/data/website-catalog";
import { portalRequestHost } from "@/lib/portal-domains";
import { portalWebsiteDesign, visibleWebsiteRoute, websiteCatalogLanding, type PublicWebsiteDesign } from "@/lib/portal-website-design";
import { isWebsiteRoute, websiteProductRouteSegment } from "@/lib/portal-website-routes";
import type { WebsiteCatalogProduct } from "@/lib/website-catalog";

function websiteMetadata(design: PublicWebsiteDesign | null, page: string, product?: WebsiteCatalogProduct | null): Metadata {
  const website = design && portalWebsiteDesign(design);
  if (!design || !website || (!product && !visibleWebsiteRoute(website, page))) {
    return { title: { absolute: page === "account" ? "Customer account" : "Website" }, description: null, referrer: "no-referrer" };
  }

  const brand = website.header?.brandName || design.brandName;
  const currentPage = website.pages.find(item => page === (item.id === "home" ? "home" : `pages/${item.id}`));
  const post = website.blogPosts?.find(item => page === `blog/${item.slug}`);
  let label = product?.name ?? post?.title ?? (page === "home" ? undefined : currentPage?.title);
  if (page === "account") label = website.header?.accountLabel || "Customer account";
  if (page === "blog") label = "Blog";
  if (page === "products") {
    const landing = websiteCatalogLanding(website);
    label = landing && ["category", "products"].includes(landing.id) ? landing.title : "Products";
  }
  return {
    title: { absolute: label ? `${label} · ${brand}` : brand },
    description: post?.excerpt || (website.announcement ?? design.announcement).trim() || null,
    referrer: "no-referrer",
  };
}

async function publishedWebsiteMetadata(workspaceId: string, page: string) {
  const design = await getPublicWebsite(workspaceId);
  const segment = websiteProductRouteSegment(page);
  const product = design && segment ? await readWebsiteCatalogProduct(workspaceId, segment) : undefined;
  return websiteMetadata(design, page, product);
}

export async function publicWebsiteMetadata(workspaceId: string, page: string): Promise<Metadata> {
  const metadata = isWebsiteRoute(page) ? await publishedWebsiteMetadata(workspaceId, page) : websiteMetadata(null, page);
  return { ...metadata, robots: { index: false, follow: false } };
}

export async function portalDomainMetadata(page = "home"): Promise<Metadata> {
  if (page === "account" || !isWebsiteRoute(page)) return websiteMetadata(null, page);
  const hostname = portalRequestHost((await headers()).get("host") || "");
  const domain = await findPortalDomain(hostname);
  return domain?.status === "connected" ? publishedWebsiteMetadata(domain.workspace_id, page) : websiteMetadata(null, page);
}
