import "server-only";
import { MARKETING_APP_ORIGIN } from "./marketing";
import type { PortalDesign, PortalWebsiteBlock } from "./portal-design";
import { websiteImagePathPattern } from "./website-image";

const publicationCapabilityPath = "/api/customer/website-publication-capability";
// Register incompatible saved-design changes below and bump the capability
// when an older deployment would reject the new data.
export const websitePublicationCapability = { websitePublicationFormat: "workspace-website-design-v2" } as const;

function blockUsesManagedImage(block: PortalWebsiteBlock): boolean {
  return websiteImagePathPattern.test(block.imageUrl) || Boolean(block.children?.some(blockUsesManagedImage));
}

function requiresCurrentWebsiteFormat({ website }: PortalDesign): boolean {
  if (!website) return false;
  const { announcement, header, footer } = website;
  return announcement !== undefined
    || header?.brandName !== undefined || header?.logoUrl !== undefined || header?.navigation !== undefined
    || footer?.brandName !== undefined || footer?.text !== undefined || footer?.supportEmail !== undefined || footer?.navigation !== undefined
    || website.pages.some(page => page.sections.some(section =>
      section.style?.backgroundImageUrl !== undefined
      || websiteImagePathPattern.test(section.imageUrl)
      || section.blocks?.some(blockUsesManagedImage),
    ));
}

function loopbackOrigin(value: string | undefined) {
  if (!value) return false;
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname); }
  catch { return false; }
}

export async function requireProductionWebsiteSupport(design: PortalDesign) {
  if (!requiresCurrentWebsiteFormat(design)) return;

  // The portal domain workflow attaches customer domains to the same production project.
  // Use its platform alias even when an editor runs locally against the live database.
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!host && loopbackOrigin(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost")
    && loopbackOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL)) return;
  const origin = host && /^[a-z0-9-]+\.vercel\.app$/i.test(host) ? `https://${host}` : MARKETING_APP_ORIGIN;
  const unavailable = "The live website does not support these changes yet. Save your draft and try publishing after the website update is deployed.";
  try {
    const response = await fetch(new URL(publicationCapabilityPath, origin), {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 200 && response.headers.get("content-type")?.split(";")[0] === "application/json") {
      const body = await response.json();
      if (body?.websitePublicationFormat === websitePublicationCapability.websitePublicationFormat && Object.keys(body).length === 1) return;
    }
  } catch (error) {
    throw new Error(unavailable, { cause: error });
  }
  throw new Error(unavailable);
}
