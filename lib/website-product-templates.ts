import type { PortalWebsite } from "./portal-design.ts";

export function websiteProductTemplateDefinition(website: Pick<PortalWebsite, "productTemplates">, templateId?: string) {
  return website.productTemplates?.find(template => template.id === templateId);
}

export function websiteProductTemplateAssignment(website: Pick<PortalWebsite, "productTemplateAssignments">, segment?: string) {
  return segment ? website.productTemplateAssignments?.[segment] : undefined;
}

