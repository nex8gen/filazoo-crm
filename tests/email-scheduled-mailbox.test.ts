import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

test("scheduled mail requires an authorized account and returns only that account's own queue", async () => {
  const rows = [
    { id: "personal", campaign_id: null, user_id: "viewer", status: "scheduled", payload: { mailboxId: "mine" } },
    { id: "team", campaign_id: null, user_id: "viewer", status: "uncertain", payload: { mailboxId: "team" } },
    { id: "campaign-recipient", campaign_id: "campaign", user_id: "viewer", status: "scheduled", payload: { mailboxId: "team" } },
    { id: "other-user", campaign_id: null, user_id: "someone-else", status: "scheduled", payload: { mailboxId: "team" } },
    { id: "unbound", campaign_id: null, user_id: "viewer", status: "scheduled", payload: {} },
  ];
  let queries = 0;
  let starter = false;
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "viewer", workspaceId: "workspace" }) },
    "@/lib/billing/feature-access": { workspaceHasFeature: async (workspaceId: string, feature: string) => {
      assert.equal(workspaceId, "workspace");
      assert.equal(feature, "marketing-campaigns");
      return !starter;
    } },
    "@/lib/data/mailboxes": { getViewerMailbox: async (_user: string, id: string) => ["mine", "team"].includes(id) ? { id } : null },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from() {
      queries++;
      const filters: Array<(row: typeof rows[number]) => boolean> = [];
      let updatedStatus: string | undefined;
      const query = {
        select: () => query,
        update: ({ status }: { status: string }) => { updatedStatus = status; return query; },
        eq(key: string, value: unknown) { filters.push(row => (key === "payload->>mailboxId" ? (row.payload as { mailboxId?: string }).mailboxId : row[key as keyof typeof row]) === value); return query; },
        in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key as keyof typeof row])); return query; },
        is(key: string, value: null) { return query.eq(key, value); },
        order: () => query,
        limit: async () => ({ data: rows.filter(row => filters.every(filter => filter(row))), error: null }),
        async maybeSingle() {
          const data = rows.find(row => filters.every(filter => filter(row))) ?? null;
          if (data && updatedStatus) data.status = updatedStatus;
          return { data, error: null };
        },
      };
      return query;
    } }) },
  };
  const api = {} as { GET(request: Request): Promise<Response>; DELETE(request: Request): Promise<Response> };
  const code = ts.transpileModule(readFileSync(new URL("../app/api/email/scheduled/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports: api, require: (name: string) => dependencies[name], Response, URL });
  for (const suffix of ["", "?mailboxId=someone-else", "?mailboxId=removed"]) assert.equal((await api.GET(new Request(`https://crm.test/api/email/scheduled${suffix}`))).status, 404);
  assert.equal(queries, 0);
  const scheduled = (mailboxId: string) => api.GET(new Request(`https://crm.test/api/email/scheduled?mailboxId=${mailboxId}`));
  const emailIds = async (response: Response) => (await response.json()).emails.map((row: { id: string }) => row.id);
  assert.deepEqual(await emailIds(await scheduled("mine")), ["personal"]);
  assert.deepEqual(await emailIds(await scheduled("team")), ["team", "campaign-recipient"]);

  starter = true;
  assert.deepEqual(await emailIds(await scheduled("team")), ["team"]);
  const cancel = (id: string) => api.DELETE(new Request("https://crm.test/api/email/scheduled", { method: "DELETE", body: JSON.stringify({ id }) }));
  assert.equal((await cancel("campaign-recipient")).status, 409);
  assert.equal(rows[2].status, "scheduled");
  assert.equal((await cancel("personal")).status, 200);
  assert.equal(rows[0].status, "cancelled");
});
