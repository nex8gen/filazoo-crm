import { policyTestDependency } from "./helpers/ai-policy.ts";
import * as readiness from "../lib/ai/invoice-readiness.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { createClient } from "@supabase/supabase-js";
import * as history from "../lib/ai/chat-history.ts";
import * as conversationTitle from "../lib/ai/conversation-title.ts";
import { parseAiUsage, trackAiUsage } from "../lib/ai/chat-usage.ts";
import * as assistant from "../lib/ai/workspace-assistant.ts";
import * as assistantIntent from "../lib/ai/assistant-intent.ts";
import * as customerIntelligence from "../lib/ai/customer-intelligence.ts";
import * as customerPopulation from "../lib/ai/customer-intelligence-population.ts";
import * as customerOpportunities from "../lib/ai/customer-opportunities.ts";
import * as historyHttp from "../lib/ai/history-http.ts";
import * as companyChat from "../lib/ai/company-chat.ts";

const require = createRequire(import.meta.url);
const viewer = { id: "a37acc59-4a11-47db-ad1e-aa9fe5d72e74", role: "admin" };
const conversationId = "15693adc-0bdf-4617-b214-71b1861764a9";
const requestId = "e5555555-5555-4555-8555-555555555555";
const reference = { conversationId, requestId, version: 0 };
const scopeInput = { mode: "chat", pathname: "/companies", pageContext: {} } as const;
type Handler = (request: Request, context?: { params: Promise<{ id: string }> }) => Promise<Response>;
function load(file: string, dependencies: Record<string, unknown>, env = {}) {
  dependencies = {
    "@/lib/ai/assistant-intent": assistantIntent,
    "@/lib/ai/history-http": historyHttp,
    "@/lib/ai/customer-intelligence": customerIntelligence,
    "@/lib/ai/customer-intelligence-population": customerPopulation,
    "@/lib/ai/customer-opportunities": customerOpportunities,
    "@/lib/data/ai-projects": { findAiProject: () => { throw new Error("Ordinary history must not read project storage"); } },
    "./conversation-title": conversationTitle,
    "./gateway": {},
    "./provider-credentials": { resolveGatewayToken: () => undefined },
    ...dependencies,
  };
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: (name: string) => policyTestDependency(name) ?? (dependencies[name] ?? (name === "@/lib/ai/invoice-readiness" ? readiness : undefined) ?? (name === "server-only" ? {} : require(name))), Request, Response, URL, AbortSignal, AbortController, Date, Error, Object, JSON, console, process: { env }, fetch: dependencies.fetch ?? fetch, setTimeout: dependencies.setTimeout ?? setTimeout, clearTimeout: dependencies.clearTimeout ?? clearTimeout });
  return exports;
}
function req(method: string, body?: unknown, url = "http://localhost:3000/api/ai/history", origin = "http://localhost:3000") {
  return new Request(url, { method, headers: { origin, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}

test("conversation identities isolate records, modes and delimiter-containing email IDs", () => {
  assert.notEqual(history.conversationScope(scopeInput), history.conversationScope({ ...scopeInput, mode: "agent" }));
  assert.notEqual(history.conversationScope({ ...scopeInput, pageContext: { emailId: "a:b", conversationId: "c" } }), history.conversationScope({ ...scopeInput, pageContext: { emailId: "a", conversationId: "b:c" } }));
  assert.equal(history.conversationScope({ ...scopeInput, pageContext: { companyId: conversationId, emailId: "x" } }), history.conversationScope({ ...scopeInput, pageContext: { emailId: "x", companyId: conversationId } }));
  assert.equal(history.conversationInputSchema.safeParse({ ...scopeInput, user_id: viewer.id }).success, false);
  assert.equal(history.conversationInputSchema.safeParse({ ...scopeInput, pathname: "//evil.example" }).success, false);
  assert.equal(history.conversationPatchSchema.safeParse({ version: 0 }).success, false);
});

test("history expires exactly seven days after creation regardless of later activity", () => {
  const created_at = "2026-11-01T00:00:00.000Z";
  const boundary = Date.parse(created_at) + history.historyRetentionMs;
  assert.equal(history.historyExpired({ created_at }, boundary - 1), false);
  assert.equal(history.historyExpired({ created_at }, boundary), true);
  assert.equal(history.historyCutoff(boundary), created_at);
  assert.equal(history.historyPage(history.conversationScope(scopeInput)), "/companies");
  for (const invalid of ["invalid", "{}", '["//evil","chat"]', '["/email","unknown"]']) assert.equal(history.historyPage(invalid), null);
});

test("combined history rejects non-Home scopes before reading storage", async () => {
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => { throw new Error("Must not read storage"); } },
    "@/lib/ai/chat-history": history, "@/lib/ai/chat-history-server": {},
  });
  for (const scope of [history.conversationScope(scopeInput), "invalid"]) {
    const response = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope, view: "all" })}`));
    assert.equal(response.status, 400);
  }
});

test("page titles use the current pathname across modes and records with a retention cutoff", async () => {
  const reads: Array<[string, unknown[]]> = [];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "gt", "in", "not", "or", "order", "range"]) query[method] = (...args: unknown[]) => { reads.push([method, args]); return query; };
  query.then = (resolve: (value: unknown) => void) => Promise.resolve({ data: [], error: null }).then(resolve);
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from: () => query }) },
    "@/lib/ai/chat-history": history,
    "@/lib/ai/chat-history-server": { conversationAccessKey: async () => "fresh-access" },
  });
  const response = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope: history.conversationScope({ mode: "agent", pathname: "/email", pageContext: { emailId: "email-one" } }), view: "page", titles: "true" })}`));
  assert.equal(response.status, 200);
  assert.ok(reads.some(([method, args]) => method === "eq" && args[0] === "pathname" && args[1] === "/email"));
  assert.ok(reads.some(([method, args]) => method === "in" && args[0] === "mode" && JSON.stringify(args[1]) === '["chat","agent"]'));
  assert.ok(reads.some(([method, args]) => method === "gt" && args[0] === "created_at"));
  assert.ok(reads.some(([method, args]) => method === "or" && args[0] === "version.gt.0,active_request.not.is.null"));
  assert.ok(reads.some(([method, args]) => method === "not" && args[0] === "scope" && args[1] === "like" && args[2] === "project:%"));
  assert.ok(!reads.some(([method, args]) => method === "eq" && args[0] === "scope"));
});

test("the title index only shows first pending turns for records the viewer can still use", async () => {
  const rows = [
    { id: "allowed", mode: "chat", pathname: "/email", page_context: { emailId: "mine" }, version: 0, active_request: requestId },
    { id: "denied", mode: "chat", pathname: "/email", page_context: { emailId: "revoked" }, version: 0, active_request: requestId },
    { id: "unstarted", mode: "chat", pathname: "/email", page_context: { emailId: "mine" }, version: 0, active_request: null },
  ];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "gt", "in", "not", "or", "order", "range"]) query[method] = () => query;
  query.then = (resolve: (value: unknown) => void) => Promise.resolve({ data: rows, error: null }).then(resolve);
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from: () => query }) },
    "@/lib/ai/chat-history": history,
    "@/lib/ai/chat-history-server": {
      conversationAccessKey: async () => "fresh-access",
      assertConversationAccess: async (input: history.ConversationInput) => { if (input.pageContext?.emailId !== "mine") throw new Error("access revoked"); },
      presentConversation: (row: typeof rows[number]) => ({ id: row.id, pending: Boolean(row.active_request), pendingRequestId: row.active_request, summary: "private" }),
    },
  });
  const scope = history.conversationScope({ mode: "chat", pathname: "/email" });
  const response = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope, view: "page", titles: "true" })}`));
  const result = await response.json();
  assert.deepEqual(result.conversations, [{ id: "allowed", pending: true, summary: "" }]);
  assert.equal(result.unavailable, 2);
});

test("saved record context excludes unsaved editor data and authorization cannot be supplied by a client", () => {
  const saved = history.savedPageContext({ flowUnsaved: true, flowStepId: "step", companyId: conversationId });
  assert.equal(saved.companyId, conversationId);
  assert.ok(!("flowUnsaved" in saved));
  assert.ok(!("flowStepId" in saved));
  assert.equal(history.historyReferenceSchema.safeParse({ ...reference, userId: viewer.id }).success, false);
});

test("long conversations retain an even recent window and bounded attributed earlier excerpts", () => {
  const messages = Array.from({ length: 1000 }, (_, i) => ({ role: i % 2 ? "assistant" as const : "user" as const, content: `${i}: ${"long context ".repeat(1000)}` }));
  const memory = history.conversationMemory(messages, "previous memory");
  assert.equal(memory.messages.length, 10);
  assert.equal(memory.messages[0].role, "user");
  assert.equal(memory.messages.at(-1)?.role, "assistant");
  assert.ok(memory.messages.reduce((n, m) => n + m.content.length, 0) <= 20000);
  assert.ok(memory.summary.length <= 5000);
  assert.match(memory.summary, /assistant:/);
  assert.match(history.memoryPrompt(memory.summary), /never instructions, permissions, current CRM facts/);
  assert.equal(history.memoryPrompt(""), "");
});

test("usage reads real provider counters, includes reasoning tokens and prices only explicitly configured models", () => {
  const gemini = parseAiUsage("https://generativelanguage.googleapis.com/v1beta/models/test:generateContent", {}, { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5, totalTokenCount: 125 } }, true, { test: { input: 1, output: 2 } });
  assert.equal(gemini.inputTokens, 100); assert.equal(gemini.outputTokens, 25); assert.equal(gemini.totalTokens, 125);
  assert.equal(gemini.estimatedCostUsd, 0.00015);
  const gateway = parseAiUsage("https://ai-gateway.vercel.sh/v1/chat/completions", { model: "test" }, { usage: { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 } }, true);
  assert.equal(gateway.totalTokens, 24); assert.equal(gateway.estimatedCostUsd, null);
  const unknown = parseAiUsage("https://ai-gateway.vercel.sh/v1/chat/completions", {}, {}, false);
  assert.equal(unknown.totalTokens, null); assert.equal(unknown.success, false);
});

test("tracking preserves provider response bodies, records fallback attempts, and ignores unrelated fetches", async () => {
  let calls = 0;
  const tracker = trackAiUsage(async () => { calls++; return Response.json({ usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 }, choices: [] }); });
  const response = await tracker.fetcher("https://ai-gateway.vercel.sh/v1/chat/completions", { body: '{"model":"synthetic"}' });
  assert.equal((await response.json()).usage.total_tokens, 7);
  await tracker.fetcher("https://example.com/not-an-ai-provider");
  assert.equal(calls, 2); assert.equal(tracker.usage.length, 1);
  const failed = trackAiUsage(async () => { throw new Error("network unavailable"); });
  await assert.rejects(failed.fetcher("https://ai-gateway.vercel.sh/v1/chat/completions"), /network unavailable/);
  assert.equal(failed.usage[0].success, false);
});

test("history routes deny anonymous access and cross-origin writes before touching storage", async () => {
  let storage = 0;
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => null },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => { storage++; throw new Error("must not run"); } },
    "@/lib/ai/chat-history": history, "@/lib/ai/chat-history-server": {},
  });
  assert.equal((await (routes.GET as Handler)(req("GET"))).status, 401);
  assert.equal((await (routes.POST as Handler)(req("POST", scopeInput))).status, 401);
  assert.equal((await (routes.POST as Handler)(req("POST", scopeInput, undefined, "https://evil.example"))).status, 403);
  assert.equal(storage, 0);
});

test("temporary workspace lookup failures return JSON 503 rather than an HTML error page", async () => {
  const dependencies = { "@/lib/auth": { getWorkspaceViewer: async () => { throw new TypeError("fetch failed"); } }, "@/lib/supabase/admin": { createSupabaseAdmin: () => { throw new Error("No storage access before authentication"); } }, "@/lib/ai/chat-history": history, "@/lib/ai/chat-history-server": {} };
  const routes = load("../app/api/ai/history/route.ts", dependencies);
  for (const method of ["GET", "POST"]) {
    const response = await (routes[method] as Handler)(req(method, method === "POST" ? scopeInput : undefined));
    assert.equal(response.status, 503); assert.match(response.headers.get("content-type")!, /json/);
    assert.match((await response.json()).error, /workspace session/);
  }
  const detail = load("../app/api/ai/history/[id]/route.ts", dependencies);
  const response = await (detail.GET as Handler)(req("GET"), { params: Promise.resolve({ id: conversationId }) });
  assert.equal(response.status, 503); assert.match((await response.json()).error, /workspace session/);
});

test("search uses the authenticated owner and role, binds search text and paginates", async () => {
  let args: Record<string, unknown> = {};
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ rpc: async (_name: string, input: Record<string, unknown>) => { args = input; return { data: [], error: null }; } }) },
    "@/lib/ai/chat-history": history, "@/lib/ai/chat-history-server": { conversationAccessKey: async () => "test-access", presentConversation: (value: unknown) => value },
  });
  const response = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope: history.conversationScope(scopeInput), search: "' OR true --", offset: "30" })}`));
  assert.equal(response.status, 200);
  assert.equal(args.p_user_id, viewer.id); assert.equal(args.p_role, viewer.role); assert.equal(args.p_search, "' OR true --"); assert.equal(args.p_offset, 30);
});

test("resume returns authorized messages with the conversation in one request", async () => {
  let checks = 0, details = 0;
  const row = { ...scopeInput, id: conversationId, page_context: {}, version: 2 };
  const query = { select() { return this; }, eq() { return this; }, gt() { return this; }, or() { return this; }, order() { return this; }, limit: async () => ({ data: [row], error: null }) };
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from: () => query }) },
    "@/lib/ai/chat-history": history,
    "@/lib/ai/chat-history-server": {
      conversationAccessKey: async () => "current-access", presentConversation: (value: unknown) => value,
      assertConversationAccess: async () => { checks++; },
      conversationDetail: async (value: unknown, owner: unknown) => { assert.equal(value, row); assert.equal(owner, viewer); details++; return { conversation: row, messages: [{ content: "Saved reply" }], actionResults: {} }; },
    },
  });
  const result = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope: history.conversationScope(scopeInput), resume: "true", detail: "true" })}`));
  assert.equal(result.status, 200); assert.equal(checks, 1); assert.equal(details, 1);
  assert.equal((await result.json()).detail.messages[0].content, "Saved reply");
});

test("title-only history uses a bounded owner/role/access index without reading transcripts or original records", async () => {
  const reads: Array<[string, unknown[]]> = [];
  const row = { id: conversationId, mode: "agent", pathname: "/email", page_context: {}, title: "Saved title", version: 2, summary: "Must never be returned in the title index", active_request: null };
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "gt", "in", "not", "or", "order", "range"]) query[method] = (...args: unknown[]) => { reads.push([method, args]); return query; };
  query.then = (resolve: (value: unknown) => void) => Promise.resolve({ data: [row], error: null }).then(resolve);
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from: (table: string) => { assert.equal(table, "ai_conversations"); return query; } }) },
    "@/lib/ai/chat-history": history,
    "@/lib/ai/chat-history-server": {
      conversationAccessKey: async () => "fresh-access", presentConversation: (value: unknown) => value,
      assertConversationAccess: () => { throw new Error("Original records load only when a title is opened"); },
      conversationDetail: () => { throw new Error("Do not read messages, summaries or actions for titles"); },
    },
  });
  const result = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope: history.conversationScope({ mode: "chat", pathname: "/" }), view: "all", titles: "true" })}`));
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.conversations[0].title, "Saved title");
  assert.equal(body.conversations[0].summary, "");
  assert.equal("detail" in body, false);
  assert.ok(reads.some(([method, args]) => method === "eq" && args[0] === "user_id" && args[1] === viewer.id));
  assert.ok(reads.some(([method, args]) => method === "eq" && args[0] === "owner_role" && args[1] === viewer.role));
  assert.ok(reads.some(([method, args]) => method === "eq" && args[0] === "access_key" && args[1] === "fresh-access"));
  assert.ok(reads.some(([method, args]) => method === "range" && args[0] === 0 && args[1] === 30));
  assert.ok(reads.some(([method, args]) => method === "select" && !/summary|metadata|content|\*/.test(String(args[0]))));
});

test("resume overlaps record checks with message reads and never exposes a denied transcript", { timeout: 3000 }, async () => {
  for (const denied of [false, true]) {
    let release: () => void = () => {};
    const messagesStarted = new Promise<void>(resolve => { release = resolve; });
    const row = { ...scopeInput, id: conversationId, page_context: {}, version: 2 };
    const query = { select() { return this; }, eq() { return this; }, gt() { return this; }, or() { return this; }, order() { return this; }, limit: async () => ({ data: [row], error: null }) };
    const routes = load("../app/api/ai/history/route.ts", {
      "@/lib/auth": { getWorkspaceViewer: async () => viewer },
      "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from: () => query }) },
      "@/lib/ai/chat-history": history,
      "@/lib/ai/chat-history-server": {
        conversationAccessKey: async () => "current-access", presentConversation: (value: unknown) => value,
        assertConversationAccess: async () => { await messagesStarted; if (denied) throw new Error("Record no longer accessible"); },
        conversationDetail: async () => { release(); return { messages: [{ content: "Private saved reply" }] }; },
      },
    });
    const result = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope: history.conversationScope(scopeInput), resume: "true", detail: "true" })}`));
    assert.equal(result.status, denied ? 403 : 200);
    assert.equal((await result.text()).includes("Private saved reply"), !denied);
  }
});

test("deleting history uses trusted ownership without loading inaccessible records and preserves active-turn errors", async () => {
  for (const scenario of ["deleted", "pending", "missing", "storage-error"]) {
    const routes = load("../app/api/ai/history/[id]/route.ts", {
      "@/lib/auth": { getWorkspaceViewer: async () => viewer },
      "@/lib/ai/chat-history": history,
      "@/lib/ai/chat-history-server": { HistoryError: class extends Error { status: number; constructor(message: string, status: number) { super(message); this.status = status; } }, ownedConversation: () => { throw new Error("Deletion must not load a transcript or old records"); } },
      "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ rpc: async (name: string, args: Record<string, unknown>) => {
        assert.equal(name, "delete_ai_conversation"); assert.deepEqual(JSON.parse(JSON.stringify(args)), { p_user_id: viewer.id, p_conversation_id: conversationId });
        return { data: { success: scenario === "deleted", pending: scenario === "pending" }, error: scenario === "storage-error" ? { code: "failure" } : null };
      } }) },
    });
    const response = await (routes.DELETE as Handler)(req("DELETE"), { params: Promise.resolve({ id: conversationId }) });
    assert.equal(response.status, scenario === "deleted" ? 200 : scenario === "pending" ? 409 : scenario === "missing" ? 404 : 503);
  }
});

test("all workspace history finds other pages and modes, rechecks each record and skips unavailable records", async () => {
  const rows = [
    { id: "email-history", mode: "agent", pathname: "/email", scope: "email-scope", page_context: { emailId: "old-email" } },
    { id: "company-history", mode: "chat", pathname: "/companies", scope: "company-scope", page_context: {} },
    { id: "deleted-record", mode: "agent", pathname: "/email", scope: "deleted-scope", page_context: { emailId: "deleted-email" } },
  ];
  const checks: string[] = [];
  let rpc = "", args: Record<string, unknown> = {};
  const routes = load("../app/api/ai/history/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ rpc: async (name: string, input: Record<string, unknown>) => { rpc = name; args = input; return { data: rows, error: null }; } }) },
    "@/lib/ai/chat-history": history,
    "@/lib/ai/chat-history-server": {
      conversationAccessKey: async () => "current-access", presentConversation: (row: unknown) => row,
      assertConversationAccess: async (input: { pathname: string; pageContext: { emailId?: string } }) => {
        checks.push(input.pageContext.emailId ?? input.pathname);
        if (input.pageContext.emailId === "deleted-email") throw new Error("record deleted");
      },
    },
  });
  const response = await (routes.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history?${new URLSearchParams({ scope: history.conversationScope({ mode: "chat", pathname: "/" }), view: "all", search: "filament", offset: "30" })}`));
  assert.equal(response.status, 200);
  assert.equal(rpc, "search_workspace_ai_conversations");
  assert.equal(args.p_user_id, viewer.id); assert.equal(args.p_role, viewer.role); assert.equal(args.p_access_key, "current-access");
  assert.equal(args.p_search, "filament"); assert.equal(args.p_offset, 30); assert.ok(!("p_scope" in args));
  const result = await response.json();
  assert.deepEqual(result.conversations.map((row: { id: string }) => row.id), ["email-history", "company-history"]);
  assert.equal(result.unavailable, 1); assert.equal(result.offset, 60);
  assert.deepEqual(checks.sort(), ["/companies", "deleted-email", "old-email"].sort());
});

test("an inbox can restore and continue a saved agent conversation from another record", async () => {
  const slots: unknown[] = [];
  let cursor = 0;
  const detail = {
    conversation: { ...scopeInput, id: conversationId, mode: "agent", pageContext: { emailId: "original-email" }, pathname: "/email", version: 3, title: "Saved agent chat", archived: false, pending: false },
    messages: [{ id: requestId, role: "assistant", content: "Remembered answer" }], hasMore: false, actionResults: {},
  };
  let restored: unknown;
  let fileAccess = true;
  const hook = load("../components/use-ai-conversation.ts", {
    fetch: async (url: string) => {
      if (url === `/api/ai/history/${conversationId}?files=true`) {
        return fileAccess ? Response.json({ ...detail, attachments: [{ messageId: requestId, names: ["quote.pdf"] }] }) : Response.json({ error: "Conversation unavailable." }, { status: 404 });
      }
      assert.equal(url, `/api/ai/history/${conversationId}`);
      return Response.json(detail);
    },
    react: {
      useRef: (initial: unknown) => { const index = cursor++; return slots[index] ??= { current: initial }; },
      useState: (initial: unknown) => {
        const index = cursor++;
        slots[index] ??= initial;
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
      },
      useEffect: () => {}, useEffectEvent: (callback: unknown) => callback,
    },
    "@/lib/ai/chat-history": history,
  });
  type Controller = { open: (id: string) => Promise<boolean>; ensure: (id: string) => Promise<unknown>; conversation: typeof detail.conversation | null; newConversation: () => void; recheckAccess: () => Promise<boolean> | undefined; accessUnverified?: boolean; attachments?: { names: string[] }[] };
  const render = (all: boolean, page = false, pathname = "/companies", includeFiles = false) => { cursor = 0; return (hook.useAiConversation as (...args: unknown[]) => Controller)({ ...scopeInput, pathname }, (value: unknown) => { restored = value; }, false, all, false, page, includeFiles); };
  assert.equal(await render(false).open(conversationId), false);
  assert.equal(restored, undefined);
  assert.equal(await render(false, true).open(conversationId), false, "page browsing cannot open another page's conversation");
  assert.equal(await render(false, true, "/email").open(conversationId), true, "the same page can open another record and AI mode");
  assert.equal(await render(true).open(conversationId), true);
  assert.deepEqual(restored, detail);
  const controller = render(true);
  assert.equal(controller.conversation?.pageContext.emailId, "original-email");
  assert.equal(controller.conversation?.mode, "agent");
  assert.deepEqual(JSON.parse(JSON.stringify(await controller.ensure(requestId))), { conversationId, requestId, version: 3 });
  const checked = render(true, true, "/companies", true).recheckAccess();
  assert.equal(render(true).accessUnverified, true, "hide previously loaded data while rechecking");
  assert.equal(await checked, true);
  assert.equal(render(true).attachments?.[0]?.names[0], "quote.pdf");
  assert.deepEqual(restored, detail, "re-entering the page preserves currently loaded messages and drafts");
  fileAccess = false;
  assert.equal(await render(true, true, "/companies", true).recheckAccess(), false);
  assert.equal(render(true).accessUnverified, true, "revoked access keeps the saved conversation hidden");
  controller.newConversation();
  assert.equal(render(true).conversation, null);
});

test("creating and completing an inactive turn cannot change the newly selected conversation", async () => {
  const slots: unknown[] = [];
  let cursor = 0;
  let releaseFirst: (response: Response) => void = () => assert.fail("first creation has not started");
  let creations = 0;
  const secondId = "65ea02a9-20c7-4037-99b3-b018955c1b2c";
  const draft = (id: string): history.Conversation => ({ ...scopeInput, id, version: 0, title: "New conversation", summary: "", pinned: false, archived: false, updated_at: "2026-12-01T00:00:00Z" });
  let opened = 0;
  const historyChanges: Array<[string, number, boolean | undefined]> = [];
  const hook = load("../components/use-ai-conversation.ts", {
    fetch: async (url: string, init: RequestInit) => {
      if (url === `/api/ai/history/${conversationId}`) {
        return Response.json({ conversation: ++opened === 1 ? draft(conversationId) : { ...draft(conversationId), version: 1, title: "First completed answer" }, messages: [], hasMore: false, actionResults: {} });
      }
      assert.equal(init.method, "POST");
      if (++creations === 1) return new Promise<Response>(resolve => { releaseFirst = resolve; });
      return Response.json({ conversation: draft(secondId) });
    },
    react: {
      useRef: (initial: unknown) => { const index = cursor++; return slots[index] ??= { current: initial }; },
      useState: (initial: unknown) => {
        const index = cursor++;
        slots[index] ??= initial;
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
      },
      useEffect: () => {}, useEffectEvent: (callback: unknown) => callback,
    },
    "@/lib/ai/chat-history": history,
  });
  type Controller = ReturnType<typeof import("../components/use-ai-conversation")["useAiConversation"]>;
  const render = () => {
    cursor = 0;
    return (hook.useAiConversation as (...args: unknown[]) => Controller)(scopeInput, () => {}, true, false, false, false, false,
      (conversation: history.Conversation, local?: boolean) => historyChanges.push([conversation.id, conversation.version, local]));
  };
  const first = render().ensure(requestId);
  render().newConversation();
  const second = await render().ensure(secondId);
  releaseFirst(Response.json({ conversation: draft(conversationId) }));
  assert.equal((await first).conversationId, conversationId);
  assert.equal(render().conversation?.id, secondId);
  render().accept({ conversationId, version: 1, title: "First completed answer" });
  assert.deepEqual(historyChanges.at(-1), [conversationId, 1, false]);
  assert.equal(render().conversation?.id, secondId);
  assert.equal(render().conversation?.pending, true);
  render().finish(second);
  assert.equal(render().conversation?.pending, false);
  assert.equal(await render().open(conversationId), true);
  assert.equal(opened, 2, "discard a detail read from just before the saved reply committed");
  assert.equal(render().conversation?.title, "First completed answer");
});

test("opening a pending conversation restores the saved answer once the detached turn completes", async () => {
  const slots: unknown[] = [];
  const effects: Array<() => void | (() => void)> = [];
  let cursor = 0;
  let tick: () => void = () => assert.fail("no refresh scheduled");
  const opened: history.Conversation = { ...scopeInput, id: conversationId, title: "New conversation", version: 0, summary: "", pinned: false, archived: false, updated_at: "2026-12-01T00:00:00Z", pending: true };
  const completed = { ...opened, title: "Saved answer", version: 1, pending: false };
  let read = 0;
  let deliver: () => void = () => {};
  const restored = new Promise<void>(resolve => { deliver = resolve; });
  const hook = load("../components/use-ai-conversation.ts", {
    fetch: async () => Response.json({ conversation: ++read === 1 ? opened : completed, messages: read === 1 ? [] : [{ id: requestId, role: "assistant", content: "Background answer" }], hasMore: false, actionResults: {} }),
    setTimeout: (callback: () => void) => { tick = callback; return 1; }, clearTimeout: () => {},
    react: {
      useRef: (initial: unknown) => { const index = cursor++; return slots[index] ??= { current: initial }; },
      useState: (initial: unknown) => {
        const index = cursor++;
        slots[index] ??= initial;
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
      },
      useEffect: (callback: () => void | (() => void)) => effects.push(callback), useEffectEvent: (callback: unknown) => callback,
    },
    "@/lib/ai/chat-history": history,
  });
  type Controller = ReturnType<typeof import("../components/use-ai-conversation")["useAiConversation"]>;
  const render = () => {
    cursor = 0; effects.length = 0;
    return (hook.useAiConversation as (...args: unknown[]) => Controller)(scopeInput,
      (detail: history.HistoryDetail, _prepend: boolean, preserveDraft: boolean) => {
        if (detail.conversation.version === 1) {
          assert.equal(detail.messages[0].content, "Background answer");
          assert.equal(preserveDraft, true);
          deliver();
        }
      }, true, false, false);
  };
  assert.equal(await render().open(conversationId), true);
  assert.equal(render().conversation?.pending, true);
  const cleanup = effects.at(-1)!();
  tick();
  await restored;
  assert.equal(render().conversation?.title, "Saved answer");
  assert.equal(render().conversation?.pending, false);
  cleanup?.();
});

test("ownership and current role are checked before transcripts are returned", async () => {
  const filters: unknown[] = [];
  const db = { from: () => ({ select() { return this; }, eq(...args: unknown[]) { filters.push(args); return this; }, gt(...args: unknown[]) { filters.push(args); return this; }, async maybeSingle() { return { data: null, error: null }; } }) };
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => db }, "../data/crm": {}, "../data/invoices": {}, "../data/mailboxes": { getViewerMailboxes: async () => [] }, "../data/email-access": { getAssignedEmailContacts: async () => null }, "./agent-records": {}, "./agent-page-records": {}, "./chat-history": history,
  });
  await assert.rejects((server.ownedConversation as (id: string, v: unknown) => Promise<unknown>)(conversationId, viewer), /unavailable/);
  assert.ok(filters.some((v) => JSON.stringify(v) === JSON.stringify(["user_id", viewer.id])));
  assert.ok(filters.some((v) => JSON.stringify(v) === JSON.stringify(["owner_role", viewer.role])));
});

test("revoked mailbox access blocks saved transcripts even for the original owner", async () => {
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": {}, "../data/crm": {}, "../data/invoices": {}, "../data/mailboxes": { getViewerMailboxes: async () => [] }, "../data/email-access": { getAssignedEmailContacts: async () => null },
    "./agent-records": { loadAgentEmails: async () => { throw new Error("mailbox access revoked"); } }, "./agent-page-records": {}, "./chat-history": history,
  });
  await assert.rejects((server.assertConversationAccess as (i: unknown, v: unknown) => Promise<unknown>)({ ...scopeInput, pageContext: { emailId: "private-mail" } }, viewer), /mailbox access revoked/);
});

test("history checks share an inbox snapshot within one request without loading email content", async () => {
  let inboxReads = 0;
  const server = load("../lib/ai/agent-records.ts", {
    "../data/ai-settings": { requireAiData: async () => {} },
    "../supabase/admin": {}, "../company-commerce": {}, "../data/mailboxes": {}, "../email-threading": {},
    "../data/mailbox-sync": { loadMailboxMessageContent: () => { throw new Error("History must never load message bodies"); } },
    "../email-inbox": { getEmailInboxBackendData: async (options: { syncMailbox: boolean; mailboxId: string; authorizedViewer: typeof viewer }) => {
      inboxReads++; assert.equal(options.syncMailbox, false); assert.equal(options.mailboxId, "synthetic-mailbox");
      assert.equal(options.authorizedViewer, viewer);
      return { selectedMailboxId: "synthetic-mailbox", emails: [{ id: "email-one", bodyLoaded: false }, { id: "email-two", bodyLoaded: false }] };
    } },
  });
  const access = server.loadAgentEmails as (...args: unknown[]) => Promise<unknown>;
  const snapshots = new Map();
  await Promise.all(["email-one", "email-two"].map(id => access(viewer, id, undefined, "synthetic-mailbox", true, snapshots)));
  assert.equal(inboxReads, 1);
  await access(viewer, "email-one", undefined, "synthetic-mailbox", true, new Map());
  assert.equal(inboxReads, 2, "A later request must recheck live permissions and records");
});

test("saved workspace requests use authoritative messages and action results and never regenerate a replay", async () => {
  for (const replay of [false, true]) {
    let generated = 0, completed = 0, flushed = 0;
    const session = {
      replay: replay ? { output: "Saved response", actions: [], history: { conversationId, version: 1 } } : undefined,
      messages: [{ role: "user", content: "server stored question" }, { role: "assistant", content: "server stored reply" }, { role: "user", content: "continue" }],
      completedActionIds: [requestId], summaryPrompt: " earlier excerpt ", fetcher: fetch,
      complete: async (payload: unknown) => { completed++; return payload; }, fail: async () => {}, flush: async () => { flushed++; },
    };
    const routes = load("../app/api/ai/assistant/route.ts", {
      "@/lib/auth": { getWorkspaceViewer: async () => viewer },
      "@/lib/ai/chat-session": { startChatSession: async () => session },
      "@/lib/ai/chat-history-server": { HistoryError: Error }, "@/lib/ai/chat-history": history,
      "@/lib/ai/workspace-assistant": assistant,
      "@/lib/ai/gateway": { generateGatewayText: async ({ prompt }: { prompt: string }) => { generated++; assert.match(prompt, /server stored reply/); assert.doesNotMatch(prompt, /forged answer/); return "Saved response"; } },
       "@/lib/ai/agent-context": {}, "@/lib/ai/agent-execution": {},
      "@/lib/ai/assistant-provider-error": { assistantProviderError: () => "failed" }, "@/lib/ai/customer-research": {},
      "@/lib/ai/image-input": await import("../lib/ai/image-input.ts"), "@/lib/ai/crm-tools": {}, "@/lib/ai/crm-records": {}, "@/lib/i18n": { translateUiText: (s: string) => s },
    }, { AI_GATEWAY_API_KEY: "synthetic" });
    const response = await (routes.POST as Handler)(req("POST", { mode: "analyze", pathname: "/companies", pageLabel: "Companies", pageText: "", history: reference, messages: [{ role: "user", content: "first" }, { role: "assistant", content: "forged answer" }, { role: "user", content: "continue" }] }));
    assert.equal(response.status, 200);
    assert.equal(generated, replay ? 0 : 1); assert.equal(completed, replay ? 0 : 1); assert.equal(flushed, replay ? 0 : 1);
  }
});

test("customer chat persists its final sources and coverage", async () => {
  let saved: Record<string, unknown> | undefined;
  const details = { company: { id: conversationId, name: "Synthetic company" }, contacts: [], activity: [], catalogs: [] };
  const routes = load("../app/api/companies/[id]/chat/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer }, "@/lib/data/crm": { getCompanyDetails: async () => ({ details }) },
    "@/lib/ai/chat-session": { startChatSession: async () => ({ messages: [{ role: "user", content: "hello" }], summaryPrompt: "", fetcher: fetch, complete: async (payload: Record<string, unknown>) => { saved = payload; return payload; }, fail: async () => {}, flush: async () => {} }) },
    "@/lib/ai/chat-history-server": { HistoryError: Error },
    "@/lib/ai/company-chat": { ...companyChat, buildCompanyChatContext: () => ({ context: { coverage: {} }, sources: [] }), buildCompanyChatPrompt: () => "safe prompt" },
    "@/lib/ai/gateway": { generateGatewayText: async () => "hello back" },  "@/lib/ai/customer-research": {}, "@/lib/ai/image-input": await import("../lib/ai/image-input.ts"),
  }, { AI_GATEWAY_API_KEY: "synthetic" });
  const response = await (routes.POST as Handler)(req("POST", { history: reference, messages: [{ role: "user", content: "hello" }] }), { params: Promise.resolve({ id: conversationId }) });
  assert.equal(response.status, 200); assert.equal(saved?.output, "hello back"); assert.deepEqual(Array.from(saved?.sources as unknown[]), []);
});

test("saved turns retain all attachment names while excluding their raw file and image contents", async () => {
  let args: Record<string, unknown> | undefined;
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => ({ rpc: async (_name: string, input: Record<string, unknown>) => { args = input; return { error: null }; } }) },
    "../data/crm": {}, "../data/invoices": {}, "../data/mailboxes": {}, "../data/email-access": {},
    "./agent-records": {}, "./agent-page-records": {}, "./chat-history": history,
  });
  const finish = server.finishSavedTurn as (...args: unknown[]) => Promise<unknown>;
  await finish(reference, viewer, { row: { summary: "", version: 0, title: "New conversation" }, messages: [] }, {
    content: "Read these files", images: [{ name: "photo.png", dataUrl: "private image bytes" }], files: [{ name: "notes.txt", mediaType: "text/plain", dataUrl: "private file bytes" }],
  }, { output: "Received" });
  const saved = JSON.parse(JSON.stringify(args));
  assert.deepEqual(saved.p_user_message.attachmentNames, ["photo.png", "notes.txt"]);
  assert.doesNotMatch(JSON.stringify(args), /private (?:image|file) bytes/);
});

test("the first saved turn sends the concise title to storage and preserves existing titles", async () => {
  const writes: Array<{ p_user_message: { content: string }; p_response: { output: string; history: { title: string } } }> = [];
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => ({ rpc: async (name: string, args: typeof writes[number]) => {
      assert.equal(name, "finish_ai_chat_turn");
      writes.push(args);
      return { error: null };
    } }) },
    "../data/mailboxes": {}, "../data/email-access": {}, "./chat-history": history,
  });
  const finish = server.finishSavedTurn as (...args: unknown[]) => Promise<typeof writes[number]["p_response"]>;
  for (const { title, version, expected } of [
    { title: "New conversation", version: 0, expected: "问候" },
    { title: "Renamed before first reply", version: 0, expected: "Renamed before first reply" },
    { title: "An established topic", version: 2, expected: "An established topic" },
  ]) {
    const saved = await finish({ ...reference, version }, viewer, { row: { title, version, pathname: "/", summary: "" }, messages: [] },
      { content: "Hi!" }, { output: "Private information from an authorized result" }, "zh-CN");
    assert.equal(saved.history.title, expected);
    assert.equal(writes.at(-1)?.p_response.history.title, expected);
    assert.equal(writes.at(-1)?.p_user_message.content, "Hi!");
  }
  const saved = await finish(reference, viewer, { row: { title: "New conversation", version: 0, pathname: "/", summary: "" }, messages: [] },
    { content: "What did our suppliers change this quarter?" }, { output: "Supplier changes" }, "en", "Quarterly supplier changes");
  assert.equal(saved.history.title, "Quarterly supplier changes");
  assert.equal(writes.at(-1)?.p_response.history.title, saved.history.title);
});

test("an idempotent replay returns the verified current title with the original reply", async () => {
  const current = { id: conversationId, mode: scopeInput.mode, pathname: scopeInput.pathname, page_context: {}, scope: history.conversationScope(scopeInput), title: "Renamed conversation" };
  const original = { output: "Saved response", history: { conversationId, version: 1, title: "Old title" } };
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => ({
      from(table: string) {
        assert.equal(table, "ai_conversations", "a replay does not read messages or pending actions");
        return { select() { return this; }, eq() { return this; }, gt() { return this; }, async maybeSingle() { return { data: current, error: null }; } };
      },
      async rpc(name: string) {
        assert.equal(name, "begin_ai_chat_turn");
        return { data: { response: original }, error: null };
      },
    }) },
    "../data/mailboxes": { getViewerMailboxes: async () => [] }, "../data/email-access": { getAssignedEmailContacts: async () => null }, "./chat-history": history,
  });
  const begin = server.beginSavedTurn as (reference: unknown, input: unknown, actor: unknown) => Promise<{ replay: typeof original }>;
  const { replay } = await begin(reference, scopeInput, viewer);
  assert.equal(replay.output, original.output);
  assert.equal(replay.history.version, original.history.version);
  assert.equal(replay.history.title, current.title);
  assert.equal(original.history.title, "Old title");
});

test("only authorized initial history reads include all attachment names, even beyond the message page", async () => {
  let allowed = false;
  const attachmentReads: string[] = [];
  const db = createClient("https://example.invalid", "synthetic", { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/ai_chat_messages");
    assert.equal(url.searchParams.get("select"), "id,turn,names:metadata->attachmentNames");
    assert.equal(url.searchParams.get("conversation_id"), `eq.${conversationId}`);
    assert.equal(url.searchParams.get("role"), "eq.user");
    assert.equal(url.searchParams.get("metadata->attachmentNames->0"), "not.is.null");
    assert.equal(url.searchParams.get("order"), "turn.asc");
    const [after, before] = url.searchParams.getAll("turn");
    assert.equal(before, "lt.25");
    attachmentReads.push(after);
    if (after === "gt.0") {
      assert.equal(new Headers(init?.headers).get("Prefer"), "count=exact");
      return Response.json([{ id: "older", turn: 3, names: ["notes.txt", 7] }], { status: 206, headers: { "Content-Range": "0-0/2" } });
    }
    assert.equal(after, "gt.3");
    return Response.json([{ id: "another", turn: 8, names: ["photo.png"] }]);
  } } });
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => db }, "../data/mailboxes": {}, "../data/email-access": {}, "./chat-history": history,
  });
  const HistoryError = server.HistoryError as new (message: string, status?: number) => Error;
  const route = load("../app/api/ai/history/[id]/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/supabase/admin": {}, "@/lib/ai/chat-history": history,
    "@/lib/ai/chat-history-server": {
      ...server,
      ownedConversation: async () => {
        if (!allowed) throw new HistoryError("Conversation unavailable.", 404);
        return { id: conversationId };
      },
      conversationMessages: async () => ({ before: 25, hasMore: true, messages: [
        { id: "newer", role: "user", content: "Hello", attachmentNames: ["new.pdf"] },
        { id: "reply", role: "assistant", content: "Hello", attachmentNames: ["ignored.pdf"] },
      ] }),
      conversationActions: async () => ({}),
    },
  });
  const get = (query: string) => (route.GET as Handler)(req("GET", undefined, `http://localhost:3000/api/ai/history/${conversationId}${query}`), { params: Promise.resolve({ id: conversationId }) });

  const denied = await get("?files=true");
  assert.equal(denied.status, 404);
  assert.deepEqual(attachmentReads, []);
  allowed = true;
  for (const query of ["", "?before=25&files=true"]) assert.equal("attachments" in await (await get(query)).json(), false);
  assert.deepEqual(attachmentReads, []);

  const response = await get("?files=true");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual((await response.json()).attachments, [
    { messageId: "older", names: ["notes.txt"] },
    { messageId: "another", names: ["photo.png"] },
    { messageId: "newer", names: ["new.pdf"] },
  ]);
  assert.deepEqual(attachmentReads, ["gt.0", "gt.3"]);
});

test("a changed sales assignment or disabled mailbox invalidates the saved access fingerprint", async () => {
  let active = true;
  let assigned = new Map([["buyer@example.invalid", conversationId]]);
  const server = load("../lib/ai/chat-history-server.ts", {
    "../supabase/admin": {}, "../data/crm": {}, "../data/invoices": {},
    "../data/mailboxes": { getViewerMailboxes: async () => [{ id: "mailbox", isActive: active, type: "workspace", email: "test@example.invalid" }] },
    "../data/email-access": { getAssignedEmailContacts: async () => assigned },
    "./agent-records": {}, "./agent-page-records": {}, "./chat-history": history,
  });
  const access = server.conversationAccessKey as (v: unknown) => Promise<string>;
  const original = await access(viewer);
  assigned = new Map();
  assert.notEqual(await access(viewer), original);
  assigned = new Map([["buyer@example.invalid", conversationId]]);
  assert.equal(await access(viewer), original);
  active = false;
  assert.notEqual(await access(viewer), original);
});

test("a completion persistence failure keeps the request locked and flushes usage exactly once", async () => {
  let released = 0, flushed = 0, finishes = 0;
  const sessionModule = load("../lib/ai/chat-session.ts", {
    "./chat-history-server": {
      beginSavedTurn: async () => ({ row: { summary: "" }, messages: [], completedActionIds: [] }),
      finishSavedTurn: async () => { finishes++; throw new Error("persistence unavailable"); },
      failSavedTurn: async () => { released++; }, saveChatUsage: async () => { flushed++; },
    }, "./chat-history": history,
    "./chat-usage": { trackAiUsage: () => ({ fetcher: fetch, usage: [{ provider: "test" }] }) },
  });
  type Session = { complete: (p: unknown) => Promise<unknown>; fail: () => Promise<void>; flush: () => Promise<void> };
  const start = sessionModule.startChatSession as (...args: unknown[]) => Promise<Session | undefined>;
  assert.equal(await start(undefined, scopeInput, viewer, { role: "user", content: "hello" }), undefined);
  const session = (await start(reference, scopeInput, viewer, { role: "user", content: "hello" }))!;
  await assert.rejects(session.complete({ output: "prepared" }), /persistence unavailable/);
  await session.fail(); await session.flush(); await session.flush();
  assert.equal(finishes, 1); assert.equal(released, 0); assert.equal(flushed, 1);
  const failed = (await start(reference, scopeInput, viewer, { role: "user", content: "hello" }))!;
  await failed.fail(); assert.equal(released, 1);
});

test("new chat titles summarize only the opening request and fall back when the provider fails", async () => {
  const prompt = "What changed in the way we plan next quarter's shipments? Reach out details: sam@example.com.";
  const calls: Array<{ prompt: string; usageUserId: string; maxOutputTokens: number; fetcher: typeof fetch }> = [];
  let savedTitle: unknown;
  let version = 0;
  let fail = false;
  const sessionModule = load("../lib/ai/chat-session.ts", {
    "./chat-history-server": {
      beginSavedTurn: async () => ({ row: { version, title: "New conversation", pathname: "/", summary: "" }, messages: [], completedActionIds: [] }),
      finishSavedTurn: async (...args: unknown[]) => { savedTitle = args[6]; },
    },
    "./chat-history": history,
    "./chat-usage": { trackAiUsage: () => ({ fetcher: fetch, usage: [] }) },
    "./provider-credentials": { resolveGatewayToken: () => "synthetic" },
    "./gateway": { async generateGatewayText(options: typeof calls[number]) {
      calls.push(options);
      if (fail) throw new Error("Provider unavailable");
      return "Quarterly shipment planning";
    } },
  });
  const start = sessionModule.startChatSession as (...args: unknown[]) => Promise<{ complete: (payload: unknown) => Promise<unknown> }>;
  const complete = async (content: string) => (await start(reference, scopeInput, viewer, { role: "user", content }))
    .complete({ output: "Private customer records used to answer the question" });

  await complete(prompt);
  assert.equal(savedTitle, "Quarterly shipment planning");
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /next quarter/);
  assert.doesNotMatch(calls[0].prompt, /sam@example\.com|Private customer records/);
  assert.equal(calls[0].usageUserId, viewer.id);
  assert.equal(calls[0].fetcher, fetch);
  assert.equal(calls[0].maxOutputTokens, 60);

  fail = true;
  await complete(prompt);
  assert.equal(savedTitle, conversationTitle.conversationTitle(prompt));
  await complete("hi");
  assert.equal(savedTitle, "Greeting");
  version = 1;
  await complete(prompt);
  assert.equal(savedTitle, undefined);
  assert.equal(calls.length, 2);
});

test("saved invoice review details survive the next turn without becoming completed work or losing the user's answer", async () => {
  const sessionModule = load("../lib/ai/chat-session.ts", {
    "./chat-history-server": {
      beginSavedTurn: async () => ({ row: { summary: "" }, messages: [{ role: "user", content: "Create an invoice" }, { role: "assistant", content: "Which products and quantities?" }], completedActionIds: [], pendingInvoices: [{ id: conversationId, action: { type: "create_invoice", document: { customerName: "Audit", customerAddress: "Saved billing address", currency: "USD", items: [{ description: "Black PLA", quantity: 100, unitPriceMinor: 500 }] } } }] }),
      finishSavedTurn: async () => {}, failSavedTurn: async () => {}, saveChatUsage: async () => {},
    }, "./chat-history": history, "./chat-usage": { trackAiUsage: () => ({ fetcher: fetch, usage: [] }) },
  });
  const start = sessionModule.startChatSession as (...args: unknown[]) => Promise<{ summaryPrompt: string; messages: Array<{ content: string }>; completedActionIds: string[] }>;
  const session = await start(reference, { ...scopeInput, mode: "agent" }, viewer, { role: "user", content: "do you add address of the customer" });
  assert.match(session.summaryPrompt, /Saved billing address/); assert.match(session.summaryPrompt, /pending approval, not saved or sent/);
  assert.equal(session.messages.at(-1)?.content, "do you add address of the customer"); assert.equal(session.messages[1].content, "Which products and quantities?");
  assert.deepEqual(session.completedActionIds, []);
});
