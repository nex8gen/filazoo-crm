import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { portalRequestHost } from "../lib/portal-domains.ts";
import * as websitePerformance from "../lib/website-performance.ts";
import { workspaceIdSchema } from "../lib/workspaces.ts";

const require = createRequire(import.meta.url);
const workspaceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const sessionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const site = "https://website.example.com";

function load<T>(filename: string, imports: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const exports = {};
  const source = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports, Buffer, Request, Response, TextDecoder, URL, ...globals,
    require: (name: string) => imports[name] ?? require(name),
  });
  return exports as T;
}

function loadTokens(date = Date) {
  return load<typeof import("../lib/website-performance-token.ts")>("lib/website-performance-token.ts", {
    "server-only": {},
    "./customer-portal-links": { customerPortalSecret: () => "separate-website-collection-test-secret" },
    "./portal-domains": { portalRequestHost },
    "./workspaces": { workspaceIdSchema },
  }, { Date: date });
}

test("dashboard refresh reads only an eligible signed-in workspace", async () => {
  let viewer: { id: string; workspaceId: string } | null = null;
  let eligible = false;
  const reads: number[] = [];
  const metrics = { lcp_ms: 140, inp_ms: null, cls: 0, sessions: 1 };
  const summary: websitePerformance.WebsitePerformanceSummary = { ...metrics, trend: [metrics] };
  const { GET } = load<typeof import("../app/api/customer-portal/website-performance/route.ts")>("app/api/customer-portal/website-performance/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/billing/feature-access": { workspaceHasFeature: async () => eligible },
    "@/lib/data/website-performance": { readWebsitePerformance: async (days: number) => { reads.push(days); return summary; } },
    "@/lib/website-performance": websitePerformance,
    "@/lib/workspace-context": { withWorkspaceViewer: async (_viewer: unknown, read: () => Promise<unknown>) => read() },
  });
  const request = (workspace = workspaceId, query = "") => new Request(`https://crm.example.com/api/customer-portal/website-performance?workspace=${workspace}${query}`);
  assert.equal((await GET(request())).status, 401);
  viewer = { id: sessionId, workspaceId };
  assert.equal((await GET(request(sessionId))).status, 409);
  assert.equal((await GET(request())).status, 403);
  assert.deepEqual(reads, []);
  eligible = true;
  for (const query of ["&days=", "&days=90", "&days=7.0", "&days=7&days=14"]) {
    assert.equal((await GET(request(workspaceId, query))).status, 400);
  }
  assert.deepEqual(reads, []);
  const response = await GET(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), summary);
  for (const days of websitePerformance.WEBSITE_PERFORMANCE_PERIODS) {
    assert.equal((await GET(request(workspaceId, `&days=${days}`))).status, 200);
  }
  assert.deepEqual(reads, [30, 7, 14, 30]);
});

test("the 30-day totals remain available while the trend RPC rolls out", async () => {
  const calls: [string, number | undefined][] = [];
  const totals = { lcp_ms: 140, inp_ms: null, cls: 0, sessions: 1 };
  const missingFunction = { code: "PGRST202" };
  const { readWebsitePerformance } = load<typeof import("../lib/data/website-performance.ts")>("lib/data/website-performance.ts", {
    "server-only": {},
    "../website-performance": websitePerformance,
    "../workspace-context": {},
    "../supabase/admin": {
      createSupabaseAdmin: () => ({ rpc: (name: string, args?: { p_days: number }) => {
        calls.push([name, args?.p_days]);
        return { single: async () => name === "read_workspace_website_performance" ? { data: totals } : { error: missingFunction } };
      } }),
    },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await readWebsitePerformance())), { ...totals, trend: [] });
  await assert.rejects(() => readWebsitePerformance(7), error => error === missingFunction);
  assert.deepEqual(calls, [
    ["read_workspace_website_performance_period", 30],
    ["read_workspace_website_performance", undefined],
    ["read_workspace_website_performance_period", 7],
  ]);
});

test("the collection ticket binds its workspace, normalized website host and expiry", () => {
  let now = Date.UTC(2026, 11, 4);
  class Clock extends Date { static override now() { return now; } }
  const { mintWebsitePerformanceToken, verifyWebsitePerformanceToken } = loadTokens(Clock);
  const token = mintWebsitePerformanceToken(workspaceId.toUpperCase(), "Website.Example.com.:443");
  assert.equal(verifyWebsitePerformanceToken(token, "website.example.com")?.workspaceId, workspaceId);
  assert.equal(verifyWebsitePerformanceToken(token, "another.example.com"), null);
  assert.equal(verifyWebsitePerformanceToken(token.replace(workspaceId, sessionId), "website.example.com"), null);
  now += 24 * 60 * 60 * 1000;
  assert.equal(verifyWebsitePerformanceToken(token, "website.example.com"), null);
});

test("the collector accepts valid measurements and honors browser privacy settings, size limits and throttling", async () => {
  const tokens = loadTokens();
  const calls: { workspace: string; event: { kind: string; id: string; value?: number }; key: string }[] = [];
  let allowed = true;
  const { POST } = load<typeof import("../app/api/customer/website-performance/route.ts")>("app/api/customer/website-performance/route.ts", {
    "@/lib/website-performance-token": tokens,
    "@/lib/data/website-performance": { recordWebsitePerformance: async (workspace: string, event: (typeof calls)[number]["event"], key: string) => {
      calls.push({ workspace, event: { ...event }, key });
      return allowed;
    } },
  }, { process: { env: { VERCEL: "1" } } });
  const token = tokens.mintWebsitePerformanceToken(workspaceId, "website.example.com");
  const post = async (body: unknown, headers: HeadersInit = {}) => {
    const requestHeaders = new Headers({ Origin: site, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", "x-vercel-forwarded-for": "203.0.113.1" });
    new Headers(headers).forEach((value, key) => requestHeaders.set(key, value));
    return (await POST(new Request(`${site}/api/customer/website-performance`, { method: "POST", headers: requestHeaders, body: JSON.stringify(body) }))).status;
  };
  const session = { token, kind: "session", id: sessionId.toUpperCase() };
  assert.equal(await post(session), 204);
  assert.equal(await post({ token, kind: "CLS", id: "v5-1-2", value: 0 }), 204);
  assert.deepEqual(calls.map(({ event }) => event), [{ kind: "session", id: sessionId }, { kind: "CLS", id: "v5-1-2", value: 0 }]);
  assert.ok(calls.every(({ workspace, key }) => workspace === workspaceId && /^[a-f0-9]{64}$/.test(key)));
  assert.equal(calls[0].key, calls[1].key);
  assert.equal(await post(session, { Origin: "https://another.example.com" }), 403);
  assert.equal(await post({ ...session, token: "invalid" }), 403);
  assert.equal(await post(session, { "Sec-GPC": "1" }), 204);
  assert.equal(await post(session, { DNT: "1" }), 204);
  assert.equal(await post({ ...session, workspaceId: sessionId }), 400);
  assert.equal(await post({ token, kind: "INP", id: "v5-1-2", value: -1 }), 400);
  assert.equal(await post("x".repeat(1024)), 413);
  assert.equal(calls.length, 2);
  allowed = false;
  assert.equal(await post(session), 429);
});
