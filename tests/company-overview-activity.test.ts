import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";
import { z } from "zod";
import type { WorkspaceViewer } from "../lib/auth.ts";
import { currentWorkspaceContext, withWorkspaceViewer } from "../lib/workspace-context.ts";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const companyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const viewerId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const viewer: WorkspaceViewer = { id: viewerId, email: null, role: "bd_manager", displayName: null, workspaceId, workspaceName: "Test", ownerId: viewerId };
const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/data/company-overview-activity.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function fixture({ assigned = true, failed }: { assigned?: boolean; failed?: string } = {}) {
  const requests: string[] = [];
  const client = createClient("https://supabase.example", "test-key", { global: { fetch: async (input, init) => {
    assert.equal(currentWorkspaceContext()?.workspaceId, workspaceId);
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1)!;
    const params = url.searchParams;
    requests.push(table);
    assert.equal(params.get("workspace_id"), `eq.${workspaceId}`);
    assert.equal(params.get(table === "emails" ? "contacts.company_id" : "company_id"), `eq.${companyId}`);
    if (table === failed) return Response.json({ message: "Source unavailable" }, { status: 400 });

    switch (table) {
      case "pipeline":
        assert.equal(params.get("owner_id"), `eq.${viewerId}`);
        return Response.json(assigned ? [{ company_id: companyId }] : []);
      case "emails":
        assert.equal(params.get("select"), "id,status,created_at,contacts!inner(company_id)");
        assert.equal(params.get("status"), "in.(sent,received)");
        assert.equal(params.get("limit"), "4");
        return Response.json([
          { id: "sent", status: "sent", created_at: "2026-12-09T12:00:00Z" },
          { id: "received", status: "received", created_at: "2026-12-08T10:00:00Z" },
        ], { headers: { "Content-Range": "0-1/7" } });
      case "shopify_leads":
        assert.equal(init?.method, "HEAD");
        assert.equal(params.get("status"), "eq.processed");
        return new Response(null, { headers: { "Content-Range": "*/3" } });
      case "meta_leads":
        assert.equal(init?.method, "HEAD");
        return new Response(null, { headers: { "Content-Range": "*/2" } });
      case "events":
        assert.equal(params.get("select"), "id,type,created_at");
        assert.equal(params.get("limit"), "4");
        return Response.json([
          { id: "schedule", type: "followup_scheduled", created_at: "2026-12-10T09:00:00Z" },
          { id: "shopify", type: "shopify_b2b_lead_received", created_at: "2026-12-08T09:00:00Z" },
          { id: "company", type: "company_created", created_at: "2026-12-07T09:00:00Z" },
        ]);
      default:
        assert.fail(`Unexpected overview source ${table}`);
    }
  } } });
  const dependencies: Record<string, unknown> = {
    "server-only": {}, zod: { z }, "../supabase/admin.ts": { createSupabaseAdmin: () => client },
    "../workspace-context.ts": { withWorkspaceViewer },
  };
  const exports = {} as typeof import("../lib/data/company-overview-activity.ts");
  vm.runInNewContext(outputText, { exports, require: (name: string) => dependencies[name] });
  return { ...exports, requests };
}

test("company overview reads accurate bounded totals and chronological activity for an assigned company", async () => {
  const { getCompanyOverviewActivity, requests } = fixture();
  const activity = await getCompanyOverviewActivity(companyId, viewer);
  assert.equal(requests[0], "pipeline");
  assert.equal(activity.emails, 7);
  assert.equal(activity.inquiries, 5);
  assert.deepEqual(Array.from(activity.recent ?? [], item => item.title), ["Follow-up scheduled", "Email sent", "Email received", "Shopify inquiry received"]);
});

test("company overview rechecks BD assignment before reading company activity", async () => {
  const { getCompanyOverviewActivity, requests } = fixture({ assigned: false });
  const activity = await getCompanyOverviewActivity(companyId, viewer);
  assert.deepEqual(requests, ["pipeline"]);
  assert.deepEqual(Object.values(activity), [null, null, null]);
});

test("unavailable activity stays unknown while independent sources stay visible", async () => {
  const inquiryOffline = await fixture({ failed: "meta_leads" }).getCompanyOverviewActivity(companyId, viewer);
  assert.equal(inquiryOffline.inquiries, null);
  assert.equal(inquiryOffline.emails, 7);
  assert.equal(inquiryOffline.recent?.length, 4);

  const emailOffline = await fixture({ failed: "emails" }).getCompanyOverviewActivity(companyId, viewer);
  assert.deepEqual(Object.values(emailOffline), [null, 5, null]);
});
