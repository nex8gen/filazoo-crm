import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as marketing from "../lib/marketing.ts";
import { createWebsiteBlock } from "../lib/portal-website-blocks.ts";
import { createPortalTemplate } from "../lib/portal-themes.ts";
import * as websiteImages from "../lib/website-image.ts";

function publicationModule(fetcher: typeof fetch, env: Record<string, string> = {}) {
  const exports = {} as typeof import("../lib/website-publication");
  const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/website-publication.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const deps: Record<string, unknown> = { "server-only": {}, "./marketing": marketing, "./website-image": websiteImages };
  vm.runInNewContext(outputText, { exports, require: (name: string) => deps[name], process: { env }, URL, AbortSignal, fetch: fetcher });
  return exports;
}

const imageUrl = websiteImages.websiteImagePath("29ff5b92-60b9-46c6-918c-8d05daa4299f", "843265ed-1c73-4be0-9f87-a47554e087ef");

test("legacy website content publishes without a network dependency", async () => {
  const { requireProductionWebsiteSupport } = publicationModule(async () => assert.fail("Ordinary designs do not need to check production."));
  const design = createPortalTemplate("studio");
  design.website!.pages[0].sections[0].imageUrl = "https://example.com/hero.jpg";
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
  const design = createPortalTemplate("studio");
  const section = design.website!.pages[0].sections[0];
  section.blocks = [{ ...createWebsiteBlock("group", "hero-media"), children: [{ ...createWebsiteBlock("image", "hero-picture"), imageUrl }] }];
  await capability.requireProductionWebsiteSupport(design);

  const globalDesign = createPortalTemplate("studio");
  globalDesign.website!.announcement = "";
  await capability.requireProductionWebsiteSupport(globalDesign);
  assert.deepEqual(requests, Array(2).fill("https://filazoo-crm.vercel.app/api/customer/website-publication-capability"));
});

test("old deployments and failed capability requests reject the new design", async () => {
  const design = createPortalTemplate("studio");
  design.website!.pages[0].sections[0].imageUrl = imageUrl;
  const loaders = [
    () => new Response("<html>not found</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
    () => Response.json({ websitePublicationFormat: "workspace-website-design-v1" }),
    () => Response.json({ websitePublicationFormat: "workspace-website-design-v2" }, { status: 403 }),
    () => { throw new TypeError("network unavailable"); },
  ];

  for (const reply of loaders) {
    const { requireProductionWebsiteSupport } = publicationModule(async input => {
      assert.equal(String(input), `${marketing.MARKETING_APP_ORIGIN}/api/customer/website-publication-capability`);
      return reply();
    }, { VERCEL_PROJECT_PRODUCTION_URL: "customer.example.com", NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
    await assert.rejects(requireProductionWebsiteSupport(design), /live website does not support these changes/);
  }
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
