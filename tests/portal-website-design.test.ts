import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { defaultPortalDesign, portalDesignSchema, portalWebsiteRegularPageCount, portalWebsiteRegularPageLimit } from "../lib/portal-design.ts";
import * as website from "../lib/portal-website-design.ts";
import * as websiteBlocks from "../lib/portal-website-blocks.ts";
import * as websitePresentation from "../lib/portal-website-presentation.ts";
import * as websiteRoutes from "../lib/portal-website-routes.ts";
import * as websiteCatalog from "../lib/website-catalog.ts";
import * as websitePageTemplates from "../lib/website-page-templates.ts";
import { websiteFaviconImageIdSuffix, websiteImagePath } from "../lib/website-image.ts";
import type { WebsiteSearchParams } from "../lib/data/website-page-commerce.ts";
import type { WebsiteCatalogPage, WebsiteCatalogProduct } from "../lib/website-catalog.ts";

test("old themes retain private account content and gain independently editable website pages", () => {
  const design = defaultPortalDesign();
  design.heading = "Private account heading";
  const site = website.portalWebsiteDesign(design);
  assert.deepEqual(site.pages.map(page => page.id), ["home", "about", "contact"]);
  assert.equal(design.website, undefined);
  assert.equal(design.heading, "Private account heading");
  assert.equal(portalDesignSchema.safeParse({ ...design, website: site }).success, true);
  assert.equal(website.portalWebsiteHref("home"), "/");
  assert.equal(website.portalWebsiteHref("pages/about"), "/pages/about");
  assert.equal(website.portalWebsiteHref("account"), "/account");
  const publicDesign = website.publicWebsiteDesign(design);
  assert.equal(JSON.stringify(publicDesign).includes("Private account heading"), false);
  assert.equal("sections" in publicDesign, false);
  assert.equal("features" in publicDesign, false);
  design.website = site;
  design.website.pages[1].enabled = false;
  design.website.pages[1].sections[0].body = "Hidden website page content";
  design.website.pages[0].sections[0].enabled = false;
  design.website.pages[0].sections[0].body = "Hidden hero content";
  const publicContent = JSON.stringify(website.publicWebsiteDesign(design));
  assert.equal(publicContent.includes("Hidden website page content"), false);
  assert.equal(publicContent.includes("Hidden hero content"), false);
});

test("storefront templates are added only to the editor and respect saved pages", () => {
  const design = defaultPortalDesign();
  design.website = website.portalWebsiteDesign(design);
  const { pages } = website.portalWebsiteEditorDesign(design);
  const product = pages.find(page => page.id === "product")!;
  const category = pages.find(page => page.id === "category")!;
  assert.deepEqual(pages.slice(-2).map(page => page.id), ["product", "category"]);
  assert.equal(product.enabled, true);
  assert.equal(category.enabled, true);
  assert.ok(product.sections.some(section => section.type === "image"));
  assert.ok(category.sections.some(section => section.type === "products"));
  assert.deepEqual(website.publicWebsiteDesign(design).website?.pages.map(page => page.id), ["home", "about", "contact"]);

  const savedProduct = { ...product, title: "Our custom product", enabled: false };
  design.website.pages.push(savedProduct);
  const editablePages = website.portalWebsiteEditorDesign(design).pages;
  assert.deepEqual(editablePages.filter(page => page.id === "product"), [savedProduct]);
  assert.ok(editablePages.some(page => page.id === "category"));
  design.website.pages.push(category);
  const published = website.publicWebsiteDesign(portalDesignSchema.parse(design));
  assert.deepEqual(published.website?.pages.map(page => page.id), ["home", "about", "contact", "category"]);
});

test("page drafts sanitize content and schedules keep future pages and internal fields out of the public snapshot", () => {
  const design = defaultPortalDesign();
  design.website = website.portalWebsiteDesign(design);
  design.website.pageMetafieldDefinitions = ["custom.internal_note"];
  const release = { id: "release", title: "Release notes", enabled: true, publishAt: "2099-01-01T00:00:00.000Z", sections: [],
    bodyHtml: '<p onclick="ignore()"><strong>Release update</strong></p><script>ignore()</script>', templateId: "wide",
    seoTitle: "Release notes", metafields: { "custom.internal_note": "Internal note" }, updatedAt: "2026-01-01T00:00:00.000Z" } as const;
  design.website.pages.push({ ...release, sections: [] });
  const saved = portalDesignSchema.parse(design);
  const page = saved.website!.pages.find(item => item.id === release.id)!;
  assert.equal(page.bodyHtml, "<p><strong>Release update</strong></p>");
  assert.equal(website.websitePageIsVisible(page, Date.parse(release.publishAt) - 1), false);
  assert.equal(website.websitePageIsVisible(page, Date.parse(release.publishAt)), true);
  assert.equal(website.visibleWebsiteRoute(saved.website!, "pages/release"), false);
  assert.equal(website.publicWebsiteDesign(saved).website?.pages.some(item => item.id === release.id), false);

  page.publishAt = "2026-01-01T00:00:00.000Z";
  const publicSite = website.publicWebsiteDesign(saved).website!;
  const publicPage = publicSite.pages.find(item => item.id === release.id)!;
  assert.equal(publicPage.bodyHtml, page.bodyHtml);
  assert.equal(publicPage.templateId, "wide");
  assert.equal(publicPage.seoTitle, "Release notes");
  assert.equal(publicPage.metafields, undefined);
  assert.equal(publicPage.updatedAt, undefined);
  assert.equal(publicSite.pageMetafieldDefinitions, undefined);
});

test("website appearance uses independent defaults and carries validated settings into the published site", () => {
  const design = defaultPortalDesign();
  assert.deepEqual(website.portalWebsiteAppearance(design), {
    colorScheme: "light", font: "sans", language: "en", background: undefined, color: undefined,
  });

  const appearance = { colorScheme: "dark", font: "serif", language: "zh-CN", background: "#123456", color: "#abcdef" } as const;
  design.website = { ...website.portalWebsiteDesign(design), appearance };
  const saved = portalDesignSchema.parse(design);
  assert.deepEqual(website.portalWebsiteEditorDesign(saved).appearance, appearance);
  assert.deepEqual(website.portalWebsiteAppearance(website.publicWebsiteDesign(saved)), appearance);

  design.website.appearance = { ...appearance, background: "#123", color: "" };
  assert.equal(portalDesignSchema.safeParse(design).success, false);
  assert.equal(website.portalWebsiteAppearance(design).background, undefined);
  assert.equal(website.portalWebsiteAppearance(design).color, undefined);
});

test("website accents preserve readable text colors and adjust mid-tones that need stronger contrast", () => {
  const onAccent = (accent: string) => Reflect.get(websitePresentation.portalWebsitePresentation({ accent }).style, "--website-on-accent");
  assert.equal(onAccent(defaultPortalDesign().accent), "#ffffff");
  assert.equal(onAccent("#7b7b7b"), "#000000");
  assert.equal(onAccent("#efefef"), "#111827");
  assert.equal(onAccent("#163b39"), "#ffffff");
});

test("storefront templates leave the existing website page quota available", () => {
  const design = defaultPortalDesign();
  const websiteDesign = website.portalWebsiteEditorDesign(design);
  const count = portalWebsiteRegularPageCount(websiteDesign.pages);
  for (let index = count; index < portalWebsiteRegularPageLimit; index++) {
    websiteDesign.pages.push({ id: `custom-${index}`, title: `Custom page ${index}`, enabled: true, sections: [] });
  }
  assert.equal(portalDesignSchema.safeParse({ ...design, website: websiteDesign }).success, true);
  websiteDesign.pages = websiteDesign.pages.filter(page => page.id !== "category");
  websiteDesign.pages.push({ id: "over-limit", title: "Over limit", enabled: true, sections: [] });
  assert.equal(portalDesignSchema.safeParse({ ...design, website: websiteDesign }).success, false);
});

test("website validation protects page identities and only permits secure images and internal buttons", () => {
  const design = defaultPortalDesign();
  design.website = website.portalWebsiteDesign(design);
  const valid = () => structuredClone(design);
  for (const imageUrl of ["javascript:alert(1)", "data:image/svg+xml,test", "http://example.com/image.png"]) {
    const input = valid(); input.website!.pages[0].sections[0].imageUrl = imageUrl;
    assert.equal(portalDesignSchema.safeParse(input).success, false);
  }
  for (const change of [
    (input: typeof design) => { input.website!.pages[0].enabled = false; },
    (input: typeof design) => { input.website!.pages[1].id = "home"; },
    (input: typeof design) => { input.website!.pages[1].id = "account"; },
    (input: typeof design) => { input.website!.pages[0].sections[0].buttonPage = "https://example.com"; },
    (input: typeof design) => { input.website!.pages[0].sections[0].height = 99999; },
    (input: typeof design) => { input.website!.pages[0].sections.push(input.website!.pages[0].sections[0]); },
  ]) { const input = valid(); change(input); assert.equal(portalDesignSchema.safeParse(input).success, false); }
});

test("a theme can publish a validated favicon independently of its logo", () => {
  const design = defaultPortalDesign();
  const faviconUrl = websiteImagePath("29ff5b92-60b9-46c6-918c-8d05daa4299f", `843265ed-1c73-4be0-9f87-a47554e087ef${websiteFaviconImageIdSuffix}`);
  assert.equal(website.publicWebsiteDesign(portalDesignSchema.parse(design)).faviconUrl, undefined);
  const saved = portalDesignSchema.parse({ ...design, faviconUrl });
  assert.equal(website.publicWebsiteDesign(saved).faviconUrl, faviconUrl);
  assert.equal(saved.logoUrl, design.logoUrl);
  assert.equal(portalDesignSchema.parse({ ...saved, faviconUrl: "" }).faviconUrl, undefined);
  for (const invalid of ["http://example.com/icon.png", "javascript:alert(1)", "/api/customer/private.png"]) {
    assert.equal(portalDesignSchema.safeParse({ ...saved, faviconUrl: invalid }).success, false);
  }
});

test("website-only header and footer settings preserve local content and hide unpublished links", () => {
  const design = defaultPortalDesign();
  design.announcement = "Account announcement";
  design.footer = "Account footer";
  design.supportEmail = "support@example.com";
  const site = website.portalWebsiteDesign(design);
  site.pages.find(page => page.id === "about")!.enabled = false;
  site.announcement = "";
  site.header = { brandName: "Header brand", logoUrl: "", navigation: [
    { id: "home", label: "Home link", link: "home", enabled: true },
    { id: "hidden-page", label: "Hidden page", link: "pages/about", enabled: true },
    { id: "hidden-link", label: "Hidden link", link: "home", enabled: false },
  ] };
  site.footer = { brandName: "Footer brand", text: "Public footer", supportEmail: "", showNavigation: true, navigation: [
    { id: "contact", label: "Contact link", link: "pages/contact", enabled: true },
  ] };
  const published = website.publicWebsiteDesign(portalDesignSchema.parse({ ...design, website: site }));
  assert.equal(published.website?.announcement, "");
  assert.equal(published.website?.header?.brandName, "Header brand");
  assert.equal(published.website?.header?.logoUrl, "");
  assert.deepEqual(published.website?.header?.navigation?.map(link => link.label), ["Home link"]);
  assert.equal(published.website?.footer?.brandName, "Footer brand");
  assert.equal(published.website?.footer?.text, "Public footer");
  assert.equal(published.website?.footer?.supportEmail, "");
  assert.deepEqual(published.website?.footer?.navigation?.map(link => link.label), ["Contact link"]);
  assert.equal(published.supportEmail, "support@example.com");
  assert.doesNotMatch(JSON.stringify(published), /Account announcement|Account footer|Hidden page|Hidden link/);
  assert.equal(design.announcement, "Account announcement");
  assert.equal(design.footer, "Account footer");
});

test("domain website rendering uses only its own website account and keeps private data out of public pages", async () => {
  let signedIn = false;
  let accountReads = 0;
  let hasWebsite = true;
  let published = true;
  let validPublication = true;
  const mints: [string, string][] = [];
  const product = { sku: "PETG-UNI", segment: "~UEVURy1VTkk", name: "Technical PETG", material: "PETG", diameter: "1.75 mm", weight: "1 kg", colors: [], imageUrl: "" };
  const catalog: WebsiteCatalogPage = { products: [product], page: 2, hasNextPage: false };
  const catalogReads: [string, number, string | undefined, boolean | undefined][] = [];
  const productReads: [string, string][] = [];
  const design = defaultPortalDesign();
  design.heading = "Private account heading";
  design.website = website.portalWebsiteDesign(design);
  design.website.pages[0].sections.push(website.createWebsiteSection("products", "products"));
  const templateId = "product-template-technical";
  design.website.productTemplates = [{ id: templateId, name: "Technical layout", sections: [website.createWebsiteSection("text", "technical-details")] }];
  design.website.productTemplateAssignments = { [product.segment]: templateId };
  design.website.blogPosts = [
    { id: "news", slug: "local-news", title: "Local news", excerpt: "", body: "Website update", enabled: true },
    { id: "hidden", slug: "hidden-news", title: "Hidden news", excerpt: "", body: "Private blog content", enabled: false },
  ];
  const require = createRequire(import.meta.url);
  const deps: Record<string, unknown> = {
    "server-only": {},
    "next/server": { connection: async () => {} },
    "next/headers": { headers: async () => new Headers({ host: "portal.example.com" }), cookies: async () => { throw new Error("Unexpected direct cookie read"); } },
    "next/navigation": { notFound: () => { throw new Error("not-found"); } },
    "@/lib/data/portal-domain-routing": { findPortalDomain: async () => ({ workspace_id: "tenant-a", status: "connected" }) },
    "@/lib/billing/feature-access": { workspaceHasFeature: async (id: string, feature: string) => { assert.equal(id, "tenant-a"); assert.equal(feature, "website"); return hasWebsite; } },
    "@/lib/data/public-website": {
      readPublicWebsitePublication: async (id: string) => {
        if (id !== "tenant-a") return { status: "unavailable" };
        if (!published) return { status: "unpublished" };
        if (!hasWebsite || !validPublication) return { status: "unavailable" };
        return { status: "published", design: website.publicWebsiteDesign(design), productTemplateAssignments: design.website?.productTemplateAssignments };
      },
    },
    "@/lib/data/website-catalog": {
      readWebsiteCatalog: async (id: string, options: { page: number; query?: string; skuOnly?: boolean }) => {
        catalogReads.push([id, options.page, options.query, options.skuOnly]);
        if (options.query === "catalog error") throw new Error("catalog temporarily unavailable");
        return catalog;
      },
      readWebsiteCatalogProduct: async (id: string, segment: string) => { productReads.push([id, segment]); return segment === product.segment ? product : null; },
    },
    "@/lib/data/website-customer-account": { readWebsiteCustomerAccount: async (id: string) => {
      assert.equal(id, "tenant-a");
      accountReads++;
      return signedIn ? { id: "customer", email: "customer@example.test" } : null;
    } },
    "@/lib/portal-design": { defaultPortalDesign },
    "@/lib/portal-domains": { portalRequestHost: (host: string) => host },
    "@/lib/portal-website-design": website,
    "@/lib/portal-website-blocks": websiteBlocks,
    "@/lib/website-catalog": websiteCatalog,
    "@/lib/website-page-templates": websitePageTemplates,
    "@/lib/portal-website-routes": websiteRoutes,
    "@/lib/portal-website-presentation": websitePresentation,
    "@/components/portal-website": { PortalWebsite: "website" },
    "@/components/website-account-page": { WebsiteAccountPage: "account" },
    "@/lib/website-performance-token": { mintWebsitePerformanceToken: (workspaceId: string, hostname: string) => { mints.push([workspaceId, hostname]); return "signed"; } },
    "@/components/website-performance-reporter": { WebsitePerformanceReporter: "website-performance" },
  };
  type Website = { type: string; props: { design: unknown; accountSignedIn?: boolean; catalog?: WebsiteCatalogPage; product?: WebsiteCatalogProduct; productTemplateId?: string; catalogSearch?: string; catalogSkuOnly?: boolean; catalogUnavailable?: boolean; catalogReturn?: string; quoteProduct?: WebsiteCatalogProduct } };
  type Reporter = { type: string; props: { token: string } };
  type WebsiteRender = Promise<{ type: string; props: { children: [Website, Reporter | null]; workspaceId?: string; page?: string } }>;
  function load<T>(path: string) {
    const exports = {} as T;
    const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    vm.runInNewContext(code, { exports, Date, URLSearchParams, require: (name: string) => deps[name] ?? require(name) });
    return exports;
  }
  deps["@/lib/data/website-page-commerce"] = load("lib/data/website-page-commerce.ts");
  const { PortalDomainPage } = load<{ PortalDomainPage: (props: { page?: string; searchParams?: Promise<WebsiteSearchParams> }) => WebsiteRender }>("components/portal-domain-page.tsx");
  for (const page of ["home", "pages/about", "pages/contact", "blog", "blog/local-news", "chat"]) {
    const [publicWebsite, reporter] = (await PortalDomainPage({ page, searchParams: Promise.resolve({ productsPage: "2", q: "ignored", sku: "1", quote: product.segment }) })).props.children;
    assert.doesNotMatch(JSON.stringify(publicWebsite.props.design), /Private account heading|Private blog content/);
    assert.equal(publicWebsite.props.accountSignedIn, false);
    if (page === "home") assert.deepEqual(publicWebsite.props.catalog, catalog);
    assert.equal(publicWebsite.props.catalogSearch, undefined);
    assert.equal(publicWebsite.props.catalogSkuOnly, undefined);
    assert.equal(publicWebsite.props.quoteProduct, page === "pages/contact" ? product : undefined);
    assert.equal(reporter?.type, "website-performance"); assert.equal(reporter?.props.token, "signed");
  }
  signedIn = true;
  const listing = await PortalDomainPage({ page: "products", searchParams: Promise.resolve({ productsPage: "2", q: "  PETG  ", sku: "1" }) });
  assert.equal(listing.props.children[0].props.accountSignedIn, true);
  assert.doesNotMatch(JSON.stringify(listing.props.children[0].props), /customer@example\.test/);
  assert.equal(listing.props.children[0].props.catalog, catalog);
  assert.equal(listing.props.children[0].props.catalogSearch, "PETG");
  assert.equal(listing.props.children[0].props.catalogSkuOnly, true);
  const unavailable = await PortalDomainPage({ page: "products", searchParams: Promise.resolve({ q: "catalog error", sku: ["1", "0"] }) });
  assert.equal(unavailable.props.children[0].props.catalogUnavailable, true);
  assert.equal(unavailable.props.children[0].props.catalogSkuOnly, undefined);
  const detail = await PortalDomainPage({ page: `products/${product.segment}`, searchParams: Promise.resolve({ from: "products", section: "products", q: "PETG", sku: "1", productsPage: "2" }) });
  assert.equal(detail.props.children[0].props.product, product);
  assert.equal(detail.props.children[0].props.catalog, undefined);
  assert.equal(detail.props.children[0].props.catalogReturn, "/products?q=PETG&sku=1&productsPage=2#section-products");
  assert.equal(detail.props.children[0].props.productTemplateId, templateId);
  await assert.rejects(PortalDomainPage({ page: "products/~bWlzc2luZw" }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: "blog/hidden-news" }), /not-found/);
  published = false;
  const [fallbackWebsite, reporter] = (await PortalDomainPage({ page: "home" })).props.children;
  assert.equal(fallbackWebsite.type, "website"); assert.equal(reporter, null);
  assert.equal(fallbackWebsite.props.accountSignedIn, false);
  await assert.rejects(PortalDomainPage({ page: "products" }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: `products/${product.segment}` }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: "blog" }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: "account/sign-up" }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: "chat" }), /not-found/);
  hasWebsite = false;
  await assert.rejects(PortalDomainPage({ page: "home" }), /not-found/);
  hasWebsite = true;
  published = true;
  validPublication = false;
  await assert.rejects(PortalDomainPage({ page: "home" }), /not-found/);
  validPublication = true;
  await assert.rejects(PortalDomainPage({ page: "pages/missing" }), /not-found/);
  for (const page of ["account", "account/sign-in", "account/sign-up"]) {
    const account = await PortalDomainPage({ page });
    assert.equal(account.type, "account");
    assert.equal(account.props.workspaceId, "tenant-a");
    assert.equal(account.props.page, page);
  }
  assert.equal(accountReads, 9);
  design.website = website.portalWebsiteDesign(design);
  design.website.pages.find(page => page.id === "about")!.enabled = false;
  await assert.rejects(PortalDomainPage({ page: "pages/about" }), /not-found/);
  hasWebsite = false;
  await assert.rejects(PortalDomainPage({ page: "home" }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: "pages/contact" }), /not-found/);
  await assert.rejects(PortalDomainPage({ page: "account" }), /not-found/);
  assert.deepEqual(mints, Array.from({ length: 9 }, () => ["tenant-a", "portal.example.com"]));
  assert.deepEqual(catalogReads, [["tenant-a", 2, undefined, undefined], ["tenant-a", 2, "PETG", true], ["tenant-a", 1, "catalog error", undefined]]);
  assert.deepEqual(productReads, [["tenant-a", product.segment], ["tenant-a", product.segment], ["tenant-a", "~bWlzc2luZw"]]);

  hasWebsite = true;
  const { PublicWebsitePage } = load<{ PublicWebsitePage: (props: { params: Promise<{ workspaceId: string; page: string[] }>; searchParams?: Promise<WebsiteSearchParams> }) => WebsiteRender }>("components/public-website-page.tsx");
  const platform = (page: string[], searchParams?: WebsiteSearchParams, workspaceId = "tenant-a") => PublicWebsitePage({ params: Promise.resolve({ workspaceId, page }), searchParams: Promise.resolve(searchParams ?? {}) });
  const platformCatalog = await platform(["products"], { q: "PETG" });
  assert.equal(platformCatalog.props.children[0].props.catalogSearch, "PETG");
  const platformDetail = await platform(["products", product.segment], { from: "home", section: "other", productsPage: "2", q: "ignored", sku: "1" });
  assert.equal(platformDetail.props.children[0].props.catalogReturn, "/website/tenant-a?productsPage=2");
  const invalidOrigin = await platform(["products", product.segment], { from: "https://other.example/products", section: "products" });
  assert.equal(invalidOrigin.props.children[0].props.catalogReturn, undefined);
  design.website.pages.find(page => page.id === "about")!.sections.push(website.createWebsiteSection("products", "hidden-products"));
  const hiddenOrigin = await platform(["products", product.segment], { from: "pages/about", section: "hidden-products" });
  assert.equal(hiddenOrigin.props.children[0].props.catalogReturn, undefined);
  const quoteReads = productReads.length;
  const invalidQuote = await platform(["pages", "contact"], { quote: [product.segment, "other"] });
  assert.equal(invalidQuote.props.children[0].props.quoteProduct, undefined);
  assert.equal(productReads.length, quoteReads);
  await assert.rejects(platform(["products"], { q: "PETG" }, "tenant-b"), /not-found/);
  design.website.pages.find(page => page.id === "contact")!.enabled = false;
  const homeQuote = await platform([], { quote: product.segment, productsPage: "2" });
  assert.equal(homeQuote.props.children[0].props.quoteProduct, product);
  assert.equal(homeQuote.props.children[0].props.catalog, catalog);
  design.website.pages.find(page => page.id === "home")!.sections.find(section => section.id === "products")!.enabled = false;
  await assert.rejects(platform(["products"], { q: "PETG" }), /not-found/);
});

test("custom website domains bypass the staff shell even when their visible URL is the home page", async () => {
  const require = createRequire(import.meta.url);
  let hostname = "portal.example.com";
  const dependencies: Record<string, unknown> = {
    "next/headers": { headers: async () => new Headers({ host: hostname }) },
    "@/lib/portal-domains": { portalRequestHost: (host: string) => host, isPlatformHost: (host: string) => ["localhost", "crm.filazoosupply.com"].includes(host) },
    "@/components/account-preferences": { AccountPreferences: "preferences" },
    "@/components/app-shell": { AppShell: "staff-shell" },
    "@/components/user-menu": { UserMenu: "staff-user-menu" },
  };
  const exports = {} as { WorkspaceSurface: (props: { children: string }) => Promise<string | { type: string }> };
  const code = ts.transpileModule(readFileSync("components/workspace-surface.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, require: (name: string) => dependencies[name] ?? require(name) });
  assert.equal(await exports.WorkspaceSurface({ children: "public website" }), "public website");
  hostname = "crm.filazoosupply.com";
  assert.equal((await exports.WorkspaceSurface({ children: "CRM page" }) as { type: string }).type, "preferences");
});
