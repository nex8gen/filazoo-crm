const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const pathPrefix = "/api/customer/website-image";

export const websiteImagePathPattern = new RegExp(`^${pathPrefix}/(${uuid})/(${uuid})$`);
export const maxWebsiteImageUploadBytes = 4 * 1024 * 1024;
export const websiteImageUploadTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"] as const;

export function websiteImagePath(workspaceId: string, imageId: string) {
  return `${pathPrefix}/${workspaceId}/${imageId}`;
}
