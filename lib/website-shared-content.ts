import { portalWebsiteTemplates, type PortalDesign, type PortalDesignView, type PortalWebsite, type PortalWebsitePage } from "./portal-design.ts";
import { livePortalThemeId, portalLibraryThemes } from "./portal-theme-model.ts";
import { portalWebsiteDesign } from "./portal-website-design.ts";
import { updateWebsitePageDestinations, updateWebsitePostDestinations } from "./website-content.ts";
import { websiteProductTemplateAssignment } from "./website-product-templates.ts";

export const websiteSharedSections = ["menu", "pages", "blog-posts", "redirects"] as const;
export type WebsiteSharedSection = (typeof websiteSharedSections)[number];
type WebsiteContentMergeSection = WebsiteSharedSection | "product-template-assignments";
const websiteContentMergeSections: readonly WebsiteContentMergeSection[] = [...websiteSharedSections, "product-template-assignments"];
export type WebsitePageRename = { from: string; to: string };

export function workspaceWebsiteTheme(view: PortalDesignView) {
  const themes = portalLibraryThemes(view);
  const liveId = livePortalThemeId(view);
  return themes.find(theme => theme.id === liveId) ?? themes[0];
}

export function getWebsiteProductTemplateAssignment(view: PortalDesignView, segment: string) {
  const website = portalWebsiteDesign(view.published ?? workspaceWebsiteTheme(view).design);
  return {
    templates: website.productTemplates?.map(({ id, name }) => ({ id, name })) ?? [],
    templateId: websiteProductTemplateAssignment(website, segment),
  };
}

export function isSharedWebsitePage(page: Pick<PortalWebsitePage, "id">) {
  return !portalWebsiteTemplates.some(template => template.id === page.id);
}

const menuAreas = ["header", "footer"] as const;
const pageIdentity = (page: PortalWebsitePage) => page.contentId ?? page.id;

function sharedFields(website: PortalWebsite, section: WebsiteSharedSection) {
  switch (section) {
    case "menu":
      return [website.menus, website.navigation, website.header?.mobileMenuId, ...menuAreas.map(area => {
        const settings = website[area];
        return [settings?.menuId, settings?.navigation, settings?.showNavigation ?? (area === "header")];
      })];
    case "pages":
      return [website.pageMetafieldDefinitions ?? [], website.pages.filter(isSharedWebsitePage).map(page => ({ ...page, sections: undefined, contentId: undefined }))];
    case "blog-posts":
      return website.blogPosts ?? [];
    case "redirects":
      return website.redirects ?? [];
  }
}

export function websiteContentChanged(website: PortalWebsite, published: PortalWebsite | null, section: WebsiteSharedSection) {
  return !published || JSON.stringify(sharedFields(website, section)) !== JSON.stringify(sharedFields(published, section));
}

/** Preserve page identity when an address changes so unpublished renames can also reuse the live layout. */
export function identifyWebsitePages(website: PortalWebsite, previous: PortalWebsite, rename?: WebsitePageRename): PortalWebsite {
  const previousPages = new Map(previous.pages.filter(isSharedWebsitePage).map(page => [page.id, page]));
  if (rename && (rename.from === "home" || !previousPages.has(rename.from) || previousPages.has(rename.to)
    || website.pages.some(page => page.id === rename.from) || !website.pages.some(page => page.id === rename.to && isSharedWebsitePage(page)))) {
    throw new Error("The page address changed. Reload before saving again.");
  }
  const pages = website.pages.map(page => {
    if (!isSharedWebsitePage(page)) return page;
    if (rename && page.id === rename.to) return { ...page, contentId: pageIdentity(previousPages.get(rename.from)!) };
    const prior = previousPages.get(page.id);
    const entry = { ...page };
    const contentId = prior ? prior.contentId : crypto.randomUUID();
    if (contentId) entry.contentId = contentId;
    else delete entry.contentId;
    return entry;
  });
  return { ...website, pages };
}

/** Apply workspace content to a draft or published theme while retaining its own presentation. */
export function mergeWebsiteContent(
  target: PortalWebsite,
  source: PortalWebsite,
  sections: readonly WebsiteContentMergeSection[] = websiteContentMergeSections,
): PortalWebsite {
  let next = target;
  if (sections.includes("pages")) {
    const shared = source.pages.filter(isSharedWebsitePage);
    const previousPages = new Map(target.pages.filter(isSharedWebsitePage).map(page => [pageIdentity(page), page]));
    const nextPages = new Map(shared.map(page => [pageIdentity(page), page]));
    const pages = shared.map(page => ({ ...page, sections: previousPages.get(pageIdentity(page))?.sections ?? page.sections }));
    next = { ...next, pages: [...pages, ...target.pages.filter(page => !isSharedWebsitePage(page))], pageMetafieldDefinitions: source.pageMetafieldDefinitions };
    const destinations = new Map<string, string | undefined>();
    for (const [identity, previous] of previousPages) {
      const current = nextPages.get(identity);
      if (current?.id !== previous.id) destinations.set(previous.id, current?.id);
    }
    next = updateWebsitePageDestinations(next, destinations);
  }
  if (sections.includes("blog-posts")) {
    next = updateWebsitePostDestinations({ ...next, blogPosts: source.blogPosts }, target);
  }
  if (sections.includes("menu")) {
    next = { ...next, menus: source.menus, navigation: source.navigation };
    for (const area of menuAreas) {
      const settings = source[area];
      const mobileMenuId = area === "header" ? source.header?.mobileMenuId : undefined;
      if (!next[area] && !settings?.menuId && !settings?.navigation && settings?.showNavigation === undefined && mobileMenuId === undefined) continue;
      next[area] = { ...next[area], menuId: settings?.menuId, navigation: settings?.navigation, showNavigation: settings?.showNavigation,
        ...(area === "header" && { mobileMenuId }) };
    }
  }
  if (sections.includes("redirects")) next = { ...next, redirects: source.redirects };
  if (sections.includes("product-template-assignments") && (next.productTemplateAssignments || source.productTemplateAssignments)) {
    next = { ...next };
    if (source.productTemplateAssignments) next.productTemplateAssignments = source.productTemplateAssignments;
    else delete next.productTemplateAssignments;
  }
  return next;
}

export function withWebsiteContent(design: PortalDesign, source: PortalWebsite, sections?: readonly WebsiteContentMergeSection[]): PortalDesign {
  const target = portalWebsiteDesign(design);
  const website = mergeWebsiteContent(target, source, sections);
  return JSON.stringify(target) === JSON.stringify(website) ? design : { ...design, website };
}
