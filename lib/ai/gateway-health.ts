import { resolveGatewayTokenAsync } from "./provider-credentials.ts";

type GatewayProbeOptions = { signal?: AbortSignal; fetcher?: typeof fetch };

function fetchGatewayHealth(path: "/v1/credits" | "/v1/models?include_availability", token: string, options: GatewayProbeOptions = {}) {
  const signal = options.signal ? AbortSignal.any([AbortSignal.timeout(5_000), options.signal]) : AbortSignal.timeout(5_000);
  return (options.fetcher ?? fetch)(`https://ai-gateway.vercel.sh${path}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error", signal,
  });
}

export function fetchGatewayCredits(token: string, options?: GatewayProbeOptions) {
  return fetchGatewayHealth("/v1/credits", token, options);
}

/** The annotated catalog reports account admission without starting a generation. */
export async function checkGatewayAdmission(token: string, options?: GatewayProbeOptions) {
  try {
    const response = await fetchGatewayHealth("/v1/models?include_availability", token, options);
    if (!response.ok) return "unknown";
    const payload = await response.json() as { request_context_availability?: { http?: { status?: unknown } } } | null;
    const status = payload?.request_context_availability?.http?.status;
    if (status === "available") return "available";
    if (status === "unavailable") return "blocked";
  } catch { /* If the check fails, account admission is unverified. */ }
  return "unknown";
}

function creditState(value: unknown) {
  if (!(typeof value === "number" || (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value)))) return "unknown";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "unknown";
  return amount > 0 ? "available" : "empty";
}

export function gatewayCreditAvailability(payload: unknown) {
  const body = payload && typeof payload === "object" ? payload as { balance?: unknown; token_pass?: unknown } : {};
  const pass = body.token_pass;
  const tokenPass = pass == null ? "inactive" : typeof pass === "object" && "remaining" in pass ? creditState(pass.remaining) : "unknown";
  return { balance: creditState(body.balance), tokenPass } as const;
}

/** Authenticated, read-only probe. Does not generate content or spend credits. */
export async function verifyGatewayAccess(options: GatewayProbeOptions = {}) {
  const token = await resolveGatewayTokenAsync();
  if (!token) throw new Error("AI credentials are missing. Restore the Vercel login or configure an AI Gateway key.");
  const response = await fetchGatewayCredits(token, options);
  if (!response.ok) throw new Error(`AI Gateway rejected its live access check (HTTP ${response.status}). Review authentication, billing, and team access.`);
  const result = await response.json();
  if (result.balance !== undefined && Number.isFinite(Number(result.balance)) && Number(result.balance) <= 0) throw new Error("AI Gateway has no available credits. Review billing before running AI actions.");
}
