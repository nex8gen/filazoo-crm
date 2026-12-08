import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as failures from "../lib/ai/failure-server.ts";
import type { GenerateGatewayTextOptions } from "../lib/ai/gateway.ts";
import { aiLanguageSchema } from "../lib/ai/language.ts";
import { EXPERT_AI_MODEL, selectAiModel } from "../lib/ai/model-routing.ts";
import * as builder from "../lib/ai/website-builder.ts";
import * as directEdits from "../lib/ai/website-builder-direct.ts";
import * as websiteImages from "../lib/ai/website-builder-image.ts";
import * as policy from "../lib/ai-policy.ts";
import type { WebsiteBusinessContext } from "../lib/data/website-business-context.ts";
import * as portalDesign from "../lib/portal-design.ts";
import * as portalThemes from "../lib/portal-themes.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";
import * as workspaceContext from "../lib/workspace-context.ts";

const code = ts.transpileModule(readFileSync(new URL("../app/api/customer-portal/ai/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const initial = portalDesign.defaultPortalDesign("Shore Studio");
const design = { ...initial, website: portalWebsiteDesign(initial) };
const selection = { kind: "section", pageId: "home", sectionId: "hero" } as const;
const themeId = "live-theme";
const revision = 8;
const viewer = {
  id: "website-admin", workspaceId: "29ff5b92-60b9-46c6-918c-8d05daa4299f",
  workspaceName: initial.brandName, role: "admin", subscriptionActive: true,
};

function load(generate: (options: GenerateGatewayTextOptions) => Promise<string>, options: {
  aiPolicy?: policy.AiPolicy;
  readBusinessContext?: (settings: policy.AiPolicy) => Promise<WebsiteBusinessContext>;
  resolveToken?: () => Promise<string | null>;
} = {}) {
  const view: portalDesign.PortalDesignView = {
    draft: design, published: design, revision, updatedAt: null, publishedAt: null, liveThemeId: themeId,
    themes: [{ id: themeId, name: "Shore Studio", design, updatedAt: null }],
  };
  const dependencies: Record<string, unknown> = {
    zod: { z },
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/billing/feature-access": { WorkspaceFeatureUnavailableError: class extends Error {}, requireWorkspaceFeature: async () => {} },
    "@/lib/ai-policy": policy,
    "@/lib/data/ai-settings": { requireAiFeature: async () => options.aiPolicy ?? policy.defaultAiPolicy() },
    "@/lib/data/portal-design": { getPortalDesign: async () => view },
    "@/lib/data/website-business-context": { loadWebsiteBusinessContext: options.readBusinessContext ?? (async () => ({})) },
    "@/lib/ai/failure-server": failures,
    "@/lib/ai/gateway": { generateGatewayText: generate },
    "@/lib/ai/language": { aiLanguageSchema },
    "@/lib/ai/model-routing": { EXPERT_AI_MODEL },
    "@/lib/ai/provider-credentials": { resolveGatewayTokenAsync: options.resolveToken ?? (async () => "synthetic") },
    "@/lib/ai/website-builder": builder,
    "@/lib/ai/website-builder-direct": directEdits,
    "@/lib/ai/website-builder-image": websiteImages,
    "@/lib/portal-design": portalDesign,
    "@/lib/portal-themes": portalThemes,
    "@/lib/workspace-context": workspaceContext,
  };
  const route = {} as { POST: (request: Request) => Promise<Response> };
  vm.runInNewContext(code, {
    exports: route, require: (name: string) => dependencies[name], Response, URL, TextDecoder,
  });
  return route;
}

function request(nextSelection: builder.WebsiteAiSelection = selection, prompt = "Change this title.", currentDesign: portalDesign.PortalDesign = design) {
  return new Request("https://crm.test/api/customer-portal/ai", {
    method: "POST",
    headers: { origin: "https://crm.test", "Content-Type": "application/json" },
    body: JSON.stringify({ design: currentDesign, themeId, revision, selection: nextSelection, prompt }),
  });
}

test("the website route grounds a selected headline in the signed-in workspace's business and products", async () => {
  const appPolicy = policy.defaultAiPolicy();
  const businessContext: WebsiteBusinessContext = {
    description: "Shore Studio supplies recycled stationery to creative teams.",
    products: [{ name: "Recycled notebooks", material: "Recycled paper" }],
  };
  const calls: GenerateGatewayTextOptions[] = [];
  const api = load(async options => {
    calls.push(options);
    assert.deepEqual(JSON.parse(options.prompt).businessContext, businessContext);
    return JSON.stringify({ message: "Title updated.", patch: { title: "Recycled stationery for creative teams" } });
  }, {
    aiPolicy: appPolicy,
    readBusinessContext: async settings => {
      assert.equal(settings, appPolicy);
      assert.deepEqual(workspaceContext.currentWorkspaceContext(), { workspaceId: viewer.workspaceId, userId: viewer.id });
      return businessContext;
    },
  });
  const response = await api.POST(request(selection, "Rewrite the headline to reflect what we sell."));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].usageUserId, "website-admin");
  assert.equal(selectAiModel(calls[0], { AI_GATEWAY_COMPLEX_MODEL: "google/gemini-3.5-flash-lite" }).model, "openai/gpt-6.1-terra");

  const { design: next } = await response.json() as { design: typeof design };
  assert.equal(next.website.pages[0].sections[0].title, "Recycled stationery for creative teams");
  assert.deepEqual(next.website.pages[0].sections.slice(1), design.website.pages[0].sections.slice(1));
  assert.deepEqual(next.website.pages.slice(1), design.website.pages.slice(1));
});

test("the website route makes the selected hero taller after the unsaved button edit, without a provider request", async () => {
  const buttonSelection = { kind: "block", pageId: "home", sectionId: "hero", blockId: "button" } as const;
  const current = builder.applyWebsiteBuilderResult(JSON.stringify({
    message: "Changed the button color.",
    patch: { style: { background: "#2563eb" } },
  }), design, true, buttonSelection).design;
  const before = current.website!;
  const api = load(async () => {
    assert.fail("A supported height edit should not require the hosted model.");
  }, {
    resolveToken: async () => { assert.fail("A supported height edit should not require provider credentials."); },
    readBusinessContext: async () => { assert.fail("A supported height edit should not require product facts."); },
  });

  const response = await api.POST(request(selection, "can you increace the height of this seciton", current));
  assert.equal(response.status, 200);
  const { design: next } = await response.json() as { design: typeof design };
  const nextHero = next.website.pages[0].sections[0];
  assert.ok(nextHero.height > before.pages[0].sections[0].height);
  assert.deepEqual(nextHero, { ...before.pages[0].sections[0], height: nextHero.height });
  assert.deepEqual(next.website.pages[0].sections.slice(1), before.pages[0].sections.slice(1));
  assert.deepEqual(next.website.pages.slice(1), before.pages.slice(1));
});

test("a background request asks for the image source without calling the text model", async () => {
  const api = load(async () => assert.fail("Choosing an image source does not require text generation."), {
    resolveToken: async () => assert.fail("Choosing an image source does not require provider credentials."),
  });
  const response = await api.POST(request(selection, "and also add a image to the bg"));
  const reply = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(reply.design, design);
  assert.deepEqual(reply.imageQuestion, { selection, placement: "background", label: "Welcome to Shore Studio" });
  assert.match(reply.message, /background image/);
});

test("a model-backed revision can also request a background source for the same selection", async () => {
  const api = load(async () => JSON.stringify({
    message: "Updated the headline.",
    patch: { title: "Recycled stationery for teams" },
    imageRequest: "background",
  }));
  const response = await api.POST(request(selection, "Rewrite the headline and add a background photo."));
  const reply = await response.json();
  assert.equal(response.status, 200);
  assert.equal(reply.design.website.pages[0].sections[0].title, "Recycled stationery for teams");
  assert.deepEqual(reply.imageQuestion.selection, selection);
  assert.match(reply.message, /Updated the headline/);
});

test("the website route rejects a stale selection before generation and rejects a patch that targets outside it", async () => {
  let calls = 0;
  let reads = 0;
  const api = load(async () => {
    calls++;
    return JSON.stringify({ message: "Site updated.", patch: { appearance: { brandName: "Other Brand" } } });
  }, {
    readBusinessContext: async () => { reads++; return {}; },
  });
  assert.equal((await api.POST(request({ ...selection, sectionId: "missing-section" }))).status, 409);
  assert.equal(calls, 0);
  assert.equal(reads, 0);
  const response = await api.POST(request());
  assert.equal(response.status, 502);
  const { diagnostic } = await response.json();
  assert.equal(diagnostic.code, "incomplete_output");
  assert.ok(diagnostic.reference);
  assert.equal(calls, 1);
});

test("the website route respects restricted AI data settings before any business read or model call", async () => {
  const aiPolicy = policy.defaultAiPolicy();
  aiPolicy.data.products = false;
  const api = load(async () => {
    assert.fail("Restricted visible page context must prevent generation.");
  }, {
    aiPolicy,
    readBusinessContext: async () => { assert.fail("Restricted visible page context must prevent data reads."); },
  });
  assert.equal((await api.POST(request())).status, 403);
});
