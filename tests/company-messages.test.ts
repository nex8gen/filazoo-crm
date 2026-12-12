import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";
import { readActivityHistory } from "../lib/data/activity-history.ts";
import { mapMetaThreadRows } from "../lib/meta-messenger.ts";
import { websiteMessageThreads } from "../lib/messenger.ts";
import { currentWorkspaceContext, withWorkspaceViewer } from "../lib/workspace-context.ts";
import { z } from "zod";

const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const companyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const otherCompanyId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const viewerId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const invoiceId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const whatsappId = "whatsapp:+12025550100:+12025550123";

function fixture(options: { assigned?: boolean; phone?: string; sharedPhone?: boolean; websiteOffline?: boolean } = {}) {
  const requests: URL[] = [];
  const viewer = { id: viewerId, workspaceId, role: "bd_manager" };
  const client = createClient("https://supabase.example", "test-key", { global: { fetch: async input => {
    assert.equal(currentWorkspaceContext()?.workspaceId, workspaceId);
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1);
    requests.push(url);
    assert.equal(url.searchParams.get("workspace_id"), `eq.${workspaceId}`);
    switch (table) {
      case "companies": {
        assert.equal(url.searchParams.get("id"), `eq.${companyId}`);
        assert.match(url.searchParams.get("select") ?? "", /pipeline!inner\(owner_id\)/);
        assert.equal(url.searchParams.get("pipeline.owner_id"), `eq.${viewerId}`);
        return Response.json(options.assigned === false ? [] : [{ id: companyId, customer_billing_profiles: { profile: { phone: options.phone ?? "+1 (202) 555-0123" } } }]);
      }
      case "customer_billing_profiles": {
        const match = url.searchParams.get("profile->>phone") ?? "";
        assert.match(match, /^match\.\^/);
        const pattern = new RegExp(match.slice(6).replaceAll("[:space:]", "\\s"));
        assert.equal(pattern.test("+1 (202) 555-0123"), true);
        assert.equal(pattern.test("001202.555-0123"), true);
        assert.equal(pattern.test("+1 (202) 555-0124"), false);
        return Response.json([{ company_id: companyId }, ...(options.sharedPhone ? [{ company_id: otherCompanyId }] : [])]);
      }
      case "customer_portal_messages": {
        assert.equal(url.searchParams.get("invoice.company_id"), `eq.${companyId}`);
        assert.equal(url.searchParams.get("invoice.status"), "neq.draft");
        assert.match(url.searchParams.get("select") ?? "", /invoice:invoices!inner/);
        if (options.websiteOffline) return Response.json({ message: "Website unavailable" }, { status: 400 });
        return Response.json([{ id: "web-message", invoice_id: invoiceId, sender: "customer", body: "Website update", created_at: "2026-12-08T13:00:00Z",
          invoice: { id: invoiceId, number: 12, status: "issued", company_id: companyId, document: { customerName: "Acme" } } }]);
      }
      case "meta_messages": {
        assert.equal(url.searchParams.get("source"), "eq.twilio_whatsapp");
        assert.equal(url.searchParams.get("thread_id"), "eq.+12025550123");
        return Response.json([{ id: "wa-message", message_id: "wa-provider", thread_id: "+12025550123", page_id: "+12025550100", customer_name: "Acme",
          direction: "inbound", body: "WhatsApp update", message_type: "text", source: "twilio_whatsapp", created_at: "2026-12-09T13:00:00Z" }]);
      }
      default: assert.fail(`Unexpected conversation source ${table}`);
    }
  } } });
  const dependencies: Record<string, unknown> = {
    "server-only": {}, zod: { z }, "../auth.ts": { requireWorkspaceMember: async () => viewer },
    "../meta-messenger.ts": { mapMetaThreadRows }, "../messenger.ts": { websiteMessageThreads },
    "../supabase/admin.ts": { createSupabaseAdmin: () => client }, "../workspace-context.ts": { withWorkspaceViewer },
    "./activity-history.ts": { readActivityHistory },
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL("../lib/data/company-messages.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {} as typeof import("../lib/data/company-messages.ts");
  vm.runInNewContext(outputText, { exports, require: (name: string) => dependencies[name] });
  return { ...exports, requests };
}

test("company history reads only invoice-linked website and uniquely matched WhatsApp conversations", async () => {
  for (const phone of ["+1 (202) 555-0123", "00 1 202 555 0123"]) {
    const { getCompanyMessages } = fixture({ phone });
    const threads = await getCompanyMessages(companyId);
    assert.equal(threads.length, 2);
    assert.equal(threads[0].id, whatsappId);
    assert.equal(threads[0].lastMessage, "WhatsApp update");
    assert.equal(threads[1].id, `web:${invoiceId}`);
    assert.ok(threads.every(thread => thread.companyId === companyId));
  }
});

test("unknown companies do not read message history and ambiguous phones never read WhatsApp", async () => {
  const denied = fixture({ assigned: false });
  assert.equal((await denied.getCompanyMessages(companyId)).length, 0);
  assert.equal(denied.requests.length, 1);

  for (const options of [{ sharedPhone: true }, { phone: "2025550123" }]) {
    const profile = fixture(options);
    const threads = await profile.getCompanyMessages(companyId);
    assert.equal(threads.length, 1);
    assert.equal(threads[0].id, `web:${invoiceId}`);
    assert.equal(profile.requests.some(request => request.pathname.endsWith("/meta_messages")), false);
  }
});

test("a source failure leaves the available company history visible", async () => {
  const { getCompanyMessageSources } = fixture({ websiteOffline: true });
  const result = await getCompanyMessageSources(companyId);
  assert.equal(result.unavailable, true);
  assert.equal(result.threads.length, 1);
  assert.equal(result.threads[0].id, whatsappId);
});
