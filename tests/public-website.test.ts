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
import * as websitePageContent from "../lib/website-page-content.ts";
import * as websitePageTemplates from "../lib/website-page-templates.ts";
import * as websiteProductTemplates from "../lib/website-product-templates.ts";
import { isStandaloneRoute } from "../lib/standalone-routes.ts";
import * as catalogTools from "../lib/website-catalog.ts";
import type { WebsiteCatalogPage, WebsiteCatalogProduct } from "../lib/website-catalog.ts";
import { variantSwatch } from "../lib/product-variants.ts";

const require = createRequire(import.meta.url);
const tenantA = "11111111-1111-4111-8111-111111111111";
const tenantB = "22222222-2222-4222-8222-222222222222";
const workspaceLogo = "data:image/webp;base64,d29ya3NwYWNl";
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
  a.logoUrl = "https://example.test/theme.png";
  a.website = websiteTools.portalWebsiteDesign(a);
  a.website.header = { logoUrl: "https://example.test/desktop.png", mobileLogoUrl: "https://example.test/mobile.png" };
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
  const logoReads: string[] = [];
  let tenantALogo: string | null = workspaceLogo;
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
    "./workspace-logo": { getWorkspaceLogo: async (id: string) => {
      assert.equal(id, currentWorkspaceContext()?.workspaceId);
      logoReads.push(id);
      return id === tenantA ? tenantALogo : null;
    } },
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
  assert.equal(first?.logoUrl, workspaceLogo);
  assert.equal(first?.website?.header?.logoUrl, undefined);
  assert.equal(first?.website?.header?.mobileLogoUrl, undefined);
  assert.equal(second?.logoUrl, designTools.defaultPortalDesign("Public B").logoUrl);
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
  tenantALogo = null;
  const themeFallback = await getPublicWebsite(tenantA);
  assert.equal(themeFallback?.brandName, "Public A");
  assert.equal(themeFallback?.logoUrl, a.logoUrl);
  assert.equal(themeFallback?.website?.header?.logoUrl, a.website.header.logoUrl);
  assert.equal(themeFallback?.website?.header?.mobileLogoUrl, a.website.header.mobileLogoUrl);
  records.set(tenantA, null); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unpublished");
  records.set(tenantA, { invalid: true }); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unavailable");
  assert.equal(await getPublicWebsite(tenantA), null);
  records.set(tenantA, false); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unavailable");
  records.delete(tenantA); assert.equal((await readPublicWebsitePublication(tenantA)).status, "unpublished");
  fail = true; await assert.rejects(getPublicWebsite(tenantB), /Unable to load/);
  assert.deepEqual(logoReads.sort(), [tenantA, tenantA, tenantB, tenantB]);
});

test("public website pages reject unpublished, hidden and invalid pages while account access stays private", async () => {
  const design = designTools.defaultPortalDesign("Public website");
  design.website = websiteTools.portalWebsiteDesign(design);
  design.website.pages[0].sections.push(websiteTools.createWebsiteSection("products", "products"));
  design.website.pages[1].enabled = false;
  design.website.pages[1].sections.push(websiteTools.createWebsiteSection("products", "hidden-products"));
  design.website.blogPosts = [publicPost, hiddenPost];
  const product = { sku: "PLA-UNI", segment: "~UExBLVVOSQ", name: "Technical PLA", material: "PLA", diameter: "1.75 mm", weight: "1 kg", colors: [], imageUrl: "" };
  const templateId = "product-template-technical";
  design.website.productTemplates = [{ id: templateId, name: "Technical layout", sections: [websiteTools.createWebsiteSection("text", "technical")] }];
  design.website.productTemplateAssignments = { [product.segment]: templateId };
  const catalog: WebsiteCatalogPage = { products: [product], page: 2, hasNextPage: false };
  const catalogReads: [string, number, string | undefined][] = [];
  const productReads: [string, string][] = [];
  let published = true;
  let signedIn = false;
  let reads = 0;
  type Element = { type: unknown; props: { basePath?: string; page?: string; workspaceId?: string; accountSignedIn?: boolean; catalog?: WebsiteCatalogPage; catalogReturn?: string; catalogSearch?: string; product?: WebsiteCatalogProduct; productTemplateId?: string; quoteProduct?: WebsiteCatalogProduct; token?: string; children?: [Element, Element] } };
  const mints: [string, string][] = [];
  const catalogReader = {
    readWebsiteCatalog: async (id: string, options: { page: number; query?: string }) => { catalogReads.push([id, options.page, options.query]); return catalog; },
    readWebsiteCatalogProduct: async (id: string, segment: string) => { productReads.push([id, segment]); return segment === product.segment ? product : null; },
  };
  const commerce = load<typeof import("../lib/data/website-page-commerce.ts")>("lib/data/website-page-commerce.ts", {
    "server-only": {}, "@/lib/portal-website-design": websiteTools, "@/lib/portal-website-blocks": websiteBlocks,
    "@/lib/website-catalog": catalogTools, "@/lib/data/website-catalog": catalogReader, "@/lib/website-page-templates": websitePageTemplates,
  });
  type SearchParams = import("../lib/data/website-page-commerce.ts").WebsiteSearchParams;
  const { PublicWebsitePage } = load<{ PublicWebsitePage: (props: { params: Promise<{ workspaceId: string; page?: string[] }>; searchParams?: Promise<SearchParams> }) => Promise<Element> }>("components/public-website-page.tsx", {
    "next/server": { connection: async () => {} }, "next/navigation": { notFound: () => { throw new Error("not-found"); } },
    "next/headers": { headers: async () => new Headers({ host: "crm.test:443" }) },
    "@/lib/data/public-website": { readPublicWebsitePublication: async (id: string) => {
      assert.equal(id, tenantA); reads++;
      return published ? { status: "published", design: websiteTools.publicWebsiteDesign(design), productTemplateAssignments: design.website?.productTemplateAssignments } : { status: "unpublished" };
    } },
    "@/lib/data/website-catalog": catalogReader,
    "@/lib/data/website-customer-account": { readWebsiteCustomerAccount: async (id: string) => { assert.equal(id, tenantA); return signedIn ? { id: "customer", email: "customer@example.test" } : null; } },
    "@/lib/data/website-page-commerce": commerce,
    "@/lib/portal-domains": { portalRequestHost: (host: string) => new URL(`http://${host}`).hostname },
    "@/lib/portal-website-design": websiteTools,
    "@/components/portal-website": { PortalWebsite: "public-website" },
    "@/components/website-account-page": { WebsiteAccountPage: "website-account" },
    "@/lib/portal-website-routes": websiteRoutes,
    "@/lib/portal-website-presentation": websitePresentation,
    "@/lib/website-performance-token": { mintWebsitePerformanceToken: (workspaceId: string, hostname: string) => { mints.push([workspaceId, hostname]); return "signed"; } },
    "@/components/website-performance-reporter": { WebsitePerformanceReporter: "website-performance" },
  });
  const visit = (page?: string[], searchParams: SearchParams = {}) => PublicWebsitePage({ params: Promise.resolve({ workspaceId: tenantA, page }), searchParams: Promise.resolve(searchParams) });
  const [home, reporter] = (await visit(undefined, { productsPage: "2" })).props.children!;
  assert.equal(home.type, "public-website"); assert.equal(home.props.basePath, `/website/${tenantA}`);
  assert.equal(home.props.accountSignedIn, false);
  assert.deepEqual(home.props.catalog, catalog);
  assert.equal(reporter.type, "website-performance"); assert.equal(reporter.props.token, "signed");
  const [contact, contactReporter] = (await visit(["pages", "contact"], { quote: product.segment })).props.children!;
  assert.equal(contact.props.quoteProduct, product);
  assert.equal(contactReporter.type, "website-performance");
  assert.equal((await visit(["blog"])).props.children?.[0].type, "public-website");
  assert.equal((await visit(["blog", "company-news"])).props.children?.[0].type, "public-website");
  signedIn = true;
  const [products] = (await visit(["products"], { q: "PLA", productsPage: "2" })).props.children!;
  assert.equal(products.props.accountSignedIn, true);
  assert.doesNotMatch(JSON.stringify(products.props), /customer@example\.test/);
  assert.equal(products.props.catalogSearch, "PLA");
  assert.equal(products.props.catalog, catalog);
  const [detail, productReporter] = (await visit(["products", product.segment], { from: "products", section: "products", productsPage: "2", q: "PLA" })).props.children!;
  assert.equal(detail.props.basePath, `/website/${tenantA}`);
  assert.equal(detail.props.product, product);
  assert.equal(detail.props.productTemplateId, templateId);
  assert.doesNotMatch(JSON.stringify(home.props), /productTemplateAssignments|Technical layout/);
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
  for (const page of ["account", "account/sign-in", "account/sign-up", "account/orders", "account/billing", "account/messages", "account/pages/guide"]) {
    const account = await visit(page.split("/"));
    assert.equal(account.type, "website-account");
    assert.equal(account.props.page, page);
    assert.equal(account.props.workspaceId, tenantA);
    assert.equal(account.props.basePath, `/website/${tenantA}`);
  }
  const [chat] = (await visit(["chat"])).props.children!;
  assert.equal(chat.type, "public-website");
  assert.equal(chat.props.workspaceKey, tenantA);
  design.website.header = { ...design.website.header, showChatSupport: false };
  await assert.rejects(visit(["chat"]), /not-found/);
  published = false;
  await assert.rejects(visit(), /not-found/);
  await assert.rejects(visit(["account", "sign-up"]), /not-found/);
  await assert.rejects(visit(["products", product.segment]), /not-found/);
  assert.deepEqual(mints, Array.from({ length: 7 }, () => [tenantA, "crm.test"]));
  assert.deepEqual(catalogReads, [[tenantA, 2, undefined], [tenantA, 2, "PLA"]]);
  assert.deepEqual(productReads, [[tenantA, product.segment], [tenantA, product.segment], [tenantA, "~bWlzc2luZw"]]);
});

test("storefront accounts open published portal pages without any invoice access", async () => {
  const published = designTools.defaultPortalDesign();
  published.website = websiteTools.portalWebsiteDesign(published);
  published.website.pages[0].sections.push(websiteTools.createWebsiteSection("products", "catalog"));
  published.sections.push(
    { id: "guide", type: "content", title: "Customer guide", body: "Published account content", enabled: true },
    { id: "hidden", type: "content", title: "Hidden", body: "Disabled account content", enabled: false },
  );
  const design = websiteTools.publicWebsiteDesign(websiteTools.withWorkspaceWebsiteLogo(published, workspaceLogo));
  const account = { id: "customer", email: "customer@example.test" };
  let signedIn = false;
  let publishedReads = 0;
  const { createElement } = require("react") as typeof import("react");
  const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
  const { WebsiteAccountPage } = load<typeof import("../components/website-account-page.tsx")>("components/website-account-page.tsx", {
    "next/navigation": { redirect: (href: string) => { throw new Error(href); } },
    "@/components/portal-account-entry-preview": { WebsiteAccountCard: ({ design, children }: { design: websiteTools.PublicWebsiteDesign; children: React.ReactNode }) => createElement("main", { "data-logo": design.logoUrl }, children) },
    "@/components/website-account-form": { WebsiteAccountForm: ({ mode }: { mode: string }) => createElement("form", { "data-mode": mode }) },
    "@/components/website-account-dashboard": { WebsiteAccountDashboard: "website-account-dashboard" },
    "@/lib/data/website-customer-account": { readWebsiteCustomerAccount: async (id: string) => { assert.equal(id, tenantA); return signedIn ? account : null; } },
    "@/lib/data/portal-design": {
      findPublishedPortalDesign: async () => { assert.equal(currentWorkspaceContext()?.workspaceId, tenantA); publishedReads++; return published; },
    },
    "@/lib/portal-website-blocks": websiteBlocks,
    "@/lib/portal-website-design": websiteTools,
    "@/lib/portal-website-presentation": websitePresentation,
    "@/lib/portal-website-routes": websiteRoutes,
    "@/lib/workspace-context": { withWorkspaceContext },
  });
  const basePath = `/website/${tenantA}`;
  const visit = (page: websiteRoutes.WebsiteAccountRoute, prefix = basePath) => WebsiteAccountPage({ design, workspaceId: tenantA, basePath: prefix, page });
  for (const page of ["account", "account/orders", "account/billing", "account/messages", "account/pages/guide"] as const) {
    await assert.rejects(visit(page), { message: `${basePath}/account/sign-in` });
  }
  for (const mode of ["sign-in", "sign-up"] as const) {
    const entry = renderToStaticMarkup(await visit(`account/${mode}`));
    assert.ok(entry.includes(`data-mode="${mode}"`));
    assert.ok(entry.includes(`data-logo="${workspaceLogo}"`));
    assert.doesNotMatch(entry, /invoice|secure link/i);
  }
  assert.equal(publishedReads, 0);
  signedIn = true;
  const signedInEntry = renderToStaticMarkup(await visit("account/sign-in"));
  assert.ok(signedInEntry.includes(`href="${basePath}/account">Go to your account`));
  assert.match(signedInEntry, /data-mode="sign-in"/);
  for (const prefix of [basePath, ""]) {
    const dashboard = await visit("account", prefix);
    assert.equal(dashboard.type, "website-account-dashboard");
    assert.equal(dashboard.props.email, account.email);
    assert.equal(dashboard.props.design.logoUrl, workspaceLogo);
    assert.equal(dashboard.props.page, "home");
    assert.equal(dashboard.props.websiteAccount.href, `${prefix}/account`);
    assert.equal(dashboard.props.websiteAccount.catalogHref, `${prefix}/products`);
    assert.equal(dashboard.props.websiteAccount.chatHref, `${prefix}/chat`);
    assert.equal(dashboard.props.design.sections.some((section: { id: string }) => section.id === "guide"), true);
    assert.doesNotMatch(JSON.stringify(dashboard.props), /Disabled account content/);
  }
  const custom = await visit("account/pages/guide");
  assert.equal(custom.props.page, "pages/guide");
  assert.equal(publishedReads, 3);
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
    "@/components/website-chat": { WebsiteChat: ({ workspaceId }: { workspaceId: string }) => createElement("section", { "data-guest-chat": workspaceId }) },
    "@/lib/website-page-content": websitePageContent,
    "@/lib/website-page-templates": websitePageTemplates,
    "@/lib/website-product-templates": websiteProductTemplates,
    "@/components/portal-website-quote-cart": load("components/portal-website-quote-cart.tsx", { "@/lib/website-catalog": catalogTools }),
    "./portal-website.css": {},
  });
  return (props: React.ComponentProps<typeof PortalWebsite>) => renderToStaticMarkup(createElement(PortalWebsite, props));
}

test("product templates change only assigned detail layouts and preserve live product data", () => {
  const renderWebsite = createWebsiteRenderer();
  const draft = designTools.defaultPortalDesign();
  draft.website = websiteTools.portalWebsiteDesign(draft);
  draft.website.pages[0].sections.push(websiteTools.createWebsiteSection("products", "catalog"));
  draft.website.pages.push({ id: "product", title: "Product page", enabled: true, sections: [websiteTools.createWebsiteSection("text", "default-info")] });
  const templateId = "product-template-technical";
  const product = { sku: "PLA", segment: "~UExB", name: "Technical PLA", material: "PLA", diameter: "1.75 mm", weight: "1 kg", colors: [], imageUrl: "" };
  draft.website.productTemplateAssignments = { [product.segment]: templateId };
  draft.website.productTemplates = [
    { id: templateId, name: "Technical layout", sections: [websiteTools.createWebsiteSection("text", "technical-info")] },
    { id: "product-template-private", name: "Unassigned", sections: [websiteTools.createWebsiteSection("text", "private-info")] },
  ];
  const design = websiteTools.publicWebsiteDesign(designTools.portalDesignSchema.parse(draft));
  assert.doesNotMatch(JSON.stringify(design), /private-info|Technical layout|productTemplateAssignments/);
  const page = `products/${product.segment}`;
  const selected = renderWebsite({ design, page, product, productTemplateId: templateId });
  assert.match(selected, /Technical PLA/);
  assert.match(selected, /id="section-technical-info"/);
  assert.doesNotMatch(selected, /id="section-default-info"/);
  const fallback = renderWebsite({ design, page, product, productTemplateId: "product-template-missing" });
  assert.match(fallback, /Technical PLA/);
  assert.match(fallback, /id="section-default-info"/);
  assert.doesNotMatch(fallback, /id="section-technical-info"/);
  assert.match(renderWebsite({ design: draft, page, product, preview: true }), /id="section-technical-info"/);
});

test("assigned page templates render shared sections around each page's own content and stay private when unused", () => {
  const renderWebsite = createWebsiteRenderer();
  const draft = designTools.defaultPortalDesign("Test website");
  const website = websiteTools.portalWebsiteDesign(draft);
  draft.website = website;
  const templateId = "page-template-resource";
  website.pageTemplates = [
    { id: templateId, name: "Resource", layout: "wide", sections: [websiteTools.createWebsiteSection("products", "shared-products")] },
    { id: "page-template-staging", name: "Draft layout", layout: "default", sections: [websiteTools.createWebsiteSection("text", "staging-only")] },
  ];
  for (const page of website.pages.filter(page => page.id !== "home")) {
    page.templateId = templateId;
    page.bodyHtml = `<p>Page text for ${page.id}</p>`;
  }
  assert.equal(websiteTools.websitePageHasCatalog(website, "pages/about"), true);
  const published = websiteTools.publicWebsiteDesign(designTools.portalDesignSchema.parse(draft));
  assert.equal(published.website?.pageTemplates, undefined);
  assert.equal(published.website?.pages[1].sections, published.website?.pages[2].sections);
  assert.doesNotMatch(JSON.stringify(published), /staging-only|Draft layout|page-template-resource/);
  for (const [design, preview] of [[draft, true], [published, false]] as const) {
    const about = renderWebsite({ design, preview, page: "pages/about" });
    const contact = renderWebsite({ design, preview, page: "pages/contact" });
    assert.match(about, /data-layout="wide"/);
    assert.match(about, /id="section-shared-products"/);
    assert.match(contact, /id="section-shared-products"/);
    assert.match(about, /Page text for about/);
    assert.match(contact, /Page text for contact/);
    assert.doesNotMatch(about, /id="section-about"|Page text for contact/);
  }
});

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
    assert.match(home, /pws-site-header" data-sticky="true".*pws-utility.*Wholesale filament for production.*pws-register.*pws-utility-links.*pws-header-main.*pws-header-search.*pws-header-nav/s);
    assert.ok(home.includes(`action="${basePath}/products"`));
    assert.match(home, /name="q"/);
    assert.match(home, /href="tel:\+15555550123"/);
    assert.ok(home.includes(`class="pws-utility-chat" href="${basePath}/chat"`));
    assert.doesNotMatch(home, /https:\/\/example.test\/chat/);
    assert.match(home, /href="https:\/\/example.test\/trade" class="pws-register">Register<\/a>/);
    assert.match(home, /class="pws-utility-help-icon" aria-hidden="true">\?<\/span>Help<\/a>/);
    assert.match(home, /name="sku" value="1"/);
    assert.match(home, /aria-label="Trade account"/);
    assert.ok(home.includes(`href="${basePath}/account/sign-in">Sign in`));
    assert.ok(home.includes(`href="${basePath}/account/sign-up">Sign up`));
    assert.ok(home.includes(`href="${basePath}/pages/contact"`));
    assert.match(home, /aria-label="Quote cart \(0\)"/);
    assert.ok(home.includes(`href="${basePath}/products">Products`));
    const signedInHome = renderWebsite({ design, basePath, catalog, accountSignedIn: true });
    assert.ok(signedInHome.includes(`class="pws-account" href="${basePath}/account" aria-label="Customer account"`));
    assert.doesNotMatch(signedInHome, /account\/sign-(?:in|up)|example\.test\/trade/);
    const products = renderWebsite({ design, basePath, page: "products", catalog, catalogSearch: "PETG", catalogSkuOnly: true });
    assert.match(products, /pws-header-search.*value="PETG"/s);
    assert.equal(products.match(/role="search"/g)?.length, 1);
    assert.ok(products.includes(`href="${basePath}/products?sku=1" aria-label="Clear search"`));
    assert.match(renderWebsite({ design, page: "chat", basePath, workspaceKey: tenantA }), new RegExp(`data-guest-chat="${tenantA}"`));
  }

  draft.website.header = { showNavigation: false, showAccount: false, showChatSupport: false };
  const compact = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), catalog });
  assert.match(compact, /pws-header-search/);
  assert.doesNotMatch(compact, /pws-header-nav|href="\/account\/|pws-utility-chat/);
  const signedInCompact = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), catalog, accountSignedIn: true });
  assert.match(signedInCompact, /class="pws-account" href="\/account"/);
  assert.equal(websiteTools.visibleWebsiteRoute(draft.website, "chat"), false);
  draft.website.header = { enabled: false };
  const hidden = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), page: "products", catalog });
  assert.doesNotMatch(hidden, /pws-site-header|pws-header-search/);
  assert.match(hidden, /pws-catalog-search/);
  draft.website.footer = { showEmail: false };
  draft.website.pages.find(page => page.id === "contact")!.enabled = false;
  delete draft.website.header;
  const homeContact = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft), page: "products", catalog, basePath: `/website/${tenantA}` });
  assert.ok(homeContact.includes(`class="pws-register" href="/website/${tenantA}/account/sign-up">Register`));
  assert.match(homeContact, /pws-utility-links.*href="\/website\/[a-f0-9-]+#section-contact".*Help/s);
  draft.website.pages[0].sections = [];
  const informational = renderWebsite({ design: websiteTools.publicWebsiteDesign(draft) });
  assert.match(informational, /pws-header pws-editable/);
  assert.doesNotMatch(informational, /pws-site-header|role="search"/);
});

test("published storefront headers render both device menus and respect each account action", () => {
  const renderWebsite = createWebsiteRenderer();
  const draft = designTools.defaultPortalDesign();
  const website = websiteTools.portalWebsiteDesign(draft);
  draft.website = website;
  website.pages[0].sections.push(websiteTools.createWebsiteSection("products", "catalog"));
  website.pages.find(page => page.id === "about")!.enabled = false;
  website.menus = [
    { id: "main", name: "Main", handle: "main", items: [{ id: "home", label: "Desktop home", link: "home", enabled: true }] },
    { id: "mobile", name: "Mobile", handle: "mobile", items: [
      { id: "contact", label: "Mobile contact", link: "pages/contact", enabled: true },
      { id: "unpublished", label: "Unpublished mobile page", link: "pages/about", enabled: true },
    ] },
    { id: "unused", name: "Unused menu", handle: "unused", items: [{ id: "home", label: "Unused link", link: "home", enabled: true }] },
  ];
  website.header = {
    logoUrl: "https://example.test/desktop-logo.png", mobileLogoUrl: "https://example.test/mobile-logo.png",
    logoWidth: 180, mobileLogoWidth: 76, menuId: "main", mobileMenuId: "mobile",
    registrationLink: "https://example.test/register", showSignIn: false, showSignUp: true, showSearch: false, showQuoteCart: false,
  };
  const catalog = { products: [], page: 1, hasNextPage: false };
  const publish = () => websiteTools.publicWebsiteDesign(designTools.portalDesignSchema.parse(draft));
  const design = publish();
  assert.doesNotMatch(JSON.stringify(design), /Unused menu|Unused link|Unpublished mobile page/);
  const registrationOnly = renderWebsite({ design, catalog });
  assert.match(registrationOnly, /desktop-logo\.png/);
  assert.match(registrationOnly, /mobile-logo\.png/);
  assert.match(registrationOnly, /Desktop home/);
  assert.match(registrationOnly, /Mobile contact/);
  assert.match(registrationOnly, /href="https:\/\/example.test\/register"/);
  assert.match(registrationOnly, /href="\/account\/sign-up">Sign up/);
  assert.doesNotMatch(registrationOnly, /href="\/account\/sign-in"|pws-header-search|aria-label="Quote cart/);

  const workspaceDesign = websiteTools.withWorkspaceWebsiteLogo(draft, workspaceLogo);
  for (const previewDevice of ["desktop", "mobile"] as const) {
    const preview = renderWebsite({ design: workspaceDesign, catalog, preview: true, previewDevice });
    assert.ok(preview.includes(workspaceLogo));
    assert.doesNotMatch(preview, /(?:desktop|mobile)-logo\.png/);
  }
  const publishedWorkspace = renderWebsite({ design: websiteTools.publicWebsiteDesign(workspaceDesign), catalog });
  assert.ok(publishedWorkspace.includes(workspaceLogo));
  assert.doesNotMatch(publishedWorkspace, /(?:desktop|mobile)-logo\.png/);
  assert.equal(website.header.logoUrl, "https://example.test/desktop-logo.png");
  assert.equal(website.header.mobileLogoUrl, "https://example.test/mobile-logo.png");

  website.header = { ...website.header, showSignIn: true, showSignUp: false, mobileMenuId: undefined };
  const signInOnly = renderWebsite({ design: publish(), catalog });
  assert.match(signInOnly, /href="\/account\/sign-in">Sign in/);
  assert.doesNotMatch(signInOnly, /href="\/account\/sign-up"|href="https:\/\/example.test\/register"|Mobile contact/);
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
