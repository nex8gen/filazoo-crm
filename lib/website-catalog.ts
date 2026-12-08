import type { PortalWebsiteSection } from "./portal-design.ts";

export type WebsiteCatalogProduct = {
  sku: string;
  segment?: string;
  name: string;
  material: string;
  diameter: string;
  weight: string;
  colors: string[];
  imageUrl: string;
};

export type WebsiteCatalogPage = { products: WebsiteCatalogProduct[]; page: number; hasNextPage: boolean };

export const websiteCatalogSearchLimit = 80;

export function websiteCatalogSearch(value?: string | string[]) {
  return typeof value === "string" ? value.slice(0, websiteCatalogSearchLimit).replace(/[\u0000-\u001f\u007f*]/gu, " ").trim() : "";
}

export const websiteProductSegmentPattern = /^~[A-Za-z0-9_-]{1,800}$/;

export function websiteSectionUsesCatalog(section: PortalWebsiteSection) {
  return section.type === "products" && section.enabled
    && (section.style?.desktopVisible !== false || section.style?.mobileVisible !== false);
}
