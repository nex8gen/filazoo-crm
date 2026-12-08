import { safeWebsiteLink } from "./portal-website-blocks.ts";
import { isWebsiteRoute } from "./portal-website-routes.ts";

function hasControlCharacters(value: string) {
  return Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

function localMenuPath(value: string) {
  const pathname = value.split(/[?#]/u, 1)[0];
  if (!pathname.startsWith("/")) {
    if (!isWebsiteRoute(pathname) || /\s/u.test(value)) return undefined;
    const suffix = value.slice(pathname.length);
    return pathname === "home" ? `/${suffix}` : `/${pathname}${suffix}`;
  }
  if (pathname.startsWith("//") || /\s/u.test(value)) return undefined;
  try {
    for (const segment of pathname.slice(1).split("/")) {
      const decoded = decodeURIComponent(segment);
      if (decoded === "." || decoded === ".." || /[/\\]|%[\da-f]{2}/iu.test(decoded) || hasControlCharacters(decoded)) return undefined;
    }
  } catch {
    return undefined;
  }
  return value;
}

function safeMenuLink(value: string) {
  return value.length <= 2000 && value.trim() === value && !value.includes("\\") && !hasControlCharacters(value);
}

export function websiteMenuHref(value: string, basePath = "") {
  if (!safeMenuLink(value)) return undefined;
  const local = localMenuPath(value);
  if (local) {
    const pathname = local.split(/[?#]/u, 1)[0];
    return pathname === "/" ? `${basePath || "/"}${local.slice(1)}` : `${basePath}${local}`;
  }
  return safeWebsiteLink(value);
}

/** Extract the local route while preserving custom URL suffixes in menu links. */
export function websiteMenuRoute(value: string) {
  if (!safeMenuLink(value)) return undefined;
  const local = localMenuPath(value);
  if (!local) return undefined;
  const pathname = decodeURI(local.split(/[?#]/u, 1)[0]);
  const route = pathname.replace(/^\/|\/$/gu, "") || "home";
  return isWebsiteRoute(route) ? route : undefined;
}
