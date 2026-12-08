import { portalWebsiteTemplates, type PortalDesign, type PortalWebsite } from "./portal-design.ts";
import { portalPages } from "./portal-theme-model.ts";
import { portalWebsiteDesign, websiteCatalogLanding, websiteChatEnabled } from "./portal-website-design.ts";
import { isWebsiteAccountRoute, websiteAccountPageId, websiteProductRouteSegment } from "./portal-website-routes.ts";
import type { WebsiteCatalogPage } from "./website-catalog.ts";

type PortalEditorPage = { id: string; label: string; enabled: boolean };
export type PortalEditorPageSection = PortalEditorPage | { id: "pages" | "account" | "blog" | "products"; label: string; pages: PortalEditorPage[] };

export const portalAccountEntryPage = { id: "auth", label: "Sign in / Sign up", enabled: true };
export const portalEditorProductTemplatePage = "website/pages/product";
export const portalEditorProductTemplateLabel = "Product template";
export const portalEditorCatalogPage = "website/products";
export const portalEditorCatalogPageLabel = "Product catalog";
export const portalEditorChatPage = { id: "website/chat", label: "Chat support" } as const;

export function portalEditorWebsitePage(route: string, website: PortalWebsite) {
  if (isWebsiteAccountRoute(route)) return websiteAccountPageId(route) ?? portalAccountEntryPage.id;
  if (route === "products" && !websiteCatalogLanding(website)) return "website/pages/category";
  return `website/${route}`;
}

export function portalEditorPreviewPage(page: string, catalog?: WebsiteCatalogPage) {
  const route = page.slice("website/".length);
  if (page !== portalEditorProductTemplatePage) return route;
  const product = catalog?.products.find(item => item.segment);
  return product ? `products/${product.segment}` : route;
}

export function portalEditorProduct(catalog: WebsiteCatalogPage | undefined, editorPage: string) {
  if (!editorPage.startsWith("website/")) return undefined;
  const segment = websiteProductRouteSegment(editorPage.slice("website/".length));
  return segment ? catalog?.products.find(product => product.segment === segment) : undefined;
}

export function portalEditorPageSections(design: PortalDesign, website: PortalWebsite, includeHidden = false, catalog?: WebsiteCatalogPage): PortalEditorPageSection[] {
  const home = website.pages.find(page => page.id === "home");
  const custom = website.pages.filter(page => page.id !== "home" && !portalWebsiteTemplates.some(template => template.id === page.id));
  const posts = website.blogPosts?.filter(post => includeHidden || post.enabled) ?? [];
  const products = catalog?.products.flatMap(product => product.segment ? [{ id: `website/products/${product.segment}`, label: product.name, enabled: true }] : []) ?? [];
  const storefront = portalWebsiteDesign(design);
  const chatEnabled = websiteChatEnabled(storefront);
  return [
    { id: "website/home", label: home?.title ?? "Home page", enabled: true },
    ...portalWebsiteTemplates.flatMap(template => {
      const page = website.pages.find(item => item.id === template.id);
      const label = template.id === "product" ? portalEditorProductTemplateLabel : template.label;
      return page && (includeHidden || page.enabled) ? [{ id: `website/pages/${page.id}`, label, enabled: page.enabled }] : [];
    }),
    ...(websiteCatalogLanding(storefront) ? [{ id: portalEditorCatalogPage, label: portalEditorCatalogPageLabel, enabled: true },
      ...(includeHidden || chatEnabled ? [{ ...portalEditorChatPage, enabled: chatEnabled }] : [])] : []),
    { id: "pages", label: "Pages", pages: custom.filter(page => includeHidden || page.enabled).map(page => ({ id: `website/pages/${page.id}`, label: page.title, enabled: page.enabled })) },
    ...(products.length ? [{ id: "products" as const, label: "Products", pages: products }] : []),
    ...(posts.length ? [{ id: "blog" as const, label: "Blog", pages: [
      { id: "website/blog", label: "Blog", enabled: posts.some(post => post.enabled) },
      ...posts.map(post => ({ id: `website/blog/${post.slug}`, label: post.title, enabled: post.enabled })),
    ] }] : []),
    { id: "account", label: "Account", pages: portalPages(design, includeHidden) },
    portalAccountEntryPage,
  ];
}
