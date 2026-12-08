import { websiteProductSegmentPattern } from "./website-catalog.ts";

const websiteBlogSlug = "[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,63}";
const websitePageId = "[A-Za-z0-9_-]{1,64}";
const websiteAccountRoute = `account(?:/(?:sign-in|sign-up|orders|billing|messages|pages/${websitePageId}))?`;
const websiteAccountRoutePattern = new RegExp(`^${websiteAccountRoute}$`);

type WebsiteAccountSubpage = "orders" | "billing" | "messages" | `pages/${string}`;
export type WebsiteAccountRoute = "account" | "account/sign-in" | "account/sign-up" | `account/${WebsiteAccountSubpage}`;

export const websiteBlogSlugPattern = new RegExp(`^${websiteBlogSlug}$`);
export const websiteRoutePattern = new RegExp(`^(?:home|${websiteAccountRoute}|chat|products|pages/${websitePageId}|blog(?:/${websiteBlogSlug})?)$`);

export function isWebsiteAccountRoute(route: string): route is WebsiteAccountRoute {
  return websiteAccountRoutePattern.test(route);
}

export function websiteAccountPageId(route: WebsiteAccountRoute): "home" | WebsiteAccountSubpage | undefined {
  if (route === "account") return "home";
  if (route === "account/sign-in" || route === "account/sign-up") return undefined;
  return route.slice("account/".length) as WebsiteAccountSubpage;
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
