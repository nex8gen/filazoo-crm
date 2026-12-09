import { portalWebsiteTemplates, websiteContentPageTemplates, websiteDefaultProductTemplateName, type PortalDesign, type PortalWebsite, type PortalWebsitePage } from "./portal-design.ts";
import { portalPages } from "./portal-theme-model.ts";
import { portalWebsiteDesign, websiteCatalogLanding, websiteChatEnabled, websitePageIsVisible } from "./portal-website-design.ts";
import { isWebsiteAccountRoute, websiteAccountPageId, websiteProductRouteSegment } from "./portal-website-routes.ts";
import type { WebsiteCatalogPage, WebsiteCatalogProduct } from "./website-catalog.ts";
import { websitePageTemplate, websitePageTemplateBase } from "./website-page-templates.ts";
import { websiteProductTemplateAssignment } from "./website-product-templates.ts";

type PortalEditorPage = { id: string; label: string; enabled: boolean; assignedPages?: number; customName?: boolean; productTemplate?: boolean };
export type PortalEditorPageSection = PortalEditorPage | { id: "pages" | "account" | "blog" | "products"; label: string; pages: PortalEditorPage[] };

export const portalAccountEntryPage = { id: "auth", label: "Sign in / Sign up", enabled: true };
export const portalEditorProductTemplatePage = "website/pages/product";
export const portalEditorProductTemplateLabel = "Product template";
export const portalEditorCatalogPage = "website/products";
export const portalEditorCatalogPageLabel = "Product catalog";
export const portalEditorChatPage = { id: "website/chat", label: "Chat support" } as const;

const pageTemplatePrefix = "website/templates/";
const productTemplatePrefix = "website/product-templates/";

export function portalEditorPageTemplate(templateId: string) {
  return `${pageTemplatePrefix}${templateId}`;
}

export function portalEditorPageTemplateId(page: string) {
  return page.startsWith(pageTemplatePrefix) ? page.slice(pageTemplatePrefix.length) : undefined;
}

export function portalEditorProductTemplate(templateId = "default") {
  return templateId === "default" ? portalEditorProductTemplatePage : `${productTemplatePrefix}${templateId}`;
}

export function portalEditorProductTemplateId(page: string) {
  if (page === portalEditorProductTemplatePage) return "default";
  return page.startsWith(productTemplatePrefix) ? page.slice(productTemplatePrefix.length) : undefined;
}

const sampleProduct: WebsiteCatalogProduct = {
  sku: "SAMPLE",
  name: "Sample product",
  material: "",
  diameter: "",
  weight: "",
  colors: [],
  imageUrl: "",
};

export function portalEditorProductTemplatePreview(website: PortalWebsite, templateId: string | undefined, catalog?: WebsiteCatalogPage) {
  if (!templateId) return undefined;
  const products = catalog?.products.filter(product => product.segment) ?? [];
  return products.find(product => (websiteProductTemplateAssignment(website, product.segment) ?? "default") === templateId)
    ?? products[0] ?? (templateId !== "default" ? sampleProduct : undefined);
}

function isRegularWebsitePage(page: PortalWebsitePage) {
  return page.id !== "home" && !portalWebsiteTemplates.some(template => template.id === page.id);
}

export function portalEditorPageTemplatePreview(website: PortalWebsite, templateId: string | undefined, includeHidden = false): PortalWebsitePage | undefined {
  if (!templateId) return undefined;
  const template = websitePageTemplateBase(website, templateId);
  const title = websitePageTemplate(website, templateId)?.name ?? websiteContentPageTemplates.find(item => item.id === templateId)?.title;
  if (!template || !title) return undefined;
  const assigned = website.pages.find(page => isRegularWebsitePage(page) && (page.templateId ?? "default") === templateId && (includeHidden || websitePageIsVisible(page)));
  return {
    id: assigned?.id ?? "template-preview",
    title: assigned?.title ?? title,
    enabled: true,
    templateId,
    bodyHtml: assigned?.bodyHtml || "<p>Page content appears here.</p>",
    sections: template.sections,
  };
}

export function portalEditorWebsitePage(route: string, website: PortalWebsite) {
  if (isWebsiteAccountRoute(route)) return websiteAccountPageId(route) ?? portalAccountEntryPage.id;
  if (route === "products" && !websiteCatalogLanding(website)) return "website/pages/category";
  return `website/${route}`;
}

export function portalEditorPreviewPage(page: string, product?: WebsiteCatalogProduct) {
  return product?.segment ? `products/${product.segment}` : page.slice("website/".length);
}

export function portalEditorProduct(catalog: WebsiteCatalogPage | undefined, editorPage: string) {
  if (!editorPage.startsWith("website/")) return undefined;
  const segment = websiteProductRouteSegment(editorPage.slice("website/".length));
  return segment ? catalog?.products.find(product => product.segment === segment) : undefined;
}

export function portalEditorPageSections(design: PortalDesign, website: PortalWebsite, includeHidden = false): PortalEditorPageSection[] {
  const home = website.pages.find(page => page.id === "home");
  const custom = website.pages.filter(isRegularWebsitePage);
  const assignmentCounts = new Map<string, number>();
  for (const page of custom) {
    const id = page.templateId ?? "default";
    assignmentCounts.set(id, (assignmentCounts.get(id) ?? 0) + 1);
  }
  const pageTemplates = [
    ...websiteContentPageTemplates.map(template => ({ id: template.id, label: template.title, customName: false })),
    ...(website.pageTemplates ?? []).map(template => ({ id: template.id, label: template.name, customName: true })),
  ].map(template => ({ ...template, id: portalEditorPageTemplate(template.id), enabled: true, assignedPages: assignmentCounts.get(template.id) ?? 0 }));
  const posts = website.blogPosts?.filter(post => includeHidden || post.enabled) ?? [];
  const productTemplates = [
    { id: "default", label: websiteDefaultProductTemplateName },
    ...(website.productTemplates ?? []).map(template => ({ id: template.id, label: template.name, customName: true })),
  ].map(template => ({ ...template, id: portalEditorProductTemplate(template.id), enabled: true, productTemplate: true }));
  const storefront = portalWebsiteDesign(design);
  const chatEnabled = websiteChatEnabled(storefront);
  return [
    { id: "website/home", label: home?.title ?? "Home page", enabled: true },
    ...portalWebsiteTemplates.flatMap(template => {
      const page = website.pages.find(item => item.id === template.id);
      return template.id !== "product" && page && (includeHidden || page.enabled)
        ? [{ id: `website/pages/${page.id}`, label: template.label, enabled: page.enabled }] : [];
    }),
    ...(websiteCatalogLanding(storefront) ? [{ id: portalEditorCatalogPage, label: portalEditorCatalogPageLabel, enabled: true },
      ...(includeHidden || chatEnabled ? [{ ...portalEditorChatPage, enabled: chatEnabled }] : [])] : []),
    { id: "pages", label: "Pages", pages: [...pageTemplates, ...custom.filter(page => includeHidden || page.enabled).map(page => ({ id: `website/pages/${page.id}`, label: page.title, enabled: page.enabled }))] },
    { id: "products", label: "Products", pages: productTemplates },
    ...(posts.length ? [{ id: "blog" as const, label: "Blog", pages: [
      { id: "website/blog", label: "Blog", enabled: posts.some(post => post.enabled) },
      ...posts.map(post => ({ id: `website/blog/${post.slug}`, label: post.title, enabled: post.enabled })),
    ] }] : []),
    { id: "account", label: "Account", pages: portalPages(design, includeHidden) },
    portalAccountEntryPage,
  ];
}
