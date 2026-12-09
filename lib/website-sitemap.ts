import { portalWebsiteDesign, portalWebsiteHref, visibleWebsiteRoute, websitePageIsVisible, type PublicWebsiteDesign } from "./portal-website-design.ts";

export function websiteSitemapXml(origin: string, design: PublicWebsiteDesign): string {
  const website = portalWebsiteDesign(design);
  const routes = website.pages.filter(page => websitePageIsVisible(page))
    .map(page => page.id === "home" ? "home" : `pages/${page.id}`);
  if (visibleWebsiteRoute(website, "blog")) {
    routes.push("blog", ...(website.blogPosts ?? []).filter(post => post.enabled).map(post => `blog/${post.slug}`));
  }

  const entries = routes.map(route => {
    const url = new URL(portalWebsiteHref(route), origin).href.replaceAll("&", "&amp;").replaceAll("'", "&apos;");
    return `  <url><loc>${url}</loc></url>`;
  });

  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...entries, "</urlset>", ""].join("\n");
}
