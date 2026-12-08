const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const pathPrefix = "/api/customer/website-image";

export const websiteFaviconImageIdSuffix = "-favicon";
export const websiteImagePathPattern = new RegExp(`^${pathPrefix}/(${uuid})/(${uuid}(?:${websiteFaviconImageIdSuffix})?)$`);
export const maxWebsiteImageUploadBytes = 4 * 1024 * 1024;
export const websiteImageUploadTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"] as const;

export function websiteImagePath(workspaceId: string, imageId: string) {
  return `${pathPrefix}/${workspaceId}/${imageId}`;
}

export function websiteImageFile(imageId: string) {
  if (imageId.endsWith(websiteFaviconImageIdSuffix)) {
    return { name: `${imageId.slice(0, -websiteFaviconImageIdSuffix.length)}.png`, contentType: "image/png" };
  }
  return { name: `${imageId}.webp`, contentType: "image/webp" };
}
