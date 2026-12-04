import { randomUUID } from "node:crypto";
import { createAiFailureDiagnostic, type AiFailureCode } from "./failure.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function httpStatus(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 400 && value < 600 ? value : undefined;
}

function providerCode(payload: unknown, source: "gateway" | "provider"): AiFailureCode | undefined {
  const response = record(payload);
  const error = record(response.error);
  const codes = [error.code, error.type, response.code, response.type].filter((code): code is string => typeof code === "string");
  if (codes.some(code => code === "quota_for_entity_exceeded")) return "gateway_budget";
  if (codes.some(code => code === "insufficient_funds")) return source === "gateway" ? "gateway_credits" : "provider_billing";
  if (codes.some(code => code === "customer_verification_required")) return "payment_verification";
  if (codes.some(code => ["insufficient_quota", "billing_hard_limit_reached"].includes(code))) return "provider_billing";
  if (codes.some(code => ["context_length_exceeded", "context_window_exceeded", "prompt_too_long", "input_too_large"].includes(code))) return "context_limit";
  if (codes.some(code => ["model_not_found", "model_not_available", "unsupported_country_region_territory"].includes(code))) return "model_unavailable";
  if (codes.some(code => ["content_filter", "content_policy_violation", "safety"].includes(code))) return "content_filtered";
  if (codes.some(code => ["rate_limit_exceeded", "rate_limit_error"].includes(code))) return "rate_limited";
  if (codes.some(code => ["invalid_api_key", "authentication_error"].includes(code))) return "provider_auth";
}

function providerHttpCode(status: number, source: "gateway" | "provider"): AiFailureCode | undefined {
  switch (status) {
    case 400: case 405: case 415: case 422: return "invalid_input";
    case 401: return "provider_auth";
    case 402: return source === "gateway" ? "gateway_billing" : "provider_billing";
    case 403: return "provider_access";
    case 404: return "model_unavailable";
    case 408: case 504: return "timeout";
    case 413: return "context_limit";
    case 429: return "rate_limited";
  }
  if (status >= 500) return "provider_unavailable";
}

function providerReference(value: unknown) {
  return typeof value === "string" && /^(?:gen|req)_[a-zA-Z0-9_-]{6,100}$/.test(value) ? value : undefined;
}

export class ProviderAiError extends Error {
  readonly statusCode: number;
  readonly code: AiFailureCode;
  readonly providerReference?: string;

  constructor(response: Response, payload: unknown, source: "gateway" | "provider" = "gateway") {
    const code = providerCode(payload, source) ?? providerHttpCode(response.status, source) ?? "provider_unavailable";
    const diagnostic = createAiFailureDiagnostic(code);
    super(`${diagnostic.message} ${diagnostic.action}`);
    this.name = "ProviderAiError";
    this.code = code;
    this.statusCode = httpStatus(response.status) ?? 502;
    this.providerReference = providerReference(record(payload).generationId) ?? providerReference(record(payload).id) ?? providerReference(response.headers.get("x-request-id"));
  }
}

function legacyFailure(name: string, message: string, status?: number): AiFailureCode | undefined {
  if (name === "AiBudgetError") {
    if (/subscription/i.test(message)) return "crm_subscription";
    if (/not enough AI credits/i.test(message)) return "crm_credits";
    if (/paused for your account/i.test(message)) return "access_denied";
    if (/zero allowance/i.test(message)) return "crm_allowance_paused";
    if (/your (?:remaining )?daily AI allowance/i.test(message)) return "crm_daily_member";
    if (/workspace (?:remaining )?daily AI allowance/i.test(message)) return "crm_daily_workspace";
    if (/workspace (?:remaining )?monthly AI budget/i.test(message)) return "crm_monthly_workspace";
    if (status === 503) return /not configured|configuration|migrations/i.test(message) ? "configuration" : "crm_allowance_unavailable";
    return "crm_allowance";
  }
  if (name === "AiPolicyError") return "access_denied";
  if (/credits or spending budget/i.test(message)) return "gateway_billing";
  if (/AI Gateway (?:has no available credits|credit balance is too low)|\binsufficient_funds\b/i.test(message)) return "gateway_credits";
  if (/\bquota_for_entity_exceeded\b/i.test(message)) return "gateway_budget";
  if (/\bcustomer_verification_required\b/i.test(message)) return "payment_verification";
  if (/AI Gateway access is blocked/i.test(message)) return "provider_access";
  if (/AbortError|TimeoutError/.test(name) || /\b(?:timed?\s*out|timeout|ETIMEDOUT)\b/i.test(message)) return "timeout";
  if (/location is not supported|unsupported (?:user )?location|region is not supported/i.test(message)) return "model_unavailable";
  if (/authentication (?:failed|has expired)|invalid.*(?:api key|token)|expired.*token|credentials could not be refreshed/i.test(message)) return "provider_auth";
  if (/(?:AI(?: Gateway| assistance| provider| auto-reply)?|Public web research) is not configured|AI credentials are missing|an AI provider.*configured/i.test(message)) return "configuration";
  if (/AI Gateway is busy|rate limit exceeded/i.test(message)) return "rate_limited";
  if (/incomplete response|empty response|no output generated|no object generated/i.test(message)) return "incomplete_output";
  if (/credit card|billing|insufficient credits|payment required/i.test(message)) return "provider_billing";
  if (/fetch failed|network error|ENOTFOUND|ECONNRESET|ECONNREFUSED|UND_ERR_SOCKET/i.test(message)) return "network";
  if (/AI provider is temporarily unavailable|AI Gateway could not/i.test(message)) return "provider_unavailable";
}

function identifyFailure(error: unknown) {
  let fallback: { code: AiFailureCode; status?: number; providerReference?: string } | undefined;
  let gateway = false;
  const seen = new Set<unknown>();
  for (let current = error; current && typeof current === "object" && !seen.has(current) && seen.size < 8; current = record(current).cause ?? record(current).lastError) {
    seen.add(current);
    if (current instanceof ProviderAiError) return { code: current.code, status: current.statusCode, providerReference: current.providerReference };
    const value = record(current);
    const name = typeof value.name === "string" ? value.name : "";
    const message = typeof value.message === "string" ? value.message : "";
    const status = httpStatus(value.statusCode) ?? httpStatus(value.status);
    const reference = providerReference(value.generationId) ?? providerReference(record(value.responseHeaders)["x-request-id"]);
    const legacy = legacyFailure(name, message, status);
    if (name === "AiBudgetError" || name === "AiPolicyError") return { code: legacy ?? "unknown", status };
    // The SDK can wrap the actual provider type and 402 in a generic Gateway error.
    gateway ||= name.startsWith("Gateway") || typeof value.url === "string" && /^https:\/\/ai-gateway\.vercel\.sh(?:\/|$)/.test(value.url);
    const source = gateway ? "gateway" : "provider";
    const exact = providerCode(value.data, source) ?? providerCode(value, source);
    if (exact) return { code: exact, status, providerReference: reference };
    const code = legacy ?? (status ? providerHttpCode(status, source) : undefined);
    if (code && (!fallback || fallback.code === "provider_unavailable")) fallback = { code, status, providerReference: reference };
  }
  return fallback ?? { code: "unknown" as const };
}

function failureFrames(error: unknown) {
  const stack = record(error).stack;
  if (typeof stack !== "string") return;
  // Keep source locations only, without the exception message or absolute paths.
  const frames = stack.split("\n").slice(1, 15).flatMap(line => {
    const frame = /^\s+at\s+.*[\\/]([\w.-]+\.[jt]sx?:\d+:\d+)\)?$/.exec(line);
    return frame ? [frame[1]] : [];
  }).slice(0, 4);
  return frames.length ? frames : undefined;
}

type AiFailureOptions = { code?: AiFailureCode; status?: number; headers?: HeadersInit };

export function aiFailure(error: unknown, feature: string, options: AiFailureOptions = {}) {
  const identified = identifyFailure(error);
  const diagnostic = createAiFailureDiagnostic(options.code ?? identified.code, randomUUID());
  const status = options.status ?? identified.status ?? 502;
  // The Next development log can discard object arguments, including the support reference.
  console.error(`AI request failed ${JSON.stringify({
    reference: diagnostic.reference,
    feature,
    code: diagnostic.code,
    status,
    providerStatus: identified.status,
    providerReference: identified.providerReference,
    frames: failureFrames(error),
  })}`);
  return { error: `${diagnostic.message} ${diagnostic.action}`, diagnostic, status };
}

export function aiFailureResponse(error: unknown, feature: string, options: AiFailureOptions = {}) {
  const { status, ...body } = aiFailure(error, feature, options);
  const headers = new Headers(options.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(body, { status, headers });
}

export function classifyAiFailure(error: unknown): AiFailureCode {
  return identifyFailure(error).code;
}
