import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { DOCUMENT_BUCKET } from "@/lib/documents";
import { detectEmailFileType } from "@/lib/email-files";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { workspaceWebsitePath } from "@/lib/data/public-website";
import type { PortalWebsiteBlock } from "@/lib/portal-design";
import { safeWebsiteLink } from "@/lib/portal-website-blocks";
import type { PublicWebsiteDesign } from "@/lib/portal-website-design";
import { websiteFaviconImageIdSuffix, websiteImageFile, websiteImagePath, websiteImageUploadTypes } from "@/lib/website-image";

const rasterFormats = new Set(["jpeg", "png", "webp", "gif", "heif"]);
const rasterTypes = new Set<string>(websiteImageUploadTypes);
const maxImagePixels = 40_000_000;
export const maxWebsiteImageSourceBytes = 10_000_000;

export class WebsiteImageError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export class WebsiteImageStorageError extends Error {
  constructor(cause: unknown) { super("Could not store the website image.", { cause }); }
}

function objectPath(workspaceId: string, fileName: string) {
  return `${workspaceId}/website-images/${fileName}`;
}

/** The legacy route alias resolves to the same UUID used for public website URLs. */
export async function websiteImageWorkspaceId(workspaceId: string) {
  return (await workspaceWebsitePath(workspaceId))?.slice("/website/".length);
}

export function websiteUsesImage(design: PublicWebsiteDesign, imageUrl: string) {
  const header = design.website?.header;
  if (design.faviconUrl === imageUrl || design.logoUrl === imageUrl || (header?.enabled !== false && header?.showLogo !== false
    && (header?.logoUrl === imageUrl || header?.mobileLogoUrl === imageUrl))) return true;

  function blockUsesImage(block: PortalWebsiteBlock): boolean {
    const rendersImage = ["image", "slide", "testimonial"].includes(block.type)
      || (block.type === "video" && block.link.startsWith("https://") && Boolean(safeWebsiteLink(block.link)));
    return (rendersImage && block.imageUrl === imageUrl) || Boolean(block.children?.some(blockUsesImage));
  }

  if (!design.website) return false;
  const layouts = [...design.website.pages, ...(design.website.pageTemplates ?? []), ...(design.website.productTemplates ?? [])];
  return layouts.some(layout => layout.sections.some(section => {
    const legacyBackground = ["hero", "banner"].includes(section.type) && section.imageUrl;
    if ((legacyBackground || section.style?.backgroundImageUrl) === imageUrl) return true;
    if (!section.blocks && section.type === "image" && section.imageUrl === imageUrl) return true;
    return section.blocks?.some(blockUsesImage);
  }));
}

async function normalizeWebsiteImage(bytes: Uint8Array, favicon: boolean) {
  if (!bytes.length || bytes.length > maxWebsiteImageSourceBytes) {
    throw new WebsiteImageError("Choose an image under 10 MB.", 413);
  }

  try {
    if (!rasterTypes.has(detectEmailFileType(bytes) ?? "")) throw new Error("Unsupported image bytes");
    const image = sharp(Buffer.from(bytes), { limitInputPixels: maxImagePixels, animated: false });
    const info = await image.metadata();
    if (!info.format || !rasterFormats.has(info.format) || (info.format === "heif" && info.compression !== "av1")) {
      throw new Error("Unsupported raster image");
    }
    image.rotate();
    if (favicon) {
      return await image.resize(48, 48, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    }
    return await image.resize(2_000, 2_000, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch {
    throw new WebsiteImageError("Choose a valid JPG, PNG, WebP, GIF, or AVIF image.", 400);
  }
}

export async function storeWebsiteImage(workspaceId: string, source: Uint8Array, kind: "image" | "favicon" = "image") {
  const favicon = kind === "favicon";
  const bytes = await normalizeWebsiteImage(source, favicon);
  const imageId = `${randomUUID()}${favicon ? websiteFaviconImageIdSuffix : ""}`;
  const { name, contentType } = websiteImageFile(imageId);
  const { error } = await createSupabaseAdmin().storage.from(DOCUMENT_BUCKET).upload(objectPath(workspaceId, name), bytes, {
    contentType, cacheControl: "0", upsert: false,
  });
  if (error?.message.includes("Plan limit reached: document storage.")) {
    throw new WebsiteImageError("Plan limit reached: document storage. Remove unused files or add capacity.", 409);
  }
  if (error?.status === 413 || error?.statusCode === "413" || error?.statusCode === "EntityTooLarge") {
    throw new WebsiteImageError("This image exceeds the storage file size limit. Choose a smaller image.", 413);
  }
  if (error) throw new WebsiteImageStorageError(error);
  return websiteImagePath(workspaceId, imageId);
}

export async function readWebsiteImage(workspaceId: string, imageId: string) {
  const { name } = websiteImageFile(imageId);
  const { data, error } = await createSupabaseAdmin().storage.from(DOCUMENT_BUCKET).download(objectPath(workspaceId, name));
  return error ? null : data;
}
