import "server-only";

import { Buffer } from "node:buffer";
import { cache } from "react";
import { workspaceHasFeature } from "../billing/feature-access";
import { detectEmailFileType } from "../email-files";
import { privateProductImagePattern, validProductImage } from "../product-images";
import { productLibraryMediaPattern } from "../product-media";
import { createSupabaseAdmin } from "../supabase/admin";
import { websiteCatalogSearch, websiteProductSegmentPattern, websiteSectionUsesCatalog, type WebsiteCatalogPage, type WebsiteCatalogProduct } from "../website-catalog";
import { currentWorkspaceContext, withWorkspaceContext } from "../workspace-context";
import { workspaceIdSchema } from "../workspaces";
import { readProductLibraryImage } from "./product-media";
import { getPublicWebsite, workspaceWebsitePath } from "./public-website";

const productImageSkuPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const libraryImageExtension = /^(?:jpg|png|webp|gif|avif|bmp)$/i;
const rasterTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]);
const catalogPageSize = 24;
const catalogFields = "sku,name,material,diameter,weight,color,image_url";
type CatalogRow = { sku: string; name: string; material: string | null; diameter: string | null; weight: string | null; color: string | null; image_url: string | null };

/** The product table contains workspace-wide entries. Do not merge private user overrides or inventory. */
function websiteProducts(workspaceId: string, fields: string) {
  return createSupabaseAdmin().from("products").select(fields)
    .eq("workspace_id", workspaceId).eq("active", true)
    .not("sku", "ilike", "SAMPLE-%").not("name", "ilike", "[sample]%");
}

async function catalogScope(workspaceId: string, preview: boolean) {
  if (preview) {
    const viewer = currentWorkspaceContext();
    if (!viewer?.userId || viewer.workspaceId !== workspaceId || !await workspaceHasFeature(workspaceId, "website")) return null;
    const id = workspaceIdSchema.safeParse(workspaceId === "legacy" ? (await workspaceWebsitePath(workspaceId))?.slice("/website/".length) : workspaceId);
    return id.success ? { workspaceId: id.data, userId: viewer.userId } : null;
  }
  if (!workspaceIdSchema.safeParse(workspaceId).success) return null;
  const design = await getPublicWebsite(workspaceId);
  return design?.website?.pages.some(page => page.enabled && page.sections.some(websiteSectionUsesCatalog)) ? { workspaceId } : null;
}

function isLibraryRasterImage(source: string) {
  const library = productLibraryMediaPattern.exec(source);
  return Boolean(library && libraryImageExtension.test(library[2]));
}

export function websiteProductSegment(sku: string) {
  if (!sku.trim() || sku.length > 200 || /[\u0000-\u001f\u007f]/u.test(sku)) return undefined;
  return `~${Buffer.from(sku, "utf8").toString("base64url")}`;
}

function productSkuFromSegment(segment: string) {
  if (!websiteProductSegmentPattern.test(segment)) return undefined;
  const sku = Buffer.from(segment.slice(1), "base64url").toString("utf8");
  return websiteProductSegment(sku) === segment ? sku : undefined;
}

function imageSkuSegment(sku: string) {
  return productImageSkuPattern.test(sku) ? sku : websiteProductSegment(sku);
}

function imageSkuFromSegment(segment: string) {
  if (productImageSkuPattern.test(segment)) return segment;
  const sku = productSkuFromSegment(segment);
  return sku && !productImageSkuPattern.test(sku) ? sku : undefined;
}

function catalogImageUrl(source: string, workspaceId: string, sku: string, previewUserId?: string) {
  const personal = privateProductImagePattern.exec(source);
  if (personal) return personal[1] === previewUserId ? source : "";
  if (isLibraryRasterImage(source)) {
    const segment = imageSkuSegment(sku);
    return segment ? `/api/customer/website-product-image/${workspaceId}/${segment}/image${previewUserId ? "?preview=1" : ""}` : "";
  }
  if (!validProductImage(source)) return "";
  if (/^\/(?:quotation-2610\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:jpg|png|webp)|catalog-default-product\.jpg)$/i.test(source)) return source;
  try {
    const url = new URL(source);
    const path = decodeURIComponent(url.pathname);
    if (url.protocol !== "https:" || url.username || url.password || /\/storage\/v1\/object\/sign\//i.test(path)
      || privateProductImagePattern.test(path) || productLibraryMediaPattern.test(path)
      || [...url.searchParams.keys()].some(key => /^(?:token|access_token|signature|x-amz-signature|x-goog-signature)$/i.test(key))) return "";
    return url.href;
  } catch { return ""; }
}

function publicSpec(value: string | null, max: number) {
  const content = value?.trim().slice(0, max) || "";
  return /^(?:not specified|[-–—])$/i.test(content) ? "" : content;
}

function projectProduct(row: CatalogRow, workspaceId: string, previewUserId?: string): WebsiteCatalogProduct {
  const colors = (row.color || "").split(",").map(color => publicSpec(color, 80)).filter(Boolean);
  return {
    sku: row.sku, segment: websiteProductSegment(row.sku), name: row.name.trim().slice(0, 160),
    material: publicSpec(row.material, 100), diameter: publicSpec(row.diameter, 50), weight: publicSpec(row.weight, 50),
    colors: [...new Set(colors)].slice(0, 100), imageUrl: catalogImageUrl(row.image_url || "", workspaceId, row.sku, previewUserId),
  };
}

export async function hasWebsiteCatalogProduct(workspaceId: string, sku: string) {
  const scope = await catalogScope(workspaceId, true);
  if (!scope || !websiteProductSegment(sku)) return false;
  return withWorkspaceContext(scope.workspaceId, async () => {
    const { data, error } = await websiteProducts(scope.workspaceId, "sku").eq("sku", sku).maybeSingle();
    if (error) throw new Error("Unable to verify this website product.", { cause: error });
    return Boolean(data);
  }, scope.userId);
}

export async function readWebsiteCatalog(workspaceId: string, options: { preview?: true; page?: number; query?: string; skuOnly?: boolean } = {}): Promise<WebsiteCatalogPage> {
  const preview = options.preview === true;
  const requestedPage = options.page ?? 1;
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 100_000 ? requestedPage : 1;
  const emptyPage = { products: [], page, hasNextPage: false };
  const scope = await catalogScope(workspaceId, preview);
  if (!scope) return emptyPage;
  return withWorkspaceContext(scope.workspaceId, async () => {
    const offset = (page - 1) * catalogPageSize;
    const products = websiteProducts(scope.workspaceId, catalogFields);
    const query = websiteCatalogSearch(options.query);
    if (query) {
      const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      if (options.skuOnly) {
        products.ilike("sku", pattern);
      } else {
        // A PostgREST logic expression needs quoted values in addition to escaped SQL wildcards.
        const filter = JSON.stringify(pattern);
        products.or(`name.ilike.${filter},sku.ilike.${filter},material.ilike.${filter}`);
      }
    }
    const { data, error } = await products
      .order("sheet_updated_at", { ascending: false, nullsFirst: false }).order("sku").range(offset, offset + catalogPageSize);
    if (error?.code === "PGRST103") return emptyPage;
    if (error) throw new Error("Unable to load website products.", { cause: error });
    const rows = (data ?? []) as unknown as CatalogRow[];
    return { page, products: rows.slice(0, catalogPageSize).map(row => projectProduct(row, scope.workspaceId, scope.userId)), hasNextPage: rows.length > catalogPageSize };
  }, scope.userId);
}

/** Product pages and metadata share this publication-scoped lookup per request. */
export const readWebsiteCatalogProduct = cache(async (workspaceId: string, segment: string): Promise<WebsiteCatalogProduct | null> => {
  const sku = productSkuFromSegment(segment);
  if (!sku) return null;
  const scope = await catalogScope(workspaceId, false);
  if (!scope) return null;
  return withWorkspaceContext(scope.workspaceId, async () => {
    const { data, error } = await websiteProducts(scope.workspaceId, catalogFields).eq("sku", sku).maybeSingle();
    if (error) throw new Error("Unable to load this website product.", { cause: error });
    return data ? projectProduct(data as unknown as CatalogRow, scope.workspaceId) : null;
  });
});

export async function readWebsiteCatalogImage(workspaceId: string, segment: string, preview = false) {
  const sku = imageSkuFromSegment(segment);
  if (!sku) return null;
  const scope = await catalogScope(workspaceId, preview);
  if (!scope) return null;
  return withWorkspaceContext(scope.workspaceId, async () => {
    const { data, error } = await websiteProducts(scope.workspaceId, "image_url").eq("sku", sku).maybeSingle();
    const row = data as unknown as Pick<CatalogRow, "image_url"> | null;
    if (error || !row?.image_url || !isLibraryRasterImage(row.image_url)) return null;
    // The library reader also validates that the shared file belongs to this workspace.
    const file = await readProductLibraryImage(row.image_url);
    if (!file || !file.size || file.size > 10_000_000) return null;
    const bytes = await file.arrayBuffer();
    const contentType = detectEmailFileType(new Uint8Array(bytes));
    return contentType && rasterTypes.has(contentType) ? { bytes, contentType } : null;
  }, scope.userId);
}
