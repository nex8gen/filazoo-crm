import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as marketing from "../lib/marketing.ts";
import { createWebsiteBlock } from "../lib/portal-website-blocks.ts";
import * as portalDesign from "../lib/portal-design.ts";
import { createPortalTemplate } from "../lib/portal-themes.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";
import * as websiteImages from "../lib/website-image.ts";

function publicationModule(fetcher: typeof fetch, env: Record<string, string> = {}) {
  const exports = {} as typeof import("../lib/website-publication");
  const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/website-publication.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const deps: Record<string, unknown> = { "server-only": {}, "./marketing": marketing, "./portal-design": portalDesign, "./website-image": websiteImages };
  vm.runInNewContext(outputText, { exports, require: (name: string) => deps[name], process: { env }, URL, AbortSignal, fetch: fetcher });
  return exports;
}

const imageUrl = websiteImages.websiteImagePath("29ff5b92-60b9-46c6-918c-8d05daa4299f", "843265ed-1c73-4be0-9f87-a47554e087ef");

function legacyDesign() {
  const design = portalDesign.defaultPortalDesign();
  return { ...design, website: portalWebsiteDesign(design) };
}

test("legacy website content publishes without a network dependency", async () => {
  const { requireProductionWebsiteSupport } = publicationModule(async () => assert.fail("Ordinary designs do not need to check production."));
  const design = legacyDesign();
  design.website!.pages[0].sections[0].imageUrl = "https://example.com/hero.jpg";
  design.website.pages[1].templateId = "wide";
  await requireProductionWebsiteSupport(design);
});

test("managed images and new global fields require the deployed website capability", async () => {
  const requests: string[] = [];
  const capability = publicationModule(async (input, options) => {
    assert.equal(options?.cache, "no-store");
    assert.equal(options?.redirect, "error");
    assert.ok(options?.signal);
    requests.push(String(input));
    return Response.json(capability.websitePublicationCapability);
  }, { VERCEL_PROJECT_PRODUCTION_URL: "filazoo-crm.vercel.app" });
  const design = legacyDesign();
  const section = design.website!.pages[0].sections[0];
  section.blocks = [{ ...createWebsiteBlock("group", "hero-media"), children: [{ ...createWebsiteBlock("image", "hero-picture"), imageUrl }] }];
  await capability.requireProductionWebsiteSupport(design);

  const globalDesign = legacyDesign();
  globalDesign.website!.announcement = "";
  await capability.requireProductionWebsiteSupport(globalDesign);
  assert.deepEqual(requests, Array(2).fill("https://filazoo-crm.vercel.app/api/customer/website-publication-capability"));
});

test("blog content and destinations require a v3 reader while old editors still receive v2", async () => {
  let supportsBlog = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v3");
    return supportsBlog ? handler.GET(new Request(url)) : Response.json(capability.websitePublicationCapability);
  }, { VERCEL_PROJECT_PRODUCTION_URL: "filazoo-crm.vercel.app" });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  const baseUrl = "https://filazoo-crm.vercel.app/api/customer/website-publication-capability";
  const legacy = handler.GET(new Request(baseUrl));
  assert.equal(legacy.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await legacy.json(), { websitePublicationFormat: "workspace-website-design-v2" });

  const design = legacyDesign();
  design.website!.blogPosts = [{ id: "first", slug: "first-post", title: "First post", excerpt: "Some news", body: "Our first article.", enabled: true }];
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsBlog = true;
  await capability.requireProductionWebsiteSupport(design);

  delete design.website!.blogPosts;
  design.website!.navigation = [{ id: "blog", label: "Blog", link: "blog", enabled: true }];
  await capability.requireProductionWebsiteSupport(design);
});

test("managed theme and header logos require a v4 reader while preserving the v3 response", async () => {
  let supportsManagedLogo = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v4");
    return supportsManagedLogo ? handler.GET(new Request(url)) : Response.json(capability.currentWebsitePublicationCapability);
  }, { VERCEL_PROJECT_PRODUCTION_URL: "filazoo-crm.vercel.app" });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  const legacy = handler.GET(new Request("https://filazoo-crm.vercel.app/api/customer/website-publication-capability?format=workspace-website-design-v3"));
  assert.deepEqual(await legacy.json(), { websitePublicationFormat: "workspace-website-design-v3" });

  const design = { ...createPortalTemplate("studio"), website: undefined, logoUrl: imageUrl };
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsManagedLogo = true;
  await capability.requireProductionWebsiteSupport(design);

  const headerDesign = legacyDesign();
  headerDesign.website!.header = { logoUrl: imageUrl };
  await capability.requireProductionWebsiteSupport(headerDesign);
});

test("old deployments and failed capability requests reject the new design", async () => {
  const design = legacyDesign();
  design.website!.pages[0].sections[0].imageUrl = imageUrl;
  const loaders = [
    [() => new Response("<html>not found</html>", { status: 200, headers: { "Content-Type": "text/html" } }), /Unable to verify/],
    [() => Response.json({ websitePublicationFormat: "workspace-website-design-v1" }), /live website does not support these changes/],
    [() => Response.json({ websitePublicationFormat: "workspace-website-design-v2" }, { status: 403 }), /Unable to verify/],
    [() => { throw new TypeError("network unavailable"); }, /Unable to verify/],
  ] as const;

  for (const [reply, message] of loaders) {
    const { requireProductionWebsiteSupport } = publicationModule(async input => {
      assert.equal(String(input), `${marketing.MARKETING_APP_ORIGIN}/api/customer/website-publication-capability`);
      return reply();
    }, { VERCEL_PROJECT_PRODUCTION_URL: "customer.example.com", NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
    await assert.rejects(requireProductionWebsiteSupport(design), message);
  }
});

test("storefront destinations require a v5 reader and keep older capability responses intact", async () => {
  const requests: string[] = [];
  let supportsCatalog = false;
  const capability = publicationModule(async input => {
    requests.push(new URL(String(input)).searchParams.get("format") ?? "legacy");
    return Response.json(supportsCatalog ? capability.catalogWebsitePublicationCapability : capability.managedLogoWebsitePublicationCapability);
  }, { VERCEL_PROJECT_PRODUCTION_URL: "filazoo-crm.vercel.app" });

  const design = createPortalTemplate("studio");
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsCatalog = true;
  await capability.requireProductionWebsiteSupport(design);

  const menu = legacyDesign();
  menu.website.footer = { navigation: [{ id: "products", label: "Products", enabled: true, link: "products" }] };
  await capability.requireProductionWebsiteSupport(menu);
  const nested = legacyDesign();
  nested.website.pages[0].sections[0].blocks = [{ ...createWebsiteBlock("group", "links"), children: [{ ...createWebsiteBlock("button", "catalog"), link: "products" }] }];
  await capability.requireProductionWebsiteSupport(nested);
  assert.deepEqual(requests, Array(4).fill("workspace-website-design-v5"));
});

test("an isolated local database can publish without checking a hosted deployment", async () => {
  const design = createPortalTemplate("studio");
  design.website!.pages[0].sections[0].imageUrl = imageUrl;
  const { requireProductionWebsiteSupport } = publicationModule(async () => assert.fail("Isolated local publication does not contact the production platform."), {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  });
  await requireProductionWebsiteSupport(design);
});

test("storefront settings publish only after the deployed reader confirms v6", async () => {
  const alias = "https://filazoo-crm.vercel.app";
  const requests: string[] = [];
  let aliasStatus: "old" | "unreachable" = "old";
  let appAvailable = true;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    requests.push(url.origin);
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v6");
    if (url.origin === alias) {
      if (aliasStatus === "unreachable") throw new TypeError("Network unavailable");
      return Response.json(capability.websitePublicationCapability);
    }
    assert.equal(url.origin, marketing.MARKETING_APP_ORIGIN);
    return appAvailable ? handler.GET(new Request(url)) : new Response(null, { status: 503 });
  }, { VERCEL_PROJECT_PRODUCTION_URL: new URL(alias).host });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  const design = createPortalTemplate("studio");
  design.website!.header = { ...design.website!.header, supportPhone: "+1 (555) 555-0123" };
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  assert.deepEqual(requests, [alias]);
  aliasStatus = "unreachable";
  await capability.requireProductionWebsiteSupport(design);
  assert.deepEqual(requests, [alias, alias, marketing.MARKETING_APP_ORIGIN]);
  appAvailable = false;
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /Unable to verify the live website right now/);
});

test("responsive header settings require v7 and preserve the earlier storefront capability", async () => {
  const baseUrl = "https://filazoo-crm.vercel.app/api/customer/website-publication-capability";
  let supportsResponsiveHeader = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v7");
    return supportsResponsiveHeader ? handler.GET(new Request(url)) : handler.GET(new Request(`${baseUrl}?format=workspace-website-design-v6`));
  }, { VERCEL_PROJECT_PRODUCTION_URL: new URL(baseUrl).host });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  const legacy = handler.GET(new Request(`${baseUrl}?format=workspace-website-design-v6`));
  assert.deepEqual(await legacy.json(), { websitePublicationFormat: "workspace-website-design-v6" });
  const design = legacyDesign();
  design.website.header = { showSearch: false };
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsResponsiveHeader = true;
  await capability.requireProductionWebsiteSupport(design);
  design.website.header = { mobileLogoUrl: imageUrl };
  await capability.requireProductionWebsiteSupport(design);
});

test("shared page identities require a reader that supports the stored page format", async () => {
  let currentReader = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v8");
    return Response.json(currentReader ? capability.sharedContentWebsitePublicationCapability : capability.responsiveHeaderWebsitePublicationCapability);
  }, { VERCEL_PROJECT_PRODUCTION_URL: "filazoo-crm.vercel.app" });

  const design = legacyDesign();
  design.website.pages[1].contentId = "original-page-address";
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  currentReader = true;
  await capability.requireProductionWebsiteSupport(design);
});

test("guest chat visibility requires the chat-capable website reader", async () => {
  let supportsChat = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v9");
    return Response.json(supportsChat ? capability.guestChatWebsitePublicationCapability : capability.sharedContentWebsitePublicationCapability);
  }, { VERCEL_PROJECT_PRODUCTION_URL: "filazoo-crm.vercel.app" });
  const design = legacyDesign();
  design.website.pages[1].contentId = "original-page-address";
  design.website.header = { showChatSupport: false };
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsChat = true;
  await capability.requireProductionWebsiteSupport(design);
});

test("publishing a favicon requires v10 and earlier readers keep their capability", async () => {
  const baseUrl = "https://filazoo-crm.vercel.app/api/customer/website-publication-capability";
  const previousUrl = `${baseUrl}?format=workspace-website-design-v9`;
  let supportsFavicon = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v10");
    return handler.GET(new Request(supportsFavicon ? url : previousUrl));
  }, { VERCEL_PROJECT_PRODUCTION_URL: new URL(baseUrl).host });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  const previous = handler.GET(new Request(previousUrl));
  assert.deepEqual(await previous.json(), { websitePublicationFormat: "workspace-website-design-v9" });
  const design = { ...legacyDesign(), faviconUrl: `${imageUrl}${websiteImages.websiteFaviconImageIdSuffix}` };
  design.website.header = { showChatSupport: true };
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsFavicon = true;
  await capability.requireProductionWebsiteSupport(design);
});

test("reusable page templates require a v11 reader and preserve the v10 response", async () => {
  const baseUrl = "https://filazoo-crm.vercel.app/api/customer/website-publication-capability";
  const previousUrl = `${baseUrl}?format=workspace-website-design-v10`;
  let supportsTemplates = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v11");
    return handler.GET(new Request(supportsTemplates ? url : previousUrl));
  }, { VERCEL_PROJECT_PRODUCTION_URL: new URL(baseUrl).host });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  assert.deepEqual(await handler.GET(new Request(previousUrl)).json(), { websitePublicationFormat: "workspace-website-design-v10" });
  const design = { ...legacyDesign(), faviconUrl: `${imageUrl}${websiteImages.websiteFaviconImageIdSuffix}` };
  design.website.pageTemplates = [{ id: "page-template-support", name: "Support", layout: "default", sections: [] }];
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsTemplates = true;
  await capability.requireProductionWebsiteSupport(design);

  delete design.website.pageTemplates;
  design.website.pages[1].templateId = "page-template-support";
  await capability.requireProductionWebsiteSupport(design);
});

test("reusable product templates require a v12 reader and preserve the v11 response", async () => {
  const baseUrl = "https://filazoo-crm.vercel.app/api/customer/website-publication-capability";
  const previousUrl = `${baseUrl}?format=workspace-website-design-v11`;
  let supportsTemplates = false;
  const capability = publicationModule(async input => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("format"), "workspace-website-design-v12");
    return handler.GET(new Request(supportsTemplates ? url : previousUrl));
  }, { VERCEL_PROJECT_PRODUCTION_URL: new URL(baseUrl).host });
  const handler = {} as typeof import("../app/api/customer/website-publication-capability/route.ts");
  const route = readFileSync(new URL("../app/api/customer/website-publication-capability/route.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: handler, require: () => capability, Response, URL });

  assert.deepEqual(await handler.GET(new Request(previousUrl)).json(), { websitePublicationFormat: "workspace-website-design-v11" });
  const design = legacyDesign();
  const templateId = "product-template-spools";
  design.website.productTemplates = [{ id: templateId, name: "Spools", sections: [] }];
  await assert.rejects(capability.requireProductionWebsiteSupport(design), /live website does not support these changes/);
  supportsTemplates = true;
  await capability.requireProductionWebsiteSupport(design);

  delete design.website.productTemplates;
  design.website.productTemplateAssignments = { "~UExBLTE": templateId };
  await capability.requireProductionWebsiteSupport(design);
});
