import type { PortalWebsite, PortalWebsitePage, PortalWebsitePageTemplate } from "./portal-design.ts";

type WebsitePageTemplates = Pick<PortalWebsite, "pageTemplates">;

export function websitePageTemplate(website: WebsitePageTemplates, templateId?: string) {
  return website.pageTemplates?.find(template => template.id === templateId);
}

export function websitePageTemplateBase(website: WebsitePageTemplates, templateId: string): Pick<PortalWebsitePageTemplate, "layout" | "sections"> | undefined {
  if (templateId === "default" || templateId === "wide") return { layout: templateId, sections: [] };
  return websitePageTemplate(website, templateId);
}

export function resolveWebsitePageLayout(website: WebsitePageTemplates, page: PortalWebsitePage): PortalWebsitePage {
  const template = websitePageTemplate(website, page.templateId);
  return template ? { ...page, sections: template.sections } : page;
}

export function websitePageArticleLayout(website: WebsitePageTemplates, templateId?: string) {
  return templateId ? websitePageTemplateBase(website, templateId)?.layout ?? "default" : undefined;
}

/** Other themes can carry page assignments for layouts absent from their own theme. */
export function validateWebsitePageTemplateAssignments(pages: readonly PortalWebsitePage[], target: PortalWebsite, message: string, previousPages = target.pages) {
  const previous = new Map(previousPages.map(page => [page.contentId ?? page.id, page.templateId]));
  for (const page of pages) {
    const templateId = page.templateId;
    if (templateId && templateId !== previous.get(page.contentId ?? page.id) && !websitePageTemplateBase(target, templateId)) {
      throw new Error(message);
    }
  }
}
