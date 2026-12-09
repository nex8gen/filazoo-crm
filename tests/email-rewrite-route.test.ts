import { policyTestDependency } from "./helpers/ai-policy.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as rewrite from "../lib/ai/email-rewrite.ts";
import { aiLanguageSchema } from "../lib/ai/language.ts";
import type { GenerateGatewayTextOptions } from "../lib/ai/gateway.ts";
import { ProviderAiError } from "../lib/ai/failure-server.ts";
import { AiCustomerAccessError } from "../lib/ai/customer-access.ts";
import { EMAIL_REWRITE_AI_MODEL } from "../lib/ai/model-routing.ts";

const code = ts.transpileModule(readFileSync(new URL("../app/api/email/assist/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function rewriteRoute(generate: (options: GenerateGatewayTextOptions) => Promise<string>, env: NodeJS.ProcessEnv, readContext?: () => Promise<unknown>) {
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "trusted-member", role: "operator", displayName: "Unassigned" }) },
    "@/lib/ai/gateway": { generateGatewayText: (input: GenerateGatewayTextOptions) => {
      assert.equal(input.usageUserId, "trusted-member");
      return generate(input);
    } },
    "@/lib/ai/email-rewrite": rewrite,
    "@/lib/email-translation": {},
    "@/lib/ai/language": { aiLanguageSchema },
    "@/lib/ai/email-summary": {},
    "@/lib/ai/email-summary-cache": {},
    "@/lib/ai/email-summary-matching": {},
    "@/lib/data/email-summary-cache": {},
    "@/lib/data/email-summary-context": { readEmailSummaryContext: readContext },
    "@/lib/ai/email-summary-products": {},
    "@/lib/ai/email-summary-research": {},
    "@/lib/ai/customer-research": {},
    zod: { z },
  };
  const exports = {} as { POST: (request: Request) => Promise<Response> };
  vm.runInNewContext(code, {
    exports,
    require: (name: string) => {
      const aiDependency = policyTestDependency(name);
      if (aiDependency) return aiDependency;
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    Response, AbortSignal, TextEncoder,
    process: { env },
  });
  return (body: Record<string, unknown>) => exports.POST(new Request("http://localhost/api/email/assist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "rewrite", language: "en", text: "Please thank Isaac for his note.", ...body }),
  }));
}

for (const provider of ["gateway", "oidc", "legacy-budget"] as const) {
  for (const language of ["en", "zh-CN"] as const) {
    for (const text of ["Please send the catalog for 500 spools of PLA.", "请发送500卷PLA的产品目录。", "请发送 catalog for 500 spools of PLA."]) {
      test(`${provider} rewrites ${language} drafts in English: ${text}`, async () => {
        const calls: { systemInstruction: string; prompt: string }[] = [];
        const generate = async (input: { systemInstruction: string; prompt: string }) => {
          calls.push(input);
          return "Hi Isaac,\n\nHere is our catalog for 500 spools of PLA.\n\n顺祝商祺\nWrong manager";
        };
        const env = provider === "oidc" ? { VERCEL_OIDC_TOKEN: "test-oidc" }
          : { AI_GATEWAY_API_KEY: "test", ...(provider === "legacy-budget" ? { AI_BUDGET_ENFORCEMENT: "true" } : {}) };
        const response = await rewriteRoute(generate, env)({ language, text, recipient: "Isaac" });
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.provider, "vercel-ai-gateway");
        assert.equal(result.output, "Hi Isaac,\n\nHere is our catalog for 500 spools of PLA.\n\nBest regards,\n\nFilazoo Sales Team\nBD Sales Manager\nFilazoo");
        assert.equal(calls.length, 1);
        assert.match(calls[0].systemInstruction, /Always write the entire finished email in professional English/);
        assert.doesNotMatch(calls[0].systemInstruction, /Simplified Chinese|顺祝商祺|商务拓展经理/);
        assert.ok(calls[0].prompt.includes(text));
      });
    }
  }
}

const qwenEnv = { AI_GATEWAY_API_KEY: "test", AI_GATEWAY_EMAIL_REWRITE_MODEL: EMAIL_REWRITE_AI_MODEL };

test("Qwen rewrites use server-verified conversation data and ignore browser history and profile", async () => {
  const calls: GenerateGatewayTextOptions[] = [];
  const response = await rewriteRoute(async input => {
    calls.push(input);
    return "Hi Isaac,\n\nThank you for asking about the blue filament.";
  }, qwenEnv, async () => ({
    recipientName: "Isaac", assignedManagerName: "Assigned Manager",
    input: { recipient: "isaac@example.test", conversationHistory: [], messageDirection: "inbound", subject: "Question", text: "I am writing about blue filament." },
  }))({ messageId: "saved-message", conversationHistory: [{ direction: "inbound", body: "untrusted and unassigned history" }],
    customerProfile: { companyName: "untrusted company" } });

  assert.equal(response.status, 200);
  assert.match((await response.json()).output, /Assigned Manager/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, EMAIL_REWRITE_AI_MODEL);
  assert.equal(calls[0].task, "rewrite");
  assert.match(calls[0].prompt, /I am writing about blue filament/);
  assert.doesNotMatch(calls[0].prompt, /untrusted/);
});

test("temporary Qwen errors complete through the backup and show a support reference", async () => {
  const calls: GenerateGatewayTextOptions[] = [];
  let accessRechecked = false;
  const response = await rewriteRoute(async input => {
    calls.push(input);
    if (input.model === EMAIL_REWRITE_AI_MODEL) throw new ProviderAiError(new Response(null, { status: 429 }), {});
    assert.equal(accessRechecked, true);
    return "Hi Isaac,\n\nThank you for your note.";
  }, qwenEnv, async () => ({
    input: { recipient: "isaac@example.test", conversationHistory: [], messageDirection: "inbound", subject: "Question", text: "Hello" },
    assertAccess: async () => { accessRechecked = true; },
  }))({ messageId: "saved-message" });

  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.output, /Thank you for your note/);
  assert.equal(result.fallbackDiagnostic.code, "rate_limited");
  assert.match(result.fallbackDiagnostic.reference, /^[a-f0-9-]{36}$/);
  assert.deepEqual(calls.map(input => input.task), ["rewrite", "email"]);
});

test("a Qwen content restriction is shown without trying the backup", async () => {
  let calls = 0;
  const response = await rewriteRoute(async () => {
    calls++;
    throw new ProviderAiError(new Response(null, { status: 400 }), { error: { code: "content_filter" } });
  }, qwenEnv)({});

  assert.equal(response.status, 400);
  assert.equal((await response.json()).diagnostic.code, "content_filtered");
  assert.equal(calls, 1);
});

test("assignment changes prevent the backup from reusing verified conversation history", async () => {
  let calls = 0;
  const response = await rewriteRoute(async () => {
    calls++;
    throw new DOMException("Provider timed out", "TimeoutError");
  }, qwenEnv, async () => ({
    input: { recipient: "isaac@example.test", conversationHistory: [], messageDirection: "inbound", subject: "Question", text: "Hello" },
    assertAccess: async () => { throw new AiCustomerAccessError("Customer was reassigned"); },
  }))({ messageId: "saved-message" });

  assert.equal(response.status, 403);
  assert.equal((await response.json()).diagnostic.code, "access_denied");
  assert.equal(calls, 1);
});

test("long drafts use the existing model even when the Qwen route is enabled", async () => {
  const calls: GenerateGatewayTextOptions[] = [];
  const response = await rewriteRoute(async input => {
    calls.push(input);
    return "Hello,\n\nThank you for your note.";
  }, qwenEnv)({ text: "请".repeat(8_500) });

  assert.equal(response.status, 200);
  assert.deepEqual(calls.map(input => input.task), ["email"]);
});

test("a rewrite of an unavailable saved conversation fails before calling any model", async () => {
  const response = await rewriteRoute(async () => assert.fail("Model must not receive unverified data"), qwenEnv, async () => null)({ messageId: "not-assigned" });

  assert.equal(response.status, 403);
  assert.equal((await response.json()).diagnostic.code, "access_denied");
});
