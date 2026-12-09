import "server-only";
import { MARKETING_APP_ORIGIN } from "./marketing";
import { websiteContentPageTemplates, type PortalDesign, type PortalWebsiteBlock } from "./portal-design";
import { websiteImagePathPattern } from "./website-image";

const publicationCapabilityPath = "/api/customer/website-publication-capability";
// Older editors expect exactly the v2 response when they omit the format query.
export const websitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v2" } as const;
export const currentWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v3" } as const;
export const managedLogoWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v4" } as const;
export const catalogWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v5" } as const;
export const storefrontWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v6" } as const;
export const responsiveHeaderWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v7" } as const;
export const sharedContentWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v8" } as const;
export const guestChatWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v9" } as const;
export const faviconWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v10" } as const;
export const pageTemplatesWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v11" } as const;
export const productTemplatesWebsitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v12" } as const;

function isBlogLink(link: string) {
  return link === "blog" || link.startsWith("blog/");
}

function blockUsesBlogLink(block: PortalWebsiteBlock): boolean {
  return isBlogLink(block.link) || Boolean(block.children?.some(blockUsesBlogLink));
}

function blockUsesManagedImage(block: PortalWebsiteBlock): boolean {
  return websiteImagePathPattern.test(block.imageUrl) || Boolean(block.children?.some(blockUsesManagedImage));
}

function blockUsesCatalogLink(block: PortalWebsiteBlock): boolean {
  return block.link === "products" || Boolean(block.children?.some(blockUsesCatalogLink));
}

function requiredWebsiteCapability({ logoUrl, faviconUrl, website }: PortalDesign) {
  const header = website?.header;
  if (website?.productTemplates !== undefined || website?.productTemplateAssignments !== undefined) {
    return productTemplatesWebsitePublicationCapability;
  }
  if (website?.pageTemplates !== undefined || website?.pages.some(page => page.templateId !== undefined
    && !websiteContentPageTemplates.some(template => template.id === page.templateId))) {
    return pageTemplatesWebsitePublicationCapability;
  }
  if (faviconUrl) return faviconWebsitePublicationCapability;
  if (header?.showChatSupport !== undefined) return guestChatWebsitePublicationCapability;
  if (website?.pages.some(page => page.contentId)) return sharedContentWebsitePublicationCapability;
  if ([header?.mobileLogoUrl, header?.mobileLogoWidth, header?.mobileMenuId, header?.showSignIn,
    header?.showSignUp, header?.showQuoteCart, header?.showSearch].some(value => value !== undefined)) {
    return responsiveHeaderWebsitePublicationCapability;
  }
  if (website?.menus !== undefined || website?.redirects !== undefined || header?.menuId !== undefined || website?.footer?.menuId !== undefined
    || header?.supportPhone !== undefined || header?.supportChatUrl !== undefined || header?.helpLink !== undefined || header?.registrationLink !== undefined) {
    return storefrontWebsitePublicationCapability;
  }
  const sections = website?.pages.flatMap(page => page.sections) ?? [];
  if ([website?.navigation, website?.header?.navigation, website?.footer?.navigation].some(items => items?.some(item => item.link === "products"))
    || sections.some(section => section.buttonPage === "products" || section.blocks?.some(blockUsesCatalogLink))) {
    return catalogWebsitePublicationCapability;
  }
  if (websiteImagePathPattern.test(logoUrl) || websiteImagePathPattern.test(website?.header?.logoUrl ?? "")) {
    return managedLogoWebsitePublicationCapability;
  }
  if (!website) return;
  const { announcement, navigation, footer } = website;
  if (website.blogPosts !== undefined || website.appearance !== undefined || website.pages.length > 12
    || [navigation, header?.navigation, footer?.navigation].some(items => items?.some(item => isBlogLink(item.link)))
    || sections.some(section => isBlogLink(section.buttonPage) || section.blocks?.some(blockUsesBlogLink))) {
    return currentWebsitePublicationCapability;
  }
  if (announcement !== undefined
    || header?.brandName !== undefined || header?.logoUrl !== undefined || header?.navigation !== undefined
    || footer?.brandName !== undefined || footer?.text !== undefined || footer?.supportEmail !== undefined || footer?.navigation !== undefined
    || sections.some(section =>
      section.style?.backgroundImageUrl !== undefined
      || websiteImagePathPattern.test(section.imageUrl)
      || section.blocks?.some(blockUsesManagedImage),
    )) {
    return websitePublicationCapability;
  }
}

function loopbackOrigin(value: string | undefined) {
  if (!value) return false;
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname); }
  catch { return false; }
}

async function readProductionWebsiteFormat(endpoint: URL) {
  try {
    const response = await fetch(endpoint, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status !== 200 || response.headers.get("content-type")?.split(";")[0] !== "application/json") return;
    const body = await response.json();
    const format = body?.websitePublicationFormat;
    if (typeof format === "string" && /^workspace-website-design-v\d+$/.test(format) && Object.keys(body).length === 1) return format;
  } catch {
    // A failed probe is inconclusive. Publishing still requires a matching format.
  }
}

export async function requireProductionWebsiteSupport(design: PortalDesign) {
  const capability = requiredWebsiteCapability(design);
  if (!capability) return;

  // The portal domain workflow attaches customer domains to the same production project.
  // Use its platform alias even when an editor runs locally against the live database.
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!host && loopbackOrigin(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost")
    && loopbackOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL)) return;
  const origin = host && /^[a-z0-9-]+\.vercel\.app$/i.test(host) ? `https://${host}` : MARKETING_APP_ORIGIN;
  const endpoint = new URL(publicationCapabilityPath, origin);
  if (capability !== websitePublicationCapability) endpoint.searchParams.set("format", capability.websitePublicationFormat);
  let format = await readProductionWebsiteFormat(endpoint);
  // The CRM app and the Vercel alias route to the same production project.
  if (!format && origin !== MARKETING_APP_ORIGIN) {
    format = await readProductionWebsiteFormat(new URL(endpoint.pathname + endpoint.search, MARKETING_APP_ORIGIN));
  }
  if (format === capability.websitePublicationFormat) return;
  if (!format) throw new Error("Unable to verify the live website right now. Save your draft and try publishing again.");
  throw new Error("The live website does not support these changes yet. Save your draft and try publishing after the website update is deployed.");
}
