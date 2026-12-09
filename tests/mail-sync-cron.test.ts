import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { supabaseSessionDependencies } from "./helpers/supabase-session.ts";

function setup(secret: string | undefined = "fixture-secret", workspaceCount = 1) {
  let calls = 0;
  let now = 0;
  let workerOptions: { budgetMs: number; maxJobs?: number; waitForWork?: boolean } | undefined;
  let workspaceOptions: { rotate?: boolean; deadline?: number } | undefined;
  let tagOptions: { budgetMs?: number } | undefined;
  const background: Array<() => Promise<void>> = [];
  const exports = {} as { GET: (request: Request) => Promise<Response> };
  const dependencies = {
    "@/lib/data/workspace-runtime": { forEachWorkspace: async (run: (id: string, count: number) => Promise<unknown>, options: typeof workspaceOptions) => { workspaceOptions = options; return [await run("test-workspace", workspaceCount)]; } },
    "next/server": { after: (run: () => Promise<void>) => background.push(run) },
    "@/lib/data/conversation-tagging": { processAutomaticConversationTags: async (options: typeof tagOptions) => { tagOptions = options; return { analyzed: 1, failed: 0, paused: false }; } },
    "@/lib/data/mail-sync-worker": { withMailSyncWorkerLease: async (run: () => Promise<unknown>) => run(), runMailSyncWorker: async (options: typeof workerOptions) => { workerOptions = options; calls++; return { processed: 2, failed: 0 }; } },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/cron/mail-sync/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Request, Response, URL, console, Date: { now: () => now }, process: { env: { CRON_SECRET: secret } }, require: (name: keyof typeof dependencies) => dependencies[name] });
  return { ...exports, calls: () => calls, workerOptions: () => workerOptions, workspaceOptions: () => workspaceOptions, tagOptions: () => tagOptions,
    flush: async (elapsedMs = 0) => { now += elapsedMs; for (const run of background) await run(); } };
}
test("public or incorrectly authenticated cron requests cannot touch the mailbox queue", async () => {
  for (const authorization of ["", "Bearer wrong"]) {
    const worker = setup();
    assert.equal((await worker.GET(new Request("https://crm.test/api/cron/mail-sync", { headers: { authorization } }))).status, 401);
    assert.equal(worker.calls(), 0);
  }
});
test("the existing cron bearer token invokes the receive worker independently of a viewer session", async () => {
  const worker = setup();
  const response = await worker.GET(new Request("https://crm.test/api/cron/mail-sync", { headers: { authorization: "Bearer fixture-secret" } }));
  assert.equal(response.status, 202);
  assert.equal(worker.calls(), 0, "the HTTP response must not wait for provider operations");
  assert.deepEqual(await response.json(), { ok: true, queued: true });
  await worker.flush();
  assert.equal(worker.calls(), 1);
});

test("the explicit diagnostic waits for sync and bounded context tagging", async () => {
  const worker = setup("fixture-secret", 7);
  const response = await worker.GET(new Request("https://crm.test/api/cron/mail-sync?task=once", { headers: { authorization: "Bearer fixture-secret" } }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, workspaces: [{ result: { processed: 2, failed: 0 }, tags: { analyzed: 1, failed: 0, paused: false } }] });
  await worker.flush();
  assert.equal(worker.calls(), 1);
  assert.equal(worker.workerOptions()?.budgetMs, 75_000);
});

test("the scheduled mail worker budgets for parallel workspace batches and rotates larger projects", async () => {
  for (const [workspaceCount, elapsedMs, expectedBudget] of [[7, 0, 140_000], [7, 150_000, 130_000], [48, 0, 75_000]]) {
    const worker = setup("fixture-secret", workspaceCount);
    const response = await worker.GET(new Request("https://crm.test/api/cron/mail-sync", { headers: { authorization: "Bearer fixture-secret" } }));
    assert.equal(response.status, 202);
    await worker.flush(elapsedMs);
    assert.equal(worker.workerOptions()?.budgetMs, expectedBudget);
    assert.equal(worker.workerOptions()?.waitForWork, true);
    assert.equal(worker.workspaceOptions()?.rotate, true);
    assert.equal(worker.workspaceOptions()?.deadline, 280_000);
  }
});

test("the authenticated tag diagnostic runs no mail sync or sending workflow", async () => {
  const worker = setup("fixture-secret", 4);
  const response = await worker.GET(new Request("https://crm.test/api/cron/mail-sync?task=tags", { headers: { authorization: "Bearer fixture-secret" } }));
  assert.equal(response.status, 200); assert.equal(worker.calls(), 0);
  assert.equal((await response.json()).tags[0].analyzed, 1);
  assert.equal(worker.tagOptions()?.budgetMs, 220_000, "Parallel tenants must not divide away the safe history and inference window");
});

test("the session gate delegates mail sync authentication to its bearer guard while keeping staff pages gated", async () => {
  const exports = {} as { updateSession: (request: unknown) => Promise<{ status: number }> };
  const response = (status: number) => ({ status, cookies: { getAll: () => [], set() {} } });
  const dependencies = { ...supabaseSessionDependencies, "@supabase/ssr": { createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: null } }) } }) },
    "next/server": { NextResponse: { next: () => response(200), redirect: () => response(307) } } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../lib/supabase/proxy.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Headers, process: { env: { AUTH_REQUIRED: "true", NEXT_PUBLIC_SUPABASE_URL: "https://db.test", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture" } }, require: (name: keyof typeof dependencies) => dependencies[name] });
  const request = (path: string) => ({ headers: new Headers(), nextUrl: { pathname: path, search: "", clone: () => new URL(`https://crm.test${path}`) }, cookies: { getAll: () => [] } });
  assert.equal((await exports.updateSession(request("/api/cron/mail-sync"))).status, 200);
  assert.equal((await exports.updateSession(request("/email"))).status, 307);
});
