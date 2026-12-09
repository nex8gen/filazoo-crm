import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { defaultAiPolicy } from "../lib/ai-policy.ts";
import * as summaries from "../lib/ai/email-summary.ts";
import * as catalog from "../lib/ai/email-summary-products.ts";
import * as summaryResearch from "../lib/ai/email-summary-research.ts";
import * as summaryCache from "../lib/ai/email-summary-cache.ts";
import * as summaryMatching from "../lib/ai/email-summary-matching.ts";
import { emailSummaryStreamType, withEmailSummaryProgress, type EmailSummaryStreamEvent } from "../lib/ai/email-summary-progress.ts";
import { publicResearchUrl, researchIdentity } from "../lib/ai/customer-research.ts";
import { aiLanguageSchema } from "../lib/ai/language.ts";
import { b2bProducts } from "../lib/data/b2b-products.ts";
import { policyTestDependency } from "./helpers/ai-policy.ts";

function routeDependency(name: string) {
  if (name === "@/lib/ai/email-summary-progress") return { withEmailSummaryProgress };
  if (name === "@/lib/data/email-analysis-artifacts") return { savedEmailAnalysisArtifact: async () => assert.fail("An unlinked analysis must use its per-user cache") };
  if (name === "next/server") return { after: () => {} };
  return policyTestDependency(name);
}

test("reopening an email reuses AI and research while refreshing live prices; explicit refresh regenerates", async () => {
  const policy = defaultAiPolicy();
  const saved = new Map<string, { output: string; generatedAt: string; cached: boolean }>();
  let aiCalls = 0, researchCalls = 0, policyReads = 0;
  let price = "$12.00";
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "member", role: "admin", workspaceId: "workspace", displayName: "Sales" }) },
    "@/lib/data/ai-settings": { requireAiFeature: async () => { policyReads++; return policy; } },
    "@/lib/ai/gateway": { generateGatewayText: async () => { aiCalls++; return JSON.stringify(brief); } },
    "@/lib/ai/email-rewrite": { normalizeSignatureName: () => "Sales" },
    "@/lib/ai/email-summary": summaries,
    "@/lib/ai/email-summary-products": catalog,
    "@/lib/ai/email-summary-research": summaryResearch,
    "@/lib/ai/email-summary-cache": summaryCache,
    "@/lib/ai/email-summary-matching": summaryMatching,
    "@/lib/data/email-summary-cache": { savedEmailSummary: async (viewer: { id: string; workspaceId: string }, key: string, generate: () => Promise<string>, refresh: boolean) => {
      key = `${viewer.workspaceId}:${viewer.id}:${key}`;
      if (!refresh && saved.has(key)) return { ...saved.get(key), cached: true };
      const result = { output: await generate(), generatedAt: new Date().toISOString(), cached: false };
      saved.set(key, result);
      return result;
    } },
    "@/lib/ai/customer-research": { publicResearchUrl, researchIdentity, researchCustomer: async () => { researchCalls++; return { status: "no_results", checkedAt: new Date().toISOString(), findings: "", sources: [], queries: [] }; } },
    "@/lib/data/crm": { listProducts: async () => ({ mode: "live", products: b2bProducts.map(saved => saved.sku === product.sku ? { ...product, price } : saved) }) },
    "@/lib/email-translation": {},
    "@/lib/ai/language": { aiLanguageSchema },
    zod: { z },
  };
  const exports = {} as { POST(request: Request): Promise<Response> };
  vm.runInNewContext(code, { exports, Response, AbortSignal, process: { env: { AI_GATEWAY_API_KEY: "test" } }, require: (name: string) => {
    if (name in dependencies) return dependencies[name];
    const dependency = routeDependency(name);
    assert.ok(dependency, `Unexpected dependency: ${name}`);
    return dependency;
  } });
  const request = (extra = {}) => exports.POST(new Request("http://localhost/api/email/assist", { method: "POST", body: JSON.stringify({ mode: "summary", text: "Interested in PETG-CF", customerProfile: { companyName: "Print Studio" }, ...extra }) }));
  const first = await (await request()).json();
  assert.equal(first.cached, false);
  price = "$15.00";
  const reopened = await (await request({ currentFollowUpAt: "2026-11-10T01:00:00Z" })).json();
  assert.equal(reopened.cached, true);
  assert.equal(summaries.parseEmailSummary(reopened.output).products?.[0].price, "$15.00");
  assert.equal(aiCalls, 1);
  assert.equal(researchCalls, 1);
  assert.equal(policyReads, 2, "Cached results still require live policy checks");
  assert.equal((await (await request({ refreshSummary: true })).json()).cached, false);
  assert.equal(aiCalls, 2);
  assert.equal(researchCalls, 2);
  policy.features.webSearch = false;
  assert.equal((await (await request()).json()).cached, false);
  assert.equal(aiCalls, 3);
  assert.equal(researchCalls, 2);
  const inquiry = "We'd like to open a wholesale account and resell Filazoo PLA, PLA+, silk PLA, PETG and TPU. Please send your wholesale price list and dropship terms.";
  const key = summaryCache.emailSummaryCacheKey({ mode: "summary", language: "en", text: inquiry, customerProfile: { companyName: "Print Studio" } }, policy, "admin");
  saved.set(`workspace:member:${key}`, { output: JSON.stringify({ ...brief, productSkus: ["PLA-BASIC", "PETG-BASIC"] }), generatedAt: "2026-11-09T01:00:00Z", cached: false });
  const repaired = await (await request({ text: inquiry, messageDirection: "inbound" })).json();
  assert.equal(repaired.cached, true, "Repair existing briefs instead of invalidating the cache");
  const matches = summaries.parseEmailSummary(repaired.output);
  assert.deepEqual([...matches.productSkus!].sort(), ["PETG-BASIC", "PLA-BASIC", "PLA-SILK-BASIC"]);
  assert.deepEqual(matches.unresolvedProducts, [{ term: "PLA Plus", reason: "not_found" }, { term: "TPU", reason: "ambiguous" }]);
  assert.equal(aiCalls, 3, "Cached product correction must not buy an AI request");
  assert.equal(researchCalls, 2, "Cached product correction must not buy another web search");
});

const code = ts.transpileModule(readFileSync(new URL("../app/api/email/assist/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const product = { ...b2bProducts.find(product => product.sku === "PETG-CF")!, imageUrl: "https://cdn.example.com/petg-cf.jpg" };
const brief = { title: "Shopify lead — material inquiry", summary: "Wilson requests PETG-CF in volumes under 50 kg monthly.", nextStep: "Confirm colors and quantity before quoting.", followUpAt: null, followUpReason: "No explicit commitment.", productSkus: ["PETG-CF", "INVENTED"] };

test("saved conversation analyses survive reloads and replies refresh the email and next step", async () => {
  const policy = defaultAiPolicy();
  const records = new Map<string, { output: string; generatedAt: string }>();
  let aiCalls = 0, researchCalls = 0, catalogReads = 0;
  const nextSteps = ["Wait for the buyer to confirm colors.", "Send the quote for black PETG-CF."];
  const recaps = [
    { title: "Color confirmation requested", summary: "Filazoo asked the buyer to confirm colors.", keyPoints: ["Waiting for a color choice."] },
    { title: "Black PETG-CF quote requested", summary: "The buyer requests a quote for 20 kg of black PETG-CF.", keyPoints: ["Black PETG-CF, 20 kg."] },
  ];
  const messages = {
    inquiry: { text: "Interested in PETG-CF", messageTimestamp: "2026-11-09T01:00:00Z" },
    "sales-reply": { text: "Please confirm colors.", messageTimestamp: "2026-11-09T02:00:00Z", messageDirection: "outbound" },
    "buyer-reply": { text: "Please quote 20 kg black PETG-CF.", messageTimestamp: "2026-11-09T03:00:00Z" },
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "member", role: "admin", workspaceId: "workspace" }) },
    "@/lib/data/email-summary-context": { readEmailSummaryContext: async (_viewer: unknown, { messageId, mailboxId }: { messageId: keyof typeof messages; mailboxId: string }) => ({
      input: { ...messages[messageId], messageId, mailboxId, conversationId: "root-message", customerProfile: { companyName: "Print Studio" } },
      accessScope: "verified-thread", assertAccess: async () => {},
    }) },
    "@/lib/data/ai-settings": { requireAiFeature: async () => policy },
    "@/lib/ai/gateway": { generateGatewayText: async (input: { prompt: string; systemInstruction: string }) => {
      aiCalls++;
      const prompt = JSON.parse(input.prompt);
      if (input.systemInstruction.startsWith("Summarize only")) {
        assert.equal(prompt.WEB_RESEARCH, undefined);
        assert.equal(prompt.productCatalog, undefined);
        return JSON.stringify(recaps[input.prompt.includes("20 kg") ? 1 : 0]);
      }
      if (!prompt.savedAnalysis) return JSON.stringify(brief);
      assert.match(input.systemInstruction, /only the suggested next sales step/);
      assert.equal(prompt.WEB_RESEARCH, undefined);
      assert.equal(prompt.productCatalog, undefined);
      const index = input.prompt.includes("20 kg") ? 1 : 0;
      assert.equal(prompt.savedAnalysis.summary, recaps[index].summary);
      return JSON.stringify({ nextStep: nextSteps[index], followUpAt: null, followUpReason: "Conversation changed.", summary: "Must not overwrite the refreshed email summary" });
    } },
    "@/lib/ai/email-rewrite": { normalizeSignatureName: () => "Sales" },
    "@/lib/ai/email-summary": summaries,
    "@/lib/ai/email-summary-cache": summaryCache,
    "@/lib/ai/email-summary-products": catalog,
    "@/lib/ai/email-summary-research": summaryResearch,
    "@/lib/ai/email-summary-matching": summaryMatching,
    "@/lib/data/email-summary-cache": { savedEmailSummary: async (_viewer: unknown, key: string, generate: () => Promise<string>, refresh: boolean, update: summaryCache.EmailSummaryUpdate) => {
      const store: summaryCache.EmailSummaryStore = {
        read: async () => records.get(key) ?? null,
        claim: async () => true,
        complete: async (_token, output, generatedAt) => { records.set(key, { output, generatedAt }); },
        release: async () => {},
      };
      return summaryCache.reuseEmailSummary(store, "test-lease", generate, refresh, update);
    } },
    "@/lib/ai/customer-research": { publicResearchUrl, researchIdentity, researchCustomer: async () => { researchCalls++; return { status: "no_results", sources: [], findings: "", queries: [] }; } },
    "@/lib/data/crm": { listProducts: async () => { catalogReads++; return { mode: "live", products: [product] }; } },
    "@/lib/email-translation": {},
    "@/lib/ai/language": { aiLanguageSchema },
    zod: { z },
  };
  const exports = {} as { POST(request: Request): Promise<Response> };
  vm.runInNewContext(code, { exports, Response, AbortSignal, process: { env: { AI_GATEWAY_API_KEY: "test" } }, require: (name: string) => {
    if (name in dependencies) return dependencies[name];
    const dependency = routeDependency(name);
    assert.ok(dependency, `Unexpected dependency: ${name}`);
    return dependency;
  } });
  const request = async (extra = {}) => {
    const response = await exports.POST(new Request("http://localhost/api/email/assist", { method: "POST", body: JSON.stringify({
      mode: "summary", conversationId: "root-message", mailboxId: "sales", messageId: "inquiry", messageTimestamp: "2026-11-09T01:00:00Z",
      text: "Interested in PETG-CF", customerProfile: { companyName: "Print Studio" }, ...extra,
    }) }));
    assert.equal(response.status, 200);
    return response.json();
  };
  const first = await request();
  const original = summaries.parseEmailSummary(first.output);
  assert.equal(first.cached, false);
  const reopened = await request({ customerProfile: { companyName: "Edited profile" }, language: "zh-CN", currentFollowUpAt: "2026-11-12T01:00:00Z", refreshSummary: true });
  assert.equal(reopened.cached, true);
  assert.deepEqual(summaries.parseEmailSummary(reopened.output), original);
  assert.equal(aiCalls, 1);
  const outbound = { messageId: "sales-reply", messageTimestamp: "2026-11-09T02:00:00Z", messageDirection: "outbound", text: "Please confirm colors." };
  const sent = await request(outbound);
  assert.equal(sent.cached, false);
  assert.deepEqual(summaries.parseEmailSummary(sent.output), { ...original, ...recaps[0], nextStep: nextSteps[0], followUpReason: "Conversation changed." });
  assert.equal((await request(outbound)).cached, true);
  const inbound = await request({ messageId: "buyer-reply", messageTimestamp: "2026-11-09T03:00:00Z", messageDirection: "inbound", text: "Please quote 20 kg black PETG-CF." });
  assert.deepEqual(summaries.parseEmailSummary(inbound.output), { ...original, ...recaps[1], nextStep: nextSteps[1], followUpReason: "Conversation changed." });
  assert.equal(aiCalls, 5);
  assert.equal(researchCalls, 1);
  assert.equal(catalogReads, 1);
  assert.equal(records.size, 1, "Replies update the same saved conversation record");
});

test("authorized users reuse saved email revisions and public company research across threads", async t => {
  type Artifact = { companyId: string; kind: "summary" | "research" | "company_findings"; scopeKey: string; key: string };
  type ArtifactRow = { output: string; generatedAt: string };
  const policy = defaultAiPolicy();
  const viewer = { id: "first-operator", role: "operator", workspaceId: "workspace" };
  let owner = viewer.id;
  let revokeOnCacheHit = false;
  let artifactReads = 0;
  let researchCalls = 0;
  const artifacts = new Map<string, Map<string, ArtifactRow>>();
  const legacyReads: string[] = [];
  const phases: string[] = [];
  const source = { id: "W1", label: "Services", url: "https://print-studio.com/services", recordedAt: "2026-11-09T01:00:00Z" };
  const companyFindings = [{ text: "Offers prototyping.", sourceIds: [source.id] }];
  const latestStep = "Send the quote for 20 kg of black PETG-CF.";
  const updated = { title: "Black PETG-CF quote", summary: "The buyer requests a quote for 20 kg of black PETG-CF.", keyPoints: ["Quantity: 20 kg."] };
  const oldSummary = { ...brief, title: "Existing private assessment" };
  const threadMessages = {
    first: { conversationId: "first-thread", text: "Interested in PETG-CF", messageTimestamp: "2026-11-09T01:00:00Z" },
    reply: { conversationId: "first-thread", text: "Please quote 20 kg of black PETG-CF.", messageTimestamp: "2026-11-09T02:00:00Z" },
    other: { conversationId: "second-thread", text: "What colors are available for PETG-CF?", messageTimestamp: "2026-11-09T03:00:00Z" },
    legacy: { conversationId: "legacy-thread", text: "Interested in PETG-CF", messageTimestamp: "2026-11-09T04:00:00Z" },
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ ...viewer }) },
    "@/lib/data/ai-settings": { requireAiFeature: async () => policy },
    "@/lib/data/email-summary-context": { readEmailSummaryContext: async (actor: typeof viewer, { messageId }: { messageId: keyof typeof threadMessages }) => {
      if (actor.id !== owner || !threadMessages[messageId]) return null;
      return {
        input: { ...threadMessages[messageId], messageId, mailboxId: "sales", companyId: "verified-company", messageDirection: "inbound",
          customerProfile: { companyName: "Print Studio", website: "https://print-studio.com" },
          conversationHistory: messageId === "reply" ? [{ body: threadMessages.first.text, direction: "inbound", timestamp: threadMessages.first.messageTimestamp }] : [] },
        accessScope: "verified-scope",
        assertAccess: async () => { if (actor.id !== owner) throw new Error("Customer reassigned"); },
      };
    } },
    "@/lib/data/email-analysis-artifacts": { savedEmailAnalysisArtifact: async (actor: typeof viewer, artifact: Artifact,
      generate: (hasPrior: boolean) => Promise<string>, validate: (output: string) => unknown, shouldSave?: (output: string) => boolean) => {
      artifactReads++;
      assert.equal(artifact.companyId, "verified-company");
      assert.ok(artifact.scopeKey);
      assert.ok(artifact.key);
      const scope = `${actor.workspaceId}:${artifact.companyId}:${artifact.kind}:${artifact.scopeKey}`;
      const values = artifacts.get(scope) ?? new Map<string, ArtifactRow>();
      artifacts.set(scope, values);
      const existing = values.get(artifact.key);
      if (existing) {
        if (revokeOnCacheHit) owner = "another-operator";
        validate(existing.output);
        return { ...existing, cached: true };
      }
      const output = await generate(values.size > 0);
      validate(output);
      const row = { output, generatedAt: "2026-11-09T01:00:00Z" };
      if (!shouldSave || shouldSave(output)) values.set(artifact.key, row);
      return { ...row, cached: false };
    } },
    "@/lib/data/email-summary-cache": {
      readOwnedEmailSummary: async (actor: typeof viewer, _key: string, messageId: string) => {
        if (messageId !== "legacy") return undefined;
        legacyReads.push(actor.id);
        return actor.id === "first-operator" ? { output: JSON.stringify({ ...oldSummary, _lastMessage: { id: messageId } }),
          generatedAt: "2026-11-09T04:01:00Z", cached: true } : undefined;
      },
      savedEmailSummary: async () => { throw new Error("An identified company should use shared artifacts"); },
    },
    "@/lib/ai/gateway": { generateGatewayText: async ({ systemInstruction, prompt }: { systemInstruction: string; prompt: string }) => {
      assert.doesNotMatch(prompt, /Spoofed customer or body/);
      const content = JSON.parse(prompt);
      if (systemInstruction.startsWith("Summarize only")) {
        phases.push("email");
        assert.equal(content.WEB_RESEARCH, undefined);
        return JSON.stringify(prompt.includes("20 kg") ? updated : { title: brief.title, summary: brief.summary });
      }
      if (systemInstruction.startsWith("Extract up to")) {
        phases.push("company");
        return JSON.stringify({ companyFindings });
      }
      if (systemInstruction.includes("suggested next sales step") || systemInstruction.startsWith("Suggest the next sales step")) {
        phases.push("next-step");
        assert.equal(content.WEB_RESEARCH, undefined);
        if (prompt.includes("20 kg")) assert.equal(content.savedAnalysis.summary, updated.summary);
        return JSON.stringify({ nextStep: prompt.includes("20 kg") ? latestStep : brief.nextStep, followUpAt: null,
          followUpReason: brief.followUpReason, companyFindings: [{ text: "Do not replace evidence.", sourceIds: ["W1"] }] });
      }
      phases.push("initial");
      return JSON.stringify({ ...brief, companyFindings });
    } },
    "@/lib/ai/customer-research": { publicResearchUrl, researchIdentity, researchCustomer: async () => {
      researchCalls++;
      return { status: "complete", checkedAt: source.recordedAt, findings: "Offers prototyping.", sources: [source], queries: [] };
    } },
    "@/lib/ai/email-summary": summaries,
    "@/lib/ai/email-summary-cache": summaryCache,
    "@/lib/ai/email-summary-products": catalog,
    "@/lib/ai/email-summary-research": summaryResearch,
    "@/lib/ai/email-summary-matching": summaryMatching,
    "@/lib/ai/email-rewrite": {},
    "@/lib/data/crm": { listProducts: async () => ({ mode: "live", products: [product] }) },
    "@/lib/email-translation": {},
    "@/lib/ai/language": { aiLanguageSchema },
    zod: { z },
  };
  const exports = {} as { POST(request: Request): Promise<Response> };
  const env: Record<string, string | undefined> = { AI_GATEWAY_API_KEY: "test" };
  vm.runInNewContext(code, { exports, Response, AbortSignal, process: { env }, require: (name: string) => {
    const dependency = dependencies[name] ?? routeDependency(name);
    assert.ok(dependency, `Unexpected dependency: ${name}`);
    return dependency;
  } });
  const request = (messageId: keyof typeof threadMessages) => exports.POST(new Request("http://localhost/api/email/assist", { method: "POST", body: JSON.stringify({
    mode: "summary", messageId, mailboxId: "sales", text: "Spoofed customer or body", customerProfile: { companyName: "Spoofed customer or body" },
  }) }));
  const load = async (messageId: keyof typeof threadMessages) => {
    const response = await request(messageId);
    assert.equal(response.status, 200, await response.clone().text());
    assert.match(response.headers.get("Cache-Control") ?? "", /private, no-store/);
    const result = await response.json();
    return { cached: result.cached as boolean, summary: summaries.parseEmailSummary(result.output) };
  };

  const first = await load("first");
  assert.equal(first.cached, false);
  assert.equal(researchCalls, 1);
  assert.deepEqual(first.summary.companyFindings, companyFindings);
  const firstPhases = phases.length;

  viewer.id = owner = "second-operator";
  delete env.AI_GATEWAY_API_KEY;
  assert.deepEqual(await load("first"), { ...first, cached: true });
  env.AI_GATEWAY_API_KEY = "test";
  assert.equal(phases.length, firstPhases, "Reopening for an authorized second user must not buy an AI call");
  assert.equal(researchCalls, 1);

  viewer.id = "first-operator";
  const reads = artifactReads;
  assert.equal((await request("first")).status, 403);
  assert.equal(artifactReads, reads, "A reassigned customer must be denied before any shared cache read");

  viewer.id = "second-operator";
  const reply = await load("reply");
  assert.equal(reply.cached, false);
  assert.equal(reply.summary.summary, updated.summary);
  assert.equal(reply.summary.nextStep, latestStep);
  assert.deepEqual(reply.summary.companyFindings, first.summary.companyFindings);
  assert.deepEqual(reply.summary.research, first.summary.research);
  assert.deepEqual(phases.slice(firstPhases), ["email", "next-step"]);
  assert.deepEqual(await load("reply"), { ...reply, cached: true });
  assert.deepEqual(phases.slice(firstPhases), ["email", "next-step"]);
  assert.equal(researchCalls, 1);

  const other = await load("other");
  assert.equal(other.cached, false);
  assert.deepEqual(other.summary.research, first.summary.research);
  assert.equal(researchCalls, 1, "Another thread for this company must reuse the same public research");

  revokeOnCacheHit = true;
  assert.equal((await request("reply")).status, 403, "Assignment lost during cache lookup must prevent serving the result");

  await t.test("a legacy result remains usable by its owner without becoming shared", async () => {
    revokeOnCacheHit = false;
    viewer.id = owner = "first-operator";
    delete env.AI_GATEWAY_API_KEY;
    const previousCalls = phases.length;
    const previousReads = artifactReads;
    assert.deepEqual(await load("legacy"), { cached: true, summary: oldSummary });
    assert.equal(phases.length, previousCalls, "Reopening an exact legacy revision must not call the model");
    assert.equal(artifactReads, previousReads, "A legacy result must not seed shared artifacts");

    viewer.id = owner = "second-operator";
    env.AI_GATEWAY_API_KEY = "test";
    const transferred = await load("legacy");
    assert.equal(transferred.cached, false);
    assert.notEqual(transferred.summary.title, oldSummary.title);
    assert.deepEqual(legacyReads, ["first-operator", "second-operator"]);
    assert.equal(researchCalls, 1, "The new owner can still reuse public company research");
  });
});

for (const provider of ["gateway", "oidc", "legacy-budget"] as const) {
  for (const catalogState of ["available", "disabled", "failed"] as const) {
    test(`${provider} summary resolves verified product cards with ${catalogState} catalog`, async () => {
      const policy = defaultAiPolicy();
      policy.data.products = catalogState !== "disabled";
      let catalogReads = 0;
      const calls: { prompt: string; systemInstruction: string }[] = [];
      const generate = async (input: { prompt: string; systemInstruction: string }) => {
        calls.push(input);
        return JSON.stringify(brief);
      };
      const dependencies: Record<string, unknown> = {
        "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "member", role: "admin", displayName: "Sales" }) },
        "@/lib/data/ai-settings": { requireAiFeature: async () => policy },
        "@/lib/ai/gateway": { generateGatewayText: generate, },
        "@/lib/ai/email-rewrite": { normalizeSignatureName: () => "Sales" },
        "@/lib/ai/email-summary": summaries,
        "@/lib/ai/email-summary-cache": summaryCache,
        "@/lib/ai/email-summary-matching": summaryMatching,
        "@/lib/data/email-summary-cache": { savedEmailSummary: async (_viewer: unknown, _key: string, generate: () => Promise<string>) => ({ output: await generate(), generatedAt: new Date().toISOString(), cached: false }) },
        "@/lib/ai/email-summary-products": catalog,
        "@/lib/ai/email-summary-research": summaryResearch,
        "@/lib/ai/customer-research": { publicResearchUrl, researchIdentity, researchCustomer: async () => { throw new Error("No identity to research"); } },
        "@/lib/email-translation": {},
        "@/lib/ai/language": { aiLanguageSchema },
        "@/lib/data/crm": { listProducts: async (_skus: unknown, options: { requireComplete: boolean }) => {
          catalogReads++;
          assert.equal(options.requireComplete, true);
          if (catalogState === "failed") throw new Error("Catalog offline");
          return { mode: "live", products: [product] };
        } },
        zod: { z },
      };
      const exports = {} as { POST(request: Request): Promise<Response> };
      vm.runInNewContext(code, { exports, Response, AbortSignal, process: { env: provider === "oidc" ? { VERCEL_OIDC_TOKEN: "test-oidc" } : { AI_GATEWAY_API_KEY: "test", ...(provider === "legacy-budget" ? { AI_BUDGET_ENFORCEMENT: "true" } : {}) } },
        require: (name: string) => {
          if (name in dependencies) return dependencies[name];
          const dependency = routeDependency(name);
          assert.ok(dependency, `Unexpected dependency: ${name}`);
          return dependency;
        },
      });
      const response = await exports.POST(new Request("http://localhost/api/email/assist", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "summary", language: "en", messageSource: "shopify", subject: "B2B material inquiry", text: "Interested in PETG-CF, under 50 kg monthly.",
          products: [{ sku: "INVENTED", title: "Untrusted client product" }],
        }),
      }));
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.provider, "vercel-ai-gateway");
      const summary = summaries.parseEmailSummary(result.output);
      const prompt = JSON.parse(calls[0].prompt);
      assert.equal(prompt.messageSource, "shopify");
      assert.equal(prompt.subject, "B2B material inquiry");
      assert.ok(!calls[0].prompt.includes("Untrusted client product"));
      assert.equal(calls.length, 1);
      assert.equal(catalogReads, catalogState === "disabled" ? 0 : 1);
      if (catalogState === "available") {
        assert.deepEqual(summary.products, [{ sku: product.sku, title: product.name, imageUrl: product.imageUrl, price: product.price }]);
        assert.deepEqual(summary.productSkus, [product.sku]);
        assert.equal(prompt.productCatalog.products[0].sku, product.sku);
      } else {
        assert.deepEqual(summary.products, []);
        assert.deepEqual(prompt.productCatalog.products, []);
        assert.equal(summary.productMatchStatus, catalogState === "disabled" ? "disabled" : "unavailable");
      }
    });
  }
}

for (const scenario of ["complete", "outage", "web-disabled", "customers-disabled"] as const) {
  test(`summary company research: ${scenario}`, async () => {
    const policy = defaultAiPolicy();
    policy.features.webSearch = scenario !== "web-disabled";
    policy.data.customers = scenario !== "customers-disabled";
    let researchCalls = 0;
    let prompt: Record<string, unknown> = {};
    const dependencies: Record<string, unknown> = {
      "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "member", role: "admin", displayName: "Sales" }) },
      "@/lib/data/ai-settings": { requireAiFeature: async () => policy },
      "@/lib/ai/gateway": { generateGatewayText: async (input: { prompt: string }) => {
        prompt = JSON.parse(input.prompt);
        return JSON.stringify({ ...brief, productSkus: [product.sku],
          companyFindings: [{ text: "Runs a prototyping service.", sourceIds: ["W1"] }],
          productRecommendations: [{ sku: product.sku, reason: "Potential fit for functional prototypes.", basis: "opportunity", sourceIds: ["W1"] }],
        });
      } },
      "@/lib/ai/email-rewrite": { normalizeSignatureName: () => "Sales" },
      "@/lib/ai/email-summary": summaries,
      "@/lib/ai/email-summary-cache": summaryCache,
      "@/lib/ai/email-summary-matching": summaryMatching,
      "@/lib/data/email-summary-cache": { savedEmailSummary: async (_viewer: unknown, _key: string, generate: () => Promise<string>) => ({ output: await generate(), generatedAt: new Date().toISOString(), cached: false }) },
      "@/lib/ai/email-summary-products": catalog,
      "@/lib/ai/email-summary-research": summaryResearch,
      "@/lib/ai/customer-research": { publicResearchUrl, researchIdentity: (identity: unknown) => identity, researchCustomer: async (input: { identity: Record<string, unknown>; signal: AbortSignal; usageUserId: string }) => {
        researchCalls++;
        assert.deepEqual(JSON.parse(JSON.stringify(input.identity)), { name: "Print Studio", website: "https://print-studio.com", country: "Chile" });
        assert.ok(input.signal instanceof AbortSignal);
        assert.equal(input.usageUserId, "member");
        assert.ok(!JSON.stringify(input).includes("Private CRM note"));
        assert.ok(!JSON.stringify(input).includes("Private email body"));
        if (scenario === "outage") throw new Error("Provider unavailable");
        return { status: "complete", checkedAt: "2026-11-09T01:00:00Z", findings: "Runs a prototyping service.", queries: [],
          sources: [{ id: "W1", label: "Services", url: "https://print-studio.com/services", recordedAt: "2026-11-09T01:00:00Z" }] };
      } },
      "@/lib/email-translation": {},
      "@/lib/ai/language": { aiLanguageSchema },
      "@/lib/data/crm": { listProducts: async () => ({ mode: "live", products: [product] }) },
      zod: { z },
    };
    const exports = {} as { POST(request: Request): Promise<Response> };
    vm.runInNewContext(code, { exports, Response, AbortSignal, process: { env: { AI_GATEWAY_API_KEY: "test" } },
      require: (name: string) => {
        if (name in dependencies) return dependencies[name];
        const dependency = routeDependency(name);
        assert.ok(dependency, `Unexpected dependency: ${name}`);
        return dependency;
      },
    });
    const response = await exports.POST(new Request("http://localhost/api/email/assist", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "summary", text: "Private email body",
        customerProfile: { companyName: "Print Studio", website: "https://print-studio.com", country: "Chile", summary: "Private CRM note" },
      }),
    }));
    assert.equal(response.status, 200);
    const result = summaries.parseEmailSummary((await response.json()).output);
    assert.equal(researchCalls, scenario.endsWith("disabled") ? 0 : 1);
    assert.equal(result.research?.status, scenario === "outage" ? "unavailable" : scenario.endsWith("disabled") ? "disabled" : "complete");
    if (scenario === "customers-disabled") assert.equal(prompt.customerProfile, undefined);
    if (scenario === "complete") {
      assert.equal(result.companyFindings?.length, 1);
      assert.equal(result.products?.[0].sku, product.sku);
      assert.equal(result.productRecommendations?.[0].basis, "opportunity");
      assert.equal(result.research?.sources[0].url, "https://print-studio.com/services");
    } else {
      assert.deepEqual(result.companyFindings, []);
      assert.deepEqual(result.products, []);
      assert.equal(result.summary, brief.summary);
    }
  });
}

test("identified analysis streams grounded stages and rechecks access to cached briefs", async () => {
  const researched = { id: "W1", label: "Official services", url: "https://print-studio.com/services", recordedAt: "2026-11-09T01:00:00Z" };
  const invented = { ...researched, id: "W2", url: "javascript:alert(1)" };
  const searches = ["Print Studio company services"];
  const phases: string[] = [];
  const nextStep = Promise.withResolvers<void>();
  const policy = defaultAiPolicy();
  let approved = true, cacheReads = 0, contextReads = 0, saved: string | undefined;
  const viewer = { id: "staff", role: "operator", workspaceId: "workspace" };
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => viewer },
    "@/lib/data/ai-settings": { requireAiFeature: async () => policy },
    "@/lib/data/email-summary-context": { readEmailSummaryContext: async (_viewer: unknown, identifiers: { messageId: string; mailboxId: string }) => {
      contextReads++;
      assert.equal(identifiers.messageId, "verified-message");
      assert.equal(identifiers.mailboxId, "sales");
      return approved ? { input: { messageId: "verified-message", mailboxId: "sales", conversationId: "verified-thread",
        text: "Please quote black PETG-CF.", subject: "Material inquiry", customerProfile: { companyName: "Print Studio" } },
        accessScope: "verified-scope", assertAccess: async () => { if (!approved) throw new Error("Revoked"); },
      } : null;
    } },
    "@/lib/ai/gateway": { generateGatewayText: async ({ systemInstruction, prompt }: { systemInstruction: string; prompt: string }) => {
      assert.ok(!prompt.includes("Untrusted client data"));
      const input = JSON.parse(prompt);
      if (systemInstruction.startsWith("Summarize only")) {
        phases.push("email");
        assert.equal(input.latestMessage, "Please quote black PETG-CF.");
        assert.equal(input.WEB_RESEARCH, undefined);
        return JSON.stringify({ title: brief.title, summary: brief.summary, keyPoints: ["Quote black PETG-CF."] });
      }
      if (systemInstruction.startsWith("Extract up to")) {
        phases.push("company");
        assert.equal(input.latestMessage, undefined);
        return JSON.stringify({ companyFindings: [{ text: "Offers prototyping.", sourceIds: ["W1", "W2"] }] });
      }
      phases.push("next-step");
      assert.match(systemInstruction, /^Suggest the next sales step/);
      assert.deepEqual(input.savedAnalysis.products.map((entry: { sku: string }) => entry.sku), [product.sku]);
      await nextStep.promise;
      return JSON.stringify({ nextStep: brief.nextStep, followUpAt: null, followUpReason: brief.followUpReason });
    } },
    "@/lib/ai/customer-research": { publicResearchUrl, researchIdentity, researchCustomer: async ({ onProgress }: { onProgress: (progress: { sources: typeof researched[]; queries: string[] }) => void }) => {
      phases.push("google");
      onProgress({ sources: [researched, invented], queries: searches });
      return { status: "complete", checkedAt: researched.recordedAt, findings: "Offers prototyping.", sources: [researched, invented], queries: searches };
    } },
    "@/lib/data/crm": { listProducts: async () => { phases.push("catalog"); return { mode: "live", products: [product] }; } },
    "@/lib/data/email-summary-cache": { savedEmailSummary: async (_viewer: unknown, _key: string, generate: () => Promise<string>) => {
      cacheReads++;
      const cached = Boolean(saved);
      return { output: saved ??= await generate(), generatedAt: researched.recordedAt, cached };
    } },
    "@/lib/ai/email-summary": summaries,
    "@/lib/ai/email-summary-cache": summaryCache,
    "@/lib/ai/email-summary-products": catalog,
    "@/lib/ai/email-summary-research": summaryResearch,
    "@/lib/ai/email-summary-matching": summaryMatching,
    "@/lib/ai/email-rewrite": {},
    "@/lib/email-translation": {},
    "@/lib/ai/language": { aiLanguageSchema },
    zod: { z },
  };
  const exports = {} as { POST(request: Request): Promise<Response> };
  vm.runInNewContext(code, { exports, Response, AbortSignal, process: { env: { AI_GATEWAY_API_KEY: "test" } }, require: (name: string) => {
    const dependency = dependencies[name] ?? routeDependency(name);
    assert.ok(dependency, `Unexpected dependency: ${name}`);
    return dependency;
  } });
  const request = (input: Record<string, unknown>) => exports.POST(new Request("http://localhost/api/email/assist", {
    method: "POST", headers: { Accept: emailSummaryStreamType }, body: JSON.stringify({ mode: "summary", ...input }),
  }));
  const identifiers = { messageId: "verified-message", mailboxId: "sales" };
  const first = await request({ ...identifiers, text: "Untrusted client data", conversationId: "spoofed-thread" });
  assert.match(first.headers.get("content-type")!, /application\/x-ndjson/);
  const reader = first.body!.getReader();
  const decoder = new TextDecoder();
  const events: EmailSummaryStreamEvent[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const event = JSON.parse(decoder.decode(value)) as EmailSummaryStreamEvent;
      events.push(event);
      if (event.type === "summary-progress" && event.progress.stage === "next-step") nextStep.resolve();
    }
  } finally { nextStep.resolve(); reader.releaseLock(); }
  assert.deepEqual(phases, ["email", "google", "company", "catalog", "next-step"]);
  const progress = events.flatMap(event => event.type === "summary-progress" ? [event.progress] : []);
  assert.deepEqual(progress.map(stage => stage.stage), ["email", "company", "company", "products", "next-step"]);
  assert.equal(progress[1].email?.title, brief.title);
  assert.deepEqual(progress[2].sources, [researched]);
  assert.deepEqual(progress[3].company?.companyFindings, [{ text: "Offers prototyping.", sourceIds: ["W1"] }]);
  assert.equal(progress[4].productMatches?.products?.[0].sku, product.sku);
  const result = events.at(-1);
  assert.equal(result?.type, "result");
  assert.equal(result.status, 200);
  assert.equal(summaries.parseEmailSummary((result.data as { output: string }).output).nextStep, brief.nextStep);

  const cached = await request(identifiers);
  assert.match(cached.headers.get("content-type")!, /application\/json/);
  assert.equal((await cached.json()).cached, true);
  approved = false;
  assert.equal((await request(identifiers)).status, 403);
  assert.equal((await request({ text: "Unverified conversation" })).status, 403);
  assert.equal(contextReads, 3);
  assert.equal(cacheReads, 2);
});
