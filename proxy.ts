import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import { NextResponse } from "next/server";
import { isAiPartnerVideoPath } from "@/lib/ai/chat-partner-media";
import { isPlatformHost, portalRequestHost } from "@/lib/portal-domains";
import { isWebsiteAccountRoute, isWebsiteRoute } from "@/lib/portal-website-routes";
import { findPortalDomain } from "@/lib/data/portal-domain-routing";
import { isMarketingHost, MARKETING_APP_ORIGIN, MARKETING_ORIGIN, WINDOWS_DOWNLOAD_PATH } from "@/lib/marketing";
import { websiteRedirectSource } from "@/lib/website-redirects";

const websiteHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const customerHeaders = { ...websiteHeaders, "X-Robots-Tag": "noindex, nofollow" };

async function websiteCrawlerFile(request: NextRequest, pathname: "/robots.txt" | "/sitemap.xml", workspaceId: string, origin: string) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse(null, { status: 405, headers: { ...customerHeaders, Allow: "GET, HEAD" } });
  }
  const head = request.method === "HEAD";
  if (pathname === "/robots.txt") {
    const body = `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;
    return new NextResponse(head ? null : body, { headers: { ...websiteHeaders, "Content-Type": "text/plain; charset=utf-8" } });
  }
  try {
    const [{ getPublicWebsite }, { websiteSitemapXml }] = await Promise.all([
      import("@/lib/data/public-website"), import("@/lib/website-sitemap"),
    ]);
    const design = await getPublicWebsite(workspaceId);
    if (!design) return new NextResponse(head ? null : "Page not found.", { status: 404, headers: customerHeaders });
    return new NextResponse(head ? null : websiteSitemapXml(origin, design), { headers: { ...websiteHeaders, "Content-Type": "application/xml; charset=utf-8" } });
  } catch {
    return new NextResponse(head ? null : "This portal is temporarily unavailable.", { status: 503, headers: customerHeaders });
  }
}

async function websiteRedirect(request: NextRequest, workspaceId: string, path: string, basePath = "") {
  if (request.method !== "GET" && request.method !== "HEAD") return undefined;
  const source = websiteRedirectSource(path);
  if (!source) return undefined;
  try {
    const { readPublishedWebsiteRedirect } = await import("@/lib/data/public-website");
    const destination = await readPublishedWebsiteRedirect(workspaceId, source);
    if (!destination) return undefined;
    const target = new URL(destination, request.nextUrl);
    if (destination.startsWith("/")) {
      if (basePath) target.pathname = `${basePath}${target.pathname === "/" ? "" : target.pathname}`;
    } else {
      const host = portalRequestHost(target.host);
      if (isPlatformHost(host) || await findPortalDomain(host)) return undefined;
    }
    return NextResponse.redirect(target, { status: 308, headers: basePath ? customerHeaders : websiteHeaders });
  } catch {
    // A failed redirect lookup leaves ordinary website routing available.
  }
}

export async function proxy(request: NextRequest) {
  const hostname = portalRequestHost(request.headers.get("host") || request.nextUrl.host);
  if (request.nextUrl.pathname === WINDOWS_DOWNLOAD_PATH && hostname !== "newai.xin" && isPlatformHost(hostname)) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new NextResponse(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    return NextResponse.next({ headers: {
      "Content-Disposition": 'attachment; filename="NewAI-Setup.exe"',
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    } });
  }
  const pricing = /^\/pricing\/?$/.test(request.nextUrl.pathname);
  const pricingPreview = /^\/marketing\/pricing\/?$/.test(request.nextUrl.pathname);
  const demoAsset = /^\/marketing\/crm-demo\/(?:home|email|workflow|orders)\.html$/.test(request.nextUrl.pathname)
    || /^\/marketing\/crm-demo\/assets\/[a-zA-Z0-9_.-]+\.(?:css|woff2?|ttf|otf|png|svg)$/.test(request.nextUrl.pathname);
  if ((isMarketingHost(hostname) || isPlatformHost(hostname)) && demoAsset) {
    return NextResponse.next({ headers: { "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-same-origin", "X-Robots-Tag": "noindex, nofollow" } });
  }
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname) && process.env.NODE_ENV === "development" && request.nextUrl.pathname === "/marketing/demo-source") {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-newai-marketing", "1");
    return NextResponse.next({ request: { headers: requestHeaders }, headers: { "X-Robots-Tag": "noindex, nofollow" } });
  }
  // The public brand site never reads staff sessions or customer records.
  if (isMarketingHost(hostname)) {
    if (hostname === "newai.xin") return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, MARKETING_ORIGIN), 308);
    if (request.nextUrl.pathname === "/robots.txt") return new NextResponse(`User-agent: *\nAllow: /$\nAllow: /pricing$\nDisallow: /marketing\nSitemap: ${MARKETING_ORIGIN}/sitemap.xml\n`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    if (request.nextUrl.pathname === "/sitemap.xml") return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${MARKETING_ORIGIN}/</loc></url><url><loc>${MARKETING_ORIGIN}/pricing</loc></url></urlset>`, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
    if (request.nextUrl.pathname === "/marketing" || request.nextUrl.pathname === "/marketing/") return NextResponse.redirect(new URL("/" + request.nextUrl.search, MARKETING_ORIGIN), 308);
    if (pricingPreview) return NextResponse.redirect(new URL("/pricing" + request.nextUrl.search, MARKETING_ORIGIN), 308);
    if (request.nextUrl.pathname === "/" || pricing) {
      const url = request.nextUrl.clone();
      url.pathname = pricing ? "/marketing/pricing" : "/marketing";
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set("x-newai-marketing", "1");
      return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    }
    if (["/login", "/signup", "/privacy", "/terms", "/data-deletion"].includes(request.nextUrl.pathname)) {
      return NextResponse.redirect(new URL(request.nextUrl.pathname + request.nextUrl.search, MARKETING_APP_ORIGIN), 307);
    }
    return new NextResponse("Page not found.", { status: 404, headers: { "X-Robots-Tag": "noindex", "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (isPlatformHost(hostname) && (pricing || pricingPreview || request.nextUrl.pathname === "/marketing" || request.nextUrl.pathname === "/marketing/")) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-newai-marketing", "1");
    if (pricing) {
      const url = request.nextUrl.clone();
      url.pathname = "/marketing/pricing";
      return NextResponse.rewrite(url, { request: { headers: requestHeaders }, headers: { "X-Robots-Tag": "noindex, follow" } });
    }
    if (pricingPreview) return NextResponse.next({ request: { headers: requestHeaders }, headers: { "X-Robots-Tag": "noindex, follow" } });
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  request.headers.delete("x-newai-marketing");
  if (!isPlatformHost(hostname)) {
    let domain;
    try { domain = await findPortalDomain(hostname); }
    catch { return new NextResponse("This portal is temporarily unavailable.", { status: 503, headers: customerHeaders }); }
    if (!domain || domain.status !== "connected") return new NextResponse("This portal domain is not connected.", { status: 404, headers: customerHeaders });
    const { pathname } = request.nextUrl;
    if (pathname.startsWith("/customer/legacy/")) return new NextResponse("Page not found.", { status: 404, headers: customerHeaders });
    if (pathname === "/robots.txt" || pathname === "/sitemap.xml") {
      return websiteCrawlerFile(request, pathname, domain.workspace_id, `https://${hostname}`);
    }
    const redirect = await websiteRedirect(request, domain.workspace_id, pathname);
    if (redirect) return redirect;
    const route = pathname.slice(1);
    if (pathname === "/" || (route !== "home" && isWebsiteRoute(route))) {
      const url = request.nextUrl.clone();
      url.pathname = `/customer/domain${route ? pathname : ""}`;
      return NextResponse.rewrite(url, { headers: route === "chat" || isWebsiteAccountRoute(route) ? customerHeaders : websiteHeaders });
    }
    if (!pathname.startsWith("/customer/") && !pathname.startsWith("/api/customer/")) return new NextResponse("Page not found.", { status: 404, headers: customerHeaders });
  }
  if (isPlatformHost(hostname)) {
    const hostedWebsite = /^\/website\/([^/]+)(\/.*)$/.exec(request.nextUrl.pathname);
    if (hostedWebsite) {
      const [, workspaceId, path] = hostedWebsite;
      const redirect = await websiteRedirect(request, workspaceId, path, `/website/${workspaceId}`);
      if (redirect) return redirect;
    }
  }
  // The bundled character clips are static media, like their posters in public/.
  if ((request.method === "GET" || request.method === "HEAD") && isAiPartnerVideoPath(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  return updateSession(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|_vercel/insights(?:/|$)|_vercel/speed-insights(?:/|$)|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
