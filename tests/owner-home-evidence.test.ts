import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { analyticsDay } from "../lib/analytics-dashboard.ts";
import { defaultAiPolicy } from "../lib/ai-policy.ts";
import { AiCustomerAccessError } from "../lib/ai/customer-access.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";

const owner = { id: "owner", ownerId: "owner", role: "admin", displayName: "Owner", workspaceId: "workspace", workspaceName: "Test" } as WorkspaceViewer;

function fixture() {
  const db = {};
  const policy = defaultAiPolicy();
  const scopes: string[] = [];
  const exports = {} as typeof import("../lib/ai/owner-home-data.ts");
  const source = readFileSync(new URL("../lib/ai/owner-home-data.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "../analytics-dashboard.ts": { analyticsDay },
    "../data/ai-settings.ts": { getAiSettings: async () => ({ policy }) },
    "../data/workspace-settings.ts": { getWorkspaceSettings: async () => ({ timezone: "Asia/Shanghai" }) },
    "../supabase/admin.ts": { createSupabaseAdmin: () => db },
    "../workspace-context.ts": { withWorkspaceViewer: (viewer: WorkspaceViewer, work: () => unknown) => { scopes.push(viewer.workspaceId); return work(); } },
    "./customer-access.ts": { AiCustomerAccessError },
  };
  vm.runInNewContext(code, { exports, AbortSignal, require: (name: string) => dependencies[name] });
  return { ...exports, policy, db, scopes };
}

test("owner reports require the active owner and intersect request and current workspace policy", async () => {
  const f = fixture();
  const request = defaultAiPolicy().data;
  const now = new Date("2026-12-08T17:00:00Z");
  await assert.rejects(f.withOwnerHomeData({ ...owner, ownerId: "new-owner" }, request, now, undefined, async () => assert.fail()), AiCustomerAccessError);
  await assert.rejects(f.withOwnerHomeData({ ...owner, role: "operator" }, request, now, undefined, async () => assert.fail()), AiCustomerAccessError);
  assert.deepEqual(f.scopes, []);

  request.billing = false;
  f.policy.data.emails = false;
  await f.withOwnerHomeData(owner, request, now, undefined, async data => {
    assert.equal(data.db, f.db);
    assert.equal(data.today, "2026-12-09");
    assert.equal(data.allowed("customers"), true);
    assert.equal(data.allowed("emails"), false);
    assert.equal(data.allowed("billing"), false);
  });
  assert.deepEqual(f.scopes, [owner.workspaceId]);
});

test("bounded owner scans distinguish empty, partial, disabled, and unavailable sources", async () => {
  const { scanOwnerRows } = fixture();
  const empty = await scanOwnerRows(true, async () => ({ data: [], count: 0, error: null }));
  assert.equal(empty.coverage.status, "complete");
  assert.equal(empty.coverage.matching, 0);
  const capped = await scanOwnerRows(true, async (from, to) => {
    assert.equal(from, 0);
    assert.equal(to, 1);
    return { data: [{}, {}], count: 3, error: null };
  }, 2);
  assert.equal(capped.coverage.status, "partial");
  assert.equal(capped.coverage.scanned, 2);
  const unstable = await scanOwnerRows(true, async from => ({ data: from ? [{}] : Array.from({ length: 250 }, () => ({})), count: from ? 251 : 252, error: null }));
  assert.equal(unstable.coverage.status, "partial");
  assert.equal(unstable.coverage.scanned, 250);
  const disabled = await scanOwnerRows(false, async () => assert.fail("disabled source queried"));
  assert.equal(disabled.coverage.status, "disabled");
  const failed = await scanOwnerRows(true, async () => ({ data: null, count: null, error: { message: "unavailable" } }));
  assert.equal(failed.coverage.status, "unavailable");
  assert.equal(failed.coverage.matching, null);
});
