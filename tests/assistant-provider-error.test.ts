import test from "node:test";
import assert from "node:assert/strict";
import { assistantProviderError } from "../lib/ai/assistant-provider-error.ts";
import { aiFailureResponse, classifyAiFailure, ProviderAiError } from "../lib/ai/failure-server.ts";
import { localizeAiFailure, readAiFailureDiagnostic } from "../lib/ai/failure.ts";
import { budgetFailure } from "../lib/ai/budget.ts";

test("failure responses share a support reference with sanitized server logs", async t => {
  const log = t.mock.method(console, "error", () => {});
  const error = Object.assign(new Error("Provider rejected secret-token and PRIVATE CUSTOMER CONTENT"), {
    name: "APICallError", statusCode: 400, responseBody: "PRIVATE CUSTOMER CONTENT", requestBodyValues: { apiKey: "secret-token" },
  });
  const response = aiFailureResponse(error, "workspace_assistant");
  const body = await response.json();
  const line = String(log.mock.calls[0].arguments[0]);
  assert.match(line, /^AI request failed /);
  const logged = JSON.parse(line.slice("AI request failed ".length));
  assert.equal(response.status, 400);
  assert.equal(body.diagnostic.code, "invalid_input");
  assert.equal(body.diagnostic.reference, logged.reference);
  assert.equal(logged.code, "invalid_input");
  assert.match(logged.frames[0], /assistant-provider-error\.test\.ts:\d+:\d+/);
  assert.doesNotMatch(`${JSON.stringify(body)}\n${line}`, /secret-token|PRIVATE CUSTOMER CONTENT|responseBody|requestBodyValues/);
});

test("timeout and provider-authentication failures keep an actionable public reason", () => {
  assert.match(assistantProviderError(Object.assign(new Error("request timeout"), { name: "TimeoutError" })), /took too long/);
  assert.match(assistantProviderError(new Error("authentication failed")), /authentication failed/);
});

test("Gateway budget, Gateway credits, ambiguous 402 and workspace allowance are separate causes", () => {
  const response = new Response(null, { status: 402 });
  assert.equal(classifyAiFailure(new ProviderAiError(response, { error: { type: "quota_for_entity_exceeded" } })), "gateway_budget");
  assert.equal(classifyAiFailure(new ProviderAiError(response, { error: { code: "insufficient_funds" } })), "gateway_credits");
  assert.equal(classifyAiFailure(new ProviderAiError(response, { error: { message: "Billing problem" } })), "gateway_billing");
  assert.equal(classifyAiFailure(budgetFailure("credits_exhausted")), "crm_credits");
  assert.equal(classifyAiFailure(budgetFailure("user_daily")), "crm_daily_member");
  assert.equal(classifyAiFailure(budgetFailure("workspace_monthly")), "crm_monthly_workspace");
});

test("SDK wrappers preserve the specific cause of a provider response or local wallet rejection", () => {
  const gatewayError = (cause: unknown) => Object.assign(new Error("Gateway request failed", { cause }), { name: "GatewayInternalServerError", statusCode: 500 });
  assert.equal(classifyAiFailure(gatewayError({ statusCode: 402, data: { error: { type: "quota_for_entity_exceeded" } } })), "gateway_budget");
  assert.equal(classifyAiFailure(gatewayError({ statusCode: 403, data: { error: { type: "customer_verification_required" } } })), "payment_verification");
  assert.equal(classifyAiFailure(gatewayError(budgetFailure("user_daily"))), "crm_daily_member");
  assert.equal(classifyAiFailure(gatewayError(new Error("fetch failed"))), "network");
});

test("browser parsing accepts only known failure codes and generates copy from the locale", () => {
  const diagnostic = readAiFailureDiagnostic({ code: "gateway_budget", message: "private customer input", retryable: true, reference: "arbitrary text" })!;
  assert.equal(diagnostic.retryable, false);
  assert.equal(diagnostic.reference, undefined);
  assert.match(localizeAiFailure(diagnostic, "zh-CN").message, /支出预算/);
  assert.doesNotMatch(diagnostic.message, /private customer input/);
  assert.equal(readAiFailureDiagnostic({ code: "constructor" }), undefined);
});
