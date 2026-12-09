import { portalWebsiteTemplates, websiteColorSchema, websiteDefaultProductTemplateName, type PortalDesign, type PortalWebsite, type PortalWebsitePage, type PortalWebsiteSection, type WebsiteMenuItem } from "./portal-design.ts";
import { publicWebsiteBlocks, resolveWebsiteBlocks } from "./portal-website-blocks.ts";
import { websiteMenuHref, websiteMenuRoute } from "./website-menu-links.ts";
import { isWebsiteAccountRoute, websiteRoutePattern } from "./portal-website-routes.ts";
import { websiteSectionUsesCatalog } from "./website-catalog.ts";
import { resolveWebsitePageLayout, websitePageArticleLayout } from "./website-page-templates.ts";
import { websiteProductTemplateDefinition } from "./website-product-templates.ts";

export { portalWebsiteTemplates };
export { websiteMenuHref, websiteMenuRoute };

type PublicPortalWebsite = PortalWebsite & {
  header?: NonNullable<PortalWebsite["header"]> & { mobileNavigation?: WebsiteMenuItem[] };
};
export type PublicWebsiteDesign = Pick<PortalDesign, "brandName" | "logoUrl" | "faviconUrl" | "accent" | "theme" | "announcement" | "footer" | "supportEmail"> & {
  website?: PublicPortalWebsite;
};

export function portalWebsiteAppearance(design: { website?: Pick<PortalWebsite, "appearance"> }) {
  const appearance = design.website?.appearance;
  return {
    colorScheme: appearance?.colorScheme ?? "light",
    font: appearance?.font ?? "sans",
    language: appearance?.language ?? "en",
    background: websiteColorSchema.safeParse(appearance?.background).data || undefined,
    color: websiteColorSchema.safeParse(appearance?.color).data || undefined,
  };
}

export function defaultWebsiteNavigation(website: PortalWebsite, labels = { home: "Home", blog: "Blog", products: "Products" }): NonNullable<PortalWebsite["navigation"]> {
  const navigation = website.pages.filter(page => page.id !== "product").map(page => ({
    id: page.id, label: page.id === "home" ? labels.home : page.title, link: page.id === "home" ? "home" : `pages/${page.id}`, enabled: websitePageIsVisible(page),
  }));
  if (visibleWebsiteRoute(website, "blog")) {
    let id = "blog";
    while (website.pages.some(page => page.id === id)) id += "-";
    navigation.push({ id, label: labels.blog, link: "blog", enabled: true });
  }
  const landing = websiteCatalogLanding(website);
  if (!landing) return navigation;
  const catalogLink = navigation.find(item => ["category", "products"].includes(landing.id) && item.link === `pages/${landing.id}` && item.enabled);
  if (catalogLink) {
    return navigation.map(item => item === catalogLink ? { ...item, link: "products" } : item);
  }
  let id = "products";
  while (navigation.some(item => item.id === id)) id += "-";
  const index = navigation.findIndex(item => item.link === "home") + 1;
  return [...navigation.slice(0, index), { id, label: labels.products, link: "products", enabled: true }, ...navigation.slice(index)];
}

export function websitePageIsVisible(page: Pick<PortalWebsitePage, "enabled" | "publishAt">, now = Date.now()) {
  return page.enabled && (!page.publishAt || Date.parse(page.publishAt) <= now);
}

export function visibleWebsiteRoute(website: Pick<PortalWebsite, "pages" | "pageTemplates" | "blogPosts" | "header">, page: string) {
  if (page === "products") return Boolean(websiteCatalogLanding(website));
  if (page === "chat") return websiteChatEnabled(website);
  if (!websiteRoutePattern.test(page)) return false;
  if (isWebsiteAccountRoute(page)) return true;
  if (page === "blog") return website.blogPosts?.some(post => post.enabled) ?? false;
  if (page.startsWith("blog/")) return website.blogPosts?.some(post => post.enabled && post.slug === page.slice("blog/".length)) ?? false;
  const id = page === "home" ? "home" : page.slice("pages/".length);
  return website.pages.some(item => item.id === id && websitePageIsVisible(item));
}

export function websitePageHasCatalog(website: Pick<PortalWebsite, "pages" | "pageTemplates">, route: string) {
  if (route === "products") return Boolean(websiteCatalogLanding(website));
  const id = route === "home" ? "home" : route.startsWith("pages/") ? route.slice("pages/".length) : undefined;
  return website.pages.some(page => page.id === id && websitePageIsVisible(page) && resolveWebsitePageLayout(website, page).sections.some(websiteSectionUsesCatalog));
}

export function websiteCatalogLanding(website: Pick<PortalWebsite, "pages" | "pageTemplates">) {
  const pages = website.pages.filter(page => websitePageIsVisible(page)).map(page => resolveWebsitePageLayout(website, page))
    .filter(page => page.sections.some(websiteSectionUsesCatalog));
  return pages.find(page => page.id === "category") ?? pages.find(page => page.id === "products")
    ?? pages.find(page => page.id !== "product") ?? pages[0];
}

export function websiteChatEnabled(website: Pick<PortalWebsite, "pages" | "pageTemplates" | "header">) {
  return website.header?.enabled !== false && website.header?.showChatSupport !== false && Boolean(websiteCatalogLanding(website));
}

export function websiteQuoteTarget(website: Pick<PortalWebsite, "pages" | "pageTemplates">) {
  const contactSection = (page: PortalWebsite["pages"][number]) => page.sections.find(section => section.type === "contact"
    && section.enabled && (section.style?.desktopVisible !== false || section.style?.mobileVisible !== false));
  const pages = website.pages.filter(page => websitePageIsVisible(page) && page.id !== "product").map(page => resolveWebsitePageLayout(website, page));
  const contact = pages.find(page => page.id === "contact") ?? pages.find(page => contactSection(page));
  if (!contact) return undefined;
  return { route: contact.id === "home" ? "home" : `pages/${contact.id}`, sectionId: contactSection(contact)?.id };
}

export function websiteCatalogPageNumber(value?: string | string[]) {
  if (typeof value !== "string" || !/^\d{1,5}$/.test(value)) return 1;
  return Math.max(1, Number(value));
}

export function websiteMenuNavigation(website: PublicPortalWebsite, area: "header" | "mobile" | "footer", fallback: WebsiteMenuItem[]): WebsiteMenuItem[] {
  if (area === "mobile") {
    const { mobileMenuId, mobileNavigation } = website.header ?? {};
    return website.menus?.find(menu => menu.id === mobileMenuId)?.items ?? mobileNavigation ?? websiteMenuNavigation(website, "header", fallback);
  }
  const settings = website[area];
  if (settings?.menuId) return website.menus?.find(menu => menu.id === settings.menuId)?.items ?? [];
  return settings?.navigation ?? fallback;
}

export function visibleWebsiteNavigation(navigation: WebsiteMenuItem[], website: Pick<PortalWebsite, "pages" | "pageTemplates" | "blogPosts" | "header">): WebsiteMenuItem[] {
  return navigation.flatMap(item => {
    if (!item.enabled) return [];
    const route = websiteMenuRoute(item.link);
    if (item.link && (!websiteMenuHref(item.link) || (route && websiteRoutePattern.test(route) && !visibleWebsiteRoute(website, route)))) return [];
    const children = item.children && visibleWebsiteNavigation(item.children, website);
    if (!item.link && !children?.length) return [];
    return [children ? { ...item, children } : item];
  });
}

export function publicWebsiteHeaderBranding(design: Pick<PortalDesign, "logoUrl" | "website">) {
  const header = design.website?.header;
  const headerLogo = header?.logoUrl ?? design.logoUrl;
  const showBrand = header?.showBrand ?? !headerLogo;
  return {
    showBrand: header?.showBrand ?? (header?.showLogo === false ? showBrand : undefined),
    brandName: header?.enabled !== false && (showBrand || ((headerLogo || header?.mobileLogoUrl) && header?.showLogo !== false))
      ? header?.brandName : undefined,
  };
}

export function withWorkspaceWebsiteLogo(design: PortalDesign, workspaceLogo: string | null | undefined): PortalDesign {
  if (!workspaceLogo) return design;
  const website = design.website;
  const header = website?.header;
  if (!website || !header) return { ...design, logoUrl: workspaceLogo };
  const showBrand = header.showBrand ?? (header.showLogo === false ? !(header.logoUrl ?? design.logoUrl) : undefined);
  return {
    ...design,
    logoUrl: workspaceLogo,
    website: { ...website, header: { ...header, logoUrl: undefined, mobileLogoUrl: undefined, showBrand } },
  };
}

export function publicWebsiteDesign(design: PortalDesign): PublicWebsiteDesign {
  const { brandName, logoUrl, faviconUrl, accent, theme, announcement, footer, supportEmail, website } = design;
  const published = { brandName, logoUrl, ...(faviconUrl && { faviconUrl }), accent, theme, announcement, footer, supportEmail };
  if (!website) return { ...published, website };

  const publicSite = { ...website };
  delete publicSite.menus;
  delete publicSite.redirects;
  delete publicSite.pageMetafieldDefinitions;
  delete publicSite.pageTemplates;
  delete publicSite.productTemplateAssignments;
  delete publicSite.productTemplates;
  const visiblePages = website.pages.filter(page => websitePageIsVisible(page)).map(page => resolveWebsitePageLayout(website, page));
  const { header, footer: websiteFooter } = website;
  const navigation = (items?: WebsiteMenuItem[]) => items && visibleWebsiteNavigation(items, website);
  const publicSections = new Map<PortalWebsiteSection[], PortalWebsiteSection[]>();
  function projectSections(sections: PortalWebsiteSection[]) {
    const existing = publicSections.get(sections);
    if (existing) return existing;
    const projected = sections.filter(section => section.enabled && !(section.style?.desktopVisible === false && section.style?.mobileVisible === false)).map(section => section.blocks ? {
      ...section, name: undefined, title: "", body: "", buttonLabel: "", buttonPage: "account", imageUrl: ["hero", "banner"].includes(section.type) ? section.imageUrl : "",
      blocks: publicWebsiteBlocks(resolveWebsiteBlocks(section.blocks, { brandName, supportEmail, pages: visiblePages })),
    } : { ...section, name: undefined });
    publicSections.set(sections, projected);
    return projected;
  }
  const assignedProductTemplates = new Set(Object.values(website.productTemplateAssignments ?? {}));
  const productTemplates = website.productTemplates?.length && assignedProductTemplates.size && websiteCatalogLanding(website)
    ? website.productTemplates.filter(template => assignedProductTemplates.has(template.id))
      .map(({ id, sections }) => ({ id, name: websiteDefaultProductTemplateName, sections: projectSections(sections) }))
    : undefined;
  return {
    ...published,
    announcement: website.announcement === undefined ? announcement : "",
    footer: websiteFooter?.text === undefined ? footer : "",
    website: {
      ...publicSite,
      ...(productTemplates?.length && { productTemplates }),
      blogPosts: website.blogPosts?.filter(post => post.enabled),
      navigation: navigation(website.navigation),
      header: header?.enabled === false ? { enabled: false } : header && {
        ...header,
        supportChatUrl: undefined,
        menuId: undefined,
        mobileMenuId: undefined,
        ...publicWebsiteHeaderBranding(design),
        logoUrl: header.showLogo === false ? undefined : header.logoUrl,
        mobileLogoUrl: header.showLogo === false ? undefined : header.mobileLogoUrl,
        navigation: header.showNavigation === false ? undefined : navigation(header.menuId ? websiteMenuNavigation(website, "header", []) : header.navigation),
        mobileNavigation: header.showNavigation !== false && header.mobileMenuId ? navigation(websiteMenuNavigation(website, "mobile", [])) : undefined,
      },
      footer: websiteFooter?.enabled === false ? { enabled: false } : websiteFooter && {
        ...websiteFooter,
        menuId: undefined,
        brandName: websiteFooter.showBrand === false ? undefined : websiteFooter.brandName,
        supportEmail: websiteFooter.showEmail === false ? undefined : websiteFooter.supportEmail,
        navigation: websiteFooter.showNavigation ? navigation(websiteFooter.menuId ? websiteMenuNavigation(website, "footer", []) : websiteFooter.navigation) : undefined,
      },
      pages: visiblePages.map(page => ({
        id: page.id, title: page.title, enabled: page.enabled, bodyHtml: page.bodyHtml,
        templateId: websitePageArticleLayout(website, page.templateId), seoTitle: page.seoTitle, seoDescription: page.seoDescription,
        sections: projectSections(page.sections),
      })),
    },
  };
}

export const websiteSectionTypes = [
  { value: "hero", label: "Hero banner" },
  { value: "text", label: "Rich text" },
  { value: "image", label: "Image with text" },
  { value: "links", label: "Page links" },
  { value: "contact", label: "Contact" },
  { value: "columns", label: "Multicolumn" }, { value: "gallery", label: "Image gallery" },
  { value: "faq", label: "FAQ / accordion" }, { value: "testimonials", label: "Customer testimonials" },
  { value: "statistics", label: "Statistics" }, { value: "banner", label: "Call to action" },
  { value: "slideshow", label: "Slideshow" }, { value: "logos", label: "Logo list" },
  { value: "products", label: "Product showcase" }, { value: "video", label: "Video" },
  { value: "spacer", label: "Spacer" },
] as const;

export function createWebsiteSection(type: PortalWebsiteSection["type"], id: string): PortalWebsiteSection {
  return { id, type, title: websiteSectionTypes.find(item => item.value === type)!.label, body: "", enabled: true,
    imageUrl: "", buttonLabel: "", buttonPage: "account", height: 480, alignment: "left" };
}

const legacyProductScaffold = {
  ...createWebsiteSection("image", "product-details"),
  title: "Product details",
  body: "Explore the features, specifications, and available options.",
} satisfies PortalWebsiteSection;

/** Product detail routes share the selected sections while keeping their own catalog data. */
export function websiteProductTemplate(website: Pick<PortalWebsite, "pages" | "productTemplates">, preview = false, templateId?: string): PortalWebsitePage | undefined {
  const template = websiteProductTemplateDefinition(website, templateId);
  if (template) return { id: template.id, title: template.name, enabled: true, sections: template.sections };
  const page = website.pages.find(item => item.id === "product");
  if (!page || (!preview && !websitePageIsVisible(page))) return undefined;
  const sections = page.sections.filter(section => {
    if (!preview && (!section.enabled || (section.style?.desktopVisible === false && section.style?.mobileVisible === false))) return false;
    return section.name !== undefined || section.blocks !== undefined || section.style !== undefined
      || Object.entries(legacyProductScaffold).some(([key, value]) => section[key as keyof PortalWebsiteSection] !== value);
  });
  return { ...page, sections };
}

/** Saved account-only themes gain a website without altering their private account pages. */
export function portalWebsiteDesign(design: Pick<PortalDesign, "brandName" | "website">): PortalWebsite {
  return design.website ?? { pages: [
    { id: "home", title: "Home page", enabled: true, sections: [
      { ...createWebsiteSection("hero", "hero"), title: `Welcome to ${design.brandName}`, body: "Discover our business and get in touch to discuss your requirements.", buttonLabel: "Contact us", buttonPage: "pages/contact" },
      { ...createWebsiteSection("links", "explore"), title: "Explore our business" },
      { ...createWebsiteSection("contact", "contact"), title: "Let’s talk business", body: "Get in touch with our team about your next project." },
    ] },
    { id: "about", title: "About us", enabled: true, sections: [{ ...createWebsiteSection("text", "about"), title: `About ${design.brandName}` }] },
    { id: "contact", title: "Contact", enabled: true, sections: [{ ...createWebsiteSection("contact", "contact"), title: "Contact our team", body: "Tell us what you are looking for. Our team is here to help." }] },
  ] };
}

/** The editor can preview and edit a template before it becomes a saved website page. */
export function portalWebsiteEditorDesign(design: Pick<PortalDesign, "brandName" | "website">): PortalWebsite {
  const website = portalWebsiteDesign(design);
  const missing = portalWebsiteTemplates.filter(template => !website.pages.some(page => page.id === template.id));
  if (!missing.length) return website;
  return { ...website, pages: [...website.pages, ...missing.map(({ id, label }) => ({
    id, title: label, enabled: true,
    sections: id === "product" ? [{ ...legacyProductScaffold }] : [
      { ...createWebsiteSection("hero", "category-intro"), title: "Product category", body: "Browse products in this category.", height: 280 },
      { ...createWebsiteSection("products", "category-products"), title: "Products" },
    ],
  }))] };
}

export function portalWebsiteHref(page: string) {
  return page === "home" ? "/" : page === "account" ? "/account" : `/${page}`;
}

export function portalWebsiteEditorPages(design: PortalDesign, includeHidden = false) {
  return portalWebsiteDesign(design).pages.filter(page => includeHidden || websitePageIsVisible(page)).map(page => ({
    id: page.id === "home" ? "website/home" : `website/pages/${page.id}`, label: page.title, pageId: page.id, enabled: page.enabled,
  }));
}
