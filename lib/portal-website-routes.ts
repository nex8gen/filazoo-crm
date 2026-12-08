import { websiteProductSegmentPattern } from "./website-catalog.ts";

const websiteBlogSlug = "[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,63}";

export const websiteBlogSlugPattern = new RegExp(`^${websiteBlogSlug}$`);
export const websiteRoutePattern = new RegExp(`^(?:home|account(?:/sign-(?:in|up))?|chat|products|pages/[A-Za-z0-9_-]{1,64}|blog(?:/${websiteBlogSlug})?)$`);

export function isWebsiteAccountRoute(route: string): route is "account" | "account/sign-in" | "account/sign-up" {
  return route === "account" || route === "account/sign-in" || route === "account/sign-up";
}

export function websiteProductRouteSegment(route: string) {
  if (!route.startsWith("products/")) return undefined;
  const segment = route.slice("products/".length);
  return websiteProductSegmentPattern.test(segment) ? segment : undefined;
}

export function isWebsiteRoute(route: string) {
  return websiteRoutePattern.test(route) || Boolean(websiteProductRouteSegment(route));
}

export function websiteRouteFromSegments(segments?: string[]) {
  if (!segments?.length) return "home";
  if (segments.some(segment => segment.includes("/"))) return undefined;
  const route = segments.join("/");
  return isWebsiteRoute(route) ? route : undefined;
}
