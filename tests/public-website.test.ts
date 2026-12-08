import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { workspaceIdSchema } from "../lib/workspaces.ts";
import { currentWorkspaceContext, withWorkspaceContext } from "../lib/workspace-context.ts";
import * as designTools from "../lib/portal-design.ts";
import * as websiteTools from "../lib/portal-website-design.ts";
import * as websiteBlocks from "../lib/portal-website-blocks.ts";
import * as websitePresentation from "../lib/portal-website-presentation.ts";
import * as websiteRoutes from "../lib/portal-website-routes.ts";
import { isStandaloneRoute } from "../lib/standalone-routes.ts";
import * as catalogTools from "../lib/website-catalog.ts";
import type { WebsiteCatalogPage, WebsiteCatalogProduct } from "../lib/website-catalog.ts";
import { variantSwatch } from "../lib/product-variants.ts";

const require = createRequire(import.meta.url);
const tenantA = "11111111-1111-4111-8111-111111111111";
const tenantB = "22222222-2222-4222-8222-222222222222";
const publicPost = { id: "news", slug: "company-news", title: "Company news", excerpt: "An update for customers", body: "Visit us <this week>", enabled: true };
const hiddenPost = { id: "private", slug: "private-news", title: "Private news", excerpt: "Internal update", body: "HIDDEN BLOG POST", enabled: false };
function load<T>(file: string, dependencies: Record<string, unknown>) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, Headers, URLSearchParams, Date, process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture" } }, require: (name: string) => dependencies[name] ?? require(name) });
  return exports as T;
}

test("public website reader only returns the requested workspace's publication and excludes private data", async () => {
  const a = designTools.defaultPortalDesign("Public A");
  a.heading = "PRIVATE ACCOUNT SETTINGS";
  a.website = websiteTools.portalWebsiteDesign(a);
  a.website.pages[1].enabled = false;
  a.website.pages[1].sections[0].body = "HIDDEN WEBSITE PAGE";
  a.website.blogPosts = [publicPost, hiddenPost];
  a.website.redirects = [
    { id: "about", source: "/old-about", destination: "/pages/contact?via=old#details" },
    { id: "active", source: "/blog/company-news", destination: "/pages/contact" },
  ];
  a.website.navigation = [
    { id: "blog", label: "Blog", link: "blog", enabled: true },
    { id: "news", label: "Company news", link: "blog/company-news", enabled: true },
    { id: "private", label: "Private news", link: "blog/private-news", enabled: true },
    { id: "missing", label: "Missing post", link: "blog/missing", enabled: true },
    { id: "blank", label: "Incomplete menu link", link: "", enabled: true },
  ];
  const records = new Map<string, unknown>([[tenantA, a], [tenantB, designTools.defaultPortalDesign("Public B")]]);
  const availableWorkspaces = new Set([tenantA, tenantB]);
  const reads: string[] = [];
  let fail = false;
  const { getPublicWebsite, readPublicWebsitePublication, workspaceWebsitePath, readPublishedWebsiteRedirect } = load<{
    getPublicWebsite: (id: string) => Promise<websiteTools.PublicWebsiteDesign | null>;
    readPublicWebsitePublication: (id: string) => Promise<{ status: string }>;
    workspaceWebsitePath: (id: string) => Promise<string | undefined>;
    readPublishedWebsiteRedirect: (id: string, path: string) => Promise<string | undefined>;
  }>("lib/data/public-website.ts", {
    "server-only": {}, "../workspaces": { workspaceIdSchema }, "../portal-design": designTools, "../portal-website-design": websiteTools, "../portal-website-routes": websiteRoutes,
    "../billing/feature-access": { workspaceHasFeature: async (id: string, feature: string) => { assert.equal(id, currentWorkspaceContext()?.workspaceId); assert.equal(feature, "website"); return availableWorkspaces.has(id); } },
    "../workspace-context": { withWorkspaceContext },
    "../supabase/control": { createSupabaseControl: () => { throw new Error("Public requests must never read workspace identities"); } },
    "../supabase/admin": { createSupabaseAdmin: () => ({ from: (table: string) => {
      assert.equal(table, "workspace_portal_designs");
      const workspace = currentWorkspaceContext()!.workspaceId;
      let filtered = "";
      const chain = { select: (fields: string) => { assert.equal(fields, "published"); return chain; }, contains: (field: string) => { assert.equal(field, "published"); return chain; }, eq: (key: string, value: unknown) => { if (key === "workspace_id") filtered = String(value); else { assert.equal(key, "singleton"); assert.equal(value, true); } return chain; }, maybeSingle: async () => {
        await Promise.resolve(); assert.equal(filtered, workspace); reads.push(workspace);
        return { data: records.has(workspace) ? { published: records.get(workspace) } : null, error: fail ? { message: "Database unavailable" } : null };
      } };
      return chain;
    } }) },
  });
  const [first, second] = await Promise.all([getPublicWebsite(tenantA), getPublicWebsite(tenantB)]);
  assert.equal(first?.brandName, "Public A"); assert.equal(second?.brandName, "Public B");
  assert.equal(JSON.stringify(first).includes("PRIVATE ACCOUNT SETTINGS"), false);
  assert.equal(JSON.stringify(first).includes("HIDDEN WEBSITE PAGE"), false);
  assert.equal(JSON.stringify(first).includes("HIDDEN BLOG POST"), false);
  assert.deepEqual(first?.website?.blogPosts, [publicPost]);
  assert.deepEqual(first?.website?.navigation?.map(item => item.link), ["blog", "blog/company-news"]);
  assert.equal(second?.website?.blogPosts, undefined);
  assert.equal("sections" in first!, false); assert.equal("features" in first!, false);
  assert.deepEqual(reads.sort(), [tenantA, tenantB]);
  assert.equal(await workspaceWebsitePath(tenantA), `/website/${tenantA}`);
  assert.equal(await getPublicWebsite("invalid"), null); assert.equal(reads.length, 2);
  assert.equal(await readPublishedWebsiteRedirect(tenantA, "/old-about"), "/pages/contact?via=old#details");
  assert.equal(await readPublishedWebsiteRedirect(tenantA, "/blog/company-news"), undefined);
  assert.equal(await readPublishedWebsiteRedirect(tenantB, "/old-about"), undefined);
  availableWorkspaces.delete(tenantA);
  assert.equal(await getPublicWebsite(tenantA), null);
  assert.equal((await getPublicWebsite(tenantB))?.brandName, "Public B");
  availableWorkspaces.add(tenantA);
  assert.equal((await getPublicWebsite(tenantA))?.brandName, "Public A");
  records.set(tenantA, null); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unpublished");
  records.set(tenantA, { invalid: true }); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unavailable");
  assert.equal(await getPublicWebsite(tenantA), null);
  records.set(tenantA, false); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unavailable");
  records.delete(tenantA); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unpublished");
  fail = true; await assert.rejects(getPublicWebsite(tenantB), /Unable to load/);
});

test("public website pages reject unpublished, hidden and invalid pages while account access stays private", async () => {
  const design = designTools.defaultPortalDesign("Public website");
  design.website = websiteTools.portalWebsiteDesign(design);
  design.website.pages[0].sections.push(websiteTools.createWebsiteSection("products", "products"));
  design.website.pages[1].enabled = false;
  design.website.pages[1].sections.push(websiteTools.createWebsiteSection("products", "hidden-products"));
  design.website.blogPosts = [publicPost, hiddenPost];
  const product = { sku: "PLA-UNI", segment: "~UExBLVVOSQ", name: "Technical PLA", material: "PLA", diameter: "1.75 mm", weight: "1 kg", colors: [], imageUrl: "" };
  const catalog: WebsiteCatalogPage = { products: [product], page: 2, hasNextPage: false };
  const catalogReads: [string, number, string | undefined][] = [];
  const productReads: [string, string][] = [];
  let published = true;
  let reads = 0;
  type Element = { type: unknown; props: { basePath?: string; catalog?: WebsiteCatalogPage; catalogReturn?: string; catalogSearch?: string; product?: WebsiteCatalogProduct; quoteProduct?: WebsiteCatalogProduct; token?: string; children?: [Element, Element] } };
  const mints: [string, string][] = [];
  const catalogReader = {
    readWebsiteCatalog: async (id: string, options: { page: number; query?: string }) => { catalogReads.push([id, options.page, options.query]); return catalog; },
    readWebsiteCatalogProduct: async (id: string, segment: string) => { productReads.push([id, segment]); return segment === product.segment ? product : null; },
  };
  const commerce = load<typeof import("../lib/data/website-page-commerce.ts")>("lib/data/website-page-commerce.ts", {
    "server-only": {}, "@/lib/portal-website-design": websiteTools, "@/lib/portal-website-blocks": websiteBlocks,
    "@/lib/website-catalog": catalogTools, "@/lib/data/website-catalog": catalogReader,
  });
  type SearchParams = import("../lib/data/website-page-commerce.ts").WebsiteSearchParams;
  const { PublicWebsitePage } = load<{ PublicWebsitePage: (props: { params: Promise<{ workspaceId: string; page?: string[] }>; searchParams?: Promise<SearchParams> }) => Promise<Element> }>("components/public-website-page.tsx", {
    "next/server": { connection: async () => {} }, "next/navigation": { notFound: () => { throw new Error("not-found"); } },
    "next/headers": { headers: async () => new Headers({ host: "crm.test:443" }) },
    "@/lib/data/public-website": { getPublicWebsite: async (id: string) => { assert.equal(id, tenantA); reads++; return published ? websiteTools.publicWebsiteDesign(design) : null; } },
    "@/lib/data/website-catalog": catalogReader,
    "@/lib/data/website-page-commerce": commerce,
    "@/lib/portal-domains": { portalRequestHost: (host: string) => new URL(`http://${host}`).hostname },
    "@/lib/portal-website-design": websiteTools,
    "@/components/portal-website": { PortalWebsite: "public-website" },
    "@/lib/portal-website-routes": websiteRoutes,
    "@/lib/portal-website-presentation": websitePresentation,
    "@/lib/website-performance-token": { mintWebsitePerformanceToken: (workspaceId: string, hostname: string) => { mints.push([workspaceId, hostname]); return "signed"; } },
    "@/components/website-performance-reporter": { WebsitePerformanceReporter: "website-performance" },
  });
  const visit = (page?: string[], searchParams: SearchParams = {}) => PublicWebsitePage({ params: Promise.resolve({ workspaceId: tenantA, page }), searchParams: Promise.resolve(searchParams) });
  const [home, reporter] = (await visit(undefined, { productsPage: "2" })).props.children!;
  assert.equal(home.type, "public-website"); assert.equal(home.props.basePath, `/website/${tenantA}`);
  assert.deepEqual(home.props.catalog, catalog);
  assert.equal(reporter.type, "website-performance"); assert.equal(reporter.props.token, "signed");
  const [contact, contactReporter] = (await visit(["pages", "contact"], { quote: product.segment })).props.children!;
  assert.equal(contact.props.quoteProduct, product);
  assert.equal(contactReporter.type, "website-performance");
  assert.equal((await visit(["blog"])).props.children?.[0].type, "public-website");
  assert.equal((await visit(["blog", "company-news"])).props.children?.[0].type, "public-website");
  const [products] = (await visit(["products"], { q: "PLA", productsPage: "2" })).props.children!;
  assert.equal(products.props.catalogSearch, "PLA");
  assert.equal(products.props.catalog, catalog);
  const [detail, productReporter] = (await visit(["products", product.segment], { from: "products", section: "products", productsPage: "2", q: "PLA" })).props.children!;
  assert.equal(detail.props.basePath, `/website/${tenantA}`);
  assert.equal(detail.props.product, product);
  assert.equal(detail.props.catalog, undefined);
  assert.equal(detail.props.catalogReturn, `/website/${tenantA}/products?q=PLA&productsPage=2#section-products`);
  assert.equal(productReporter.type, "website-performance");
  await assert.rejects(visit(["products", "~bWlzc2luZw"]), /not-found/);
  await assert.rejects(visit(["blog", "private-news"]), /not-found/);
  await assert.rejects(visit(["blog", "missing"]), /not-found/);
  design.website.blogPosts = [hiddenPost];
  await assert.rejects(visit(["blog"]), /not-found/);
  await assert.rejects(visit(["pages", "about"]), /not-found/);
  await assert.rejects(visit(["pages", "missing"]), /not-found/);
  const before = reads;
  await assert.rejects(visit(["invoices", "anything"]), /not-found/);
  await assert.rejects(visit(["blog", "News"]), /not-found/);
  await assert.rejects(visit(["blog/company-news"]), /not-found/);
  await assert.rejects(visit(["products", "PLA-UNI"]), /not-found/);
  assert.equal(reads, before);
  assert.equal((await visit(["account"])).type, "main");
  published = false;
  await assert.rejects(visit(), /not-found/);
  await assert.rejects(visit(["products", product.segment]), /not-found/);
  assert.deepEqual(mints, Array.from({ length: 6 }, () => [tenantA, "crm.test"]));
  assert.deepEqual(catalogReads, [[tenantA, 2, undefined], [tenantA, 2, "PLA"]]);
  assert.deepEqual(productReads, [[tenantA, product.segment], [tenantA, product.segment], [tenantA, "~bWlzc2luZw"]]);
});

function createWebsiteRenderer() {
  const { createElement } = require("react") as typeof import("react");
  const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
  const { PortalWebsite } = load<typeof import("../components/portal-website.tsx")>("components/portal-website.tsx", {
    "@/lib/portal-website-design": websiteTools,
    "@/lib/portal-website-blocks": websiteBlocks,
    "@/lib/portal-website-presentation": websitePresentation,
    "@/lib/portal-website-routes": websiteRoutes,
    "@/lib/website-catalog": catalogTools,
    "@/lib/product-variants": { variantSwatch },
    "@/components/portal-website-elements": { PortalWebsiteElements: () => null },
    "@/components/portal-website-quote-cart": load("components/portal-website-quote-cart.tsx", { "@/lib/website-catalog": catalogTools }),
    "./portal-website.css": {},
  });
  return (props: React.ComponentProps<typeof PortalWebsite>) => renderToStaticMarkup(createElement(PortalWebsite, props));
}

test("the website blog renders linked posts and escapes article text on platform and custom domains", () => {
  const renderWebsite = createWebsiteRenderer();
  const draft = designTools.defaultPortalDesign("Public website");
  draft.website = { ...websiteTools.portalWebsiteDesign(draft), blogPosts: [publicPost, hiddenPost] };
  const design = websiteTools.publicWebsiteDesign(draft);
  for (const basePath of ["", `/website/${tenantA}`]) {
    const list = renderWebsite({ design, basePath, page: "blog" });
    assert.ok(list.includes(`href="${basePath}/blog/company-news"`));
    assert.match(list, /<h1>Blog<\/h1>/);
    assert.match(list, /An update for customers/);
    assert.doesNotMatch(list, /private-news|Private news|Visit us/);
    const article = renderWebsite({ design, basePath, page: "blog/company-news" });
    assert.ok(article.includes(`href="${basePath}/blog">Back to blog`));
    assert.match(article, /<h1>Company news<\/h1>/);
    assert.match(article, /Visit us &lt;this week&gt;/);
  }
  const draftPreview = renderWebsite({ design: draft, preview: true, page: "blog/private-news" });
  assert.match(draftPreview, /<h1>Private news<\/h1>/);
  assert.match(draftPreview, /HIDDEN BLOG POST/);
});

test("the storefront header shares the theme's branding, CRM search and navigation across public routes", () => {
  const renderWebsite = createWebsiteRenderer();
  const draft = designTools.defaultPortalDesign("Filazoo");
  draft.supportEmail = "sales@example.test";
  draft.website = websiteTools.portalWebsiteDesign(draft);
  draft.website.announcement = "Wholesale filament for production";
  draft.website.header = { logoUrl: "https://example.test/filazoo.png", accountLabel: "Trade account", sticky: true,
    supportPhone: "+1 (555) 555-0123", supportChatUrl: "https://example.test/chat", helpLink: "pages/contact", registrationLink: "https://example.test/trade" };
  draft.website.pages[0].sections.push(websiteTools.createWebsiteSection("products", "catalog"));
  const catalog = { products: [], page: 1, hasNextPage: false };
  for (const basePath of ["", `/website/${tenantA}`]) {
    const design = websiteTools.publicWebsiteDesign(draft);
    const home = renderWebsite({ design, basePath, catalog });
    assert.match(home, /pws-site-header" data-sticky="true".*pws-utility.*Wholesale filament for production.*pws-header-main.*pws-header-search.*pws-header-nav/s);
    assert.ok(home.includes(`action="${basePath}/products"`));
    assert.match(home, /name="q"/);
    assert.match(home, /href="tel:\+15555550123"/);
    assert.match(home, /href="https:\/\/example.test\/chat"/);
    assert.match(home, /href="https:\/\/example.test\/trade"/);
    assert.match(home, /name="sku" value="1"/);
    assert.match(home, /aria-label="Trade account"/);
    assert.ok(home.includes(`href="${basePath}/account">Sign in`));
    assert.ok(home.includes(`href="${basePath}/pages/contact"`));
    assert.match(home, /aria-label="Quote cart \(0\)"/);
    assert.ok(home.includes(`href="${basePath}/products">Products`));
    const products = renderWebsite({ design, basePath, page: "products", catalog, catalogSearch: "PETG", catalogSkuOnly: true });
    assert.match(products, /pws-header-search.*value="PETG"/s);
    assert.equal(products.match(/role="search"/g)?.length, 1);
    assert.ok(products.includes(`href="${basePath}/products?sku=1" aria-label="Clear search"`));
  }

  draft.website.header = { showNavigation: false, showAccount: false };
  const compact = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), catalog });
  assert.match(compact, /pws-header-search/);
  assert.doesNotMatch(compact, /pws-header-nav|href="\/account"/);
  draft.website.header = { enabled: false };
  const hidden = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), page: "products", catalog });
  assert.doesNotMatch(hidden, /pws-site-header|pws-header-search/);
  assert.match(hidden, /pws-catalog-search/);
  draft.website.footer = { showEmail: false };
  draft.website.pages.find(page => page.id === "contact")!.enabled = false;
  delete draft.website.header;
  const homeContact = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), page: "products", catalog, basePath: `/website/${tenantA}` });
  assert.match(homeContact, /pws-utility-links.*href="\/website\/[a-f0-9-]+#section-contact".*Help/s);
  draft.website.pages[0].sections = [];
  const informational = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft) });
  assert.match(informational, /pws-header pws-editable/);
  assert.doesNotMatch(informational, /pws-site-header|role="search"/);
});

test("signed-out public websites bypass staff auth and receive a trusted marker and no-store headers", async () => {
  const { NextRequest, NextResponse } = require("next/server");
  let authReads = 0;
  const { updateSession } = load<{ updateSession: (request: Request) => Promise<Response> }>("lib/supabase/proxy.ts", {
    "next/server": { NextResponse }, "./auth-fetch.ts": { authFetch: () => fetch }, "./auth-error.ts": { isTransientAuthError: () => false },
    "../workspace-session-response.ts": { workspaceSessionUnavailableResponse: () => { throw new Error("unexpected"); } },
    "@supabase/ssr": { createServerClient: () => ({ auth: { getClaims: async () => { authReads++; return { data: { claims: { sub: "staff" } } }; } } }) },
  });
  for (const path of [`/website/${tenantA}`, `/website/${tenantA}/pages/contact`, `/website/${tenantA}/blog`, `/website/${tenantA}/blog/company-news`, `/website/${tenantA}/products/~UExBLTE`]) {
    const response = await updateSession(new NextRequest(`https://crm.test${path}`));
    assert.equal(response.status, 200); assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-middleware-request-x-filazoo-public-website"), "1");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(isStandaloneRoute(path), true);
  }
  assert.equal(authReads, 0);
  const staff = await updateSession(new NextRequest("https://crm.test/companies", { headers: { "x-filazoo-public-website": "1" } }));
  assert.equal(authReads, 1); assert.equal(staff.headers.get("x-middleware-request-x-filazoo-public-website"), null);
  assert.equal(isStandaloneRoute("/website-settings"), false);
});
