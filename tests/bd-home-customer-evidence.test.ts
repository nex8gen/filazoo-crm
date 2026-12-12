import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { analyticsDay, shiftDay } from "../lib/analytics-dashboard.ts";
import { defaultAiPolicy, type AiPolicy } from "../lib/ai-policy.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";
import { groupEmailConversations } from "../lib/email-threading.ts";
import { AiCustomerAccessError } from "../lib/ai/customer-access.ts";
import type { BdHomeCustomerEvidence, readBdHomeCustomerEvidence } from "../lib/ai/bd-home-customer-evidence.ts";
import { presentBdHomeReport } from "../lib/ai/bd-home-report-content.ts";
import { ownerHomeReportSchema, type OwnerHomeReportSection } from "../lib/ai/owner-home-report.ts";

const manager: WorkspaceViewer = {
  id: "manager", ownerId: "owner", workspaceId: "tenant", workspaceName: "Test", role: "bd_manager", displayName: "BD manager", email: "manager@example.com",
};
const asOf = new Date("2026-12-02T08:00:00Z");
const all = defaultAiPolicy().data;
const atlas = { id: "atlas", name: "Atlas" };
const berlin = { id: "berlin", name: "Berlin" };
const revoked = { id: "revoked", name: "Reassigned" };
const code = ts.transpileModule(readFileSync(new URL("../lib/ai/bd-home-customer-evidence.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function email(id: string, timestamp: string, subject: string, options = {}) {
  return { id, timestamp, subject, contact: "contact@example.com", direction: "inbound", ...options };
}

function fixture(options: { tables?: Record<string, object[]>; emails?: Record<string, object[]>; assigned?: string[]; policy?: AiPolicy } = {}) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const lookups: string[][] = [];
  const scopes: string[] = [];
  const client = { from(table: string) {
    calls.push({ table, method: "from", args: [] });
    const rows = options.tables?.[table] ?? [];
    const query: Record<string, unknown> = {};
    let start = 0;
    let end = rows.length;
    for (const method of ["select", "or", "eq", "in", "gte", "lt", "lte", "not", "order", "range", "abortSignal"]) {
      query[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        if (method === "range") [start, end] = [Number(args[0]), Number(args[1]) + 1];
        return query;
      };
    }
    query.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows.slice(start, end), count: rows.length, error: null });
    return query;
  } };
  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "../analytics-dashboard.ts": { analyticsDay, shiftDay },
    "../data/ai-settings.ts": { getAiSettings: async () => ({ policy: options.policy ?? defaultAiPolicy() }) },
    "../data/workspace-settings.ts": { getWorkspaceSettings: async () => ({ timezone: "Asia/Shanghai" }) },
    "../email-threading.ts": { groupEmailConversations },
    "../supabase/admin.ts": { createSupabaseAdmin: () => client },
    "../workspace-context.ts": { withWorkspaceViewer: (viewer: WorkspaceViewer, work: () => unknown) => { scopes.push(viewer.workspaceId); return work(); } },
    "./customer-access.ts": { AiCustomerAccessError, assignedAiCustomerIds: async () => options.assigned ?? [atlas.id, berlin.id] },
    "./customer-email-history.ts": {
      customerEmailHref: (id: string) => `/companies/${id}?tab=conversations`,
      isCustomerHistoryMessage: () => true,
      loadCustomerEmailHistories: async (_viewer: WorkspaceViewer, companyIds: string[]) => {
        lookups.push([...companyIds]);
        return new Map(companyIds.map(id => [id, { mode: "live", inboxConfigured: true, lastMailboxSync: asOf.toISOString(), emails: options.emails?.[id] ?? [] }]));
      },
    },
  };
  const exports = {} as { readBdHomeCustomerEvidence: typeof readBdHomeCustomerEvidence };
  vm.runInNewContext(code, { exports, AbortSignal, require: (name: string) => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`);
    return dependencies[name];
  } });
  return { calls, scopes, lookups, read: exports.readBdHomeCustomerEvidence };
}

const json = (value: unknown) => JSON.parse(JSON.stringify(value));

function checkPresentation(evidence: BdHomeCustomerEvidence, sectionKinds: OwnerHomeReportSection["kind"][]) {
  const english = ownerHomeReportSchema.parse(presentBdHomeReport(evidence, "en"));
  const chinese = ownerHomeReportSchema.parse(presentBdHomeReport(evidence, "zh-CN"));
  assert.deepEqual(english.sections.map(section => section.kind), sectionKinds);
  assert.deepEqual(chinese.sections.map(section => section.kind), sectionKinds);
  assert.notEqual(english.summary, chinese.summary);
}

test("BD Home evidence requires the BD role and applies the current policy before reading records", async () => {
  const policy = defaultAiPolicy();
  policy.data.emails = false;
  const { calls, scopes, lookups, read } = fixture({ policy });
  await assert.rejects(read({ ...manager, role: "operator" }, all, "urgentReplies", asOf), AiCustomerAccessError);
  assert.deepEqual(scopes, []);
  const evidence = await read(manager, all, "urgentReplies", asOf);
  assert.equal(evidence.kind, "urgentReplies");
  assert.equal(evidence.waiting, null);
  assert.equal(evidence.coverage.conversations.status, "disabled");
  assert.deepEqual(scopes, [manager.workspaceId]);
  assert.deepEqual(calls, []);
  assert.deepEqual(lookups, []);
});

test("BD follow-up triage uses the workspace day, deduplicates accounts, and excludes reassigned customers", async () => {
  const { calls, read } = fixture({ tables: {
    pipeline: [
      { company_id: atlas.id, company: atlas, next_followup_at: "2026-12-01T15:00:00Z" },
      { company_id: revoked.id, company: revoked, next_followup_at: "2026-12-01T10:00:00Z" },
    ],
    crm_tasks: [
      { id: "acceptance", company_id: atlas.id, company: atlas, due_at: "2026-12-01T15:00:00Z", title: "Check acceptance", priority: "high" },
      { id: "quantity", company_id: berlin.id, company: [berlin], due_at: "2026-12-01T17:00:00Z", title: "Confirm quantity", priority: "normal" },
    ],
  } });
  const evidence = await read(manager, all, "todayFollowups", asOf);
  assert.equal(evidence.kind, "todayFollowups");
  assert.equal(evidence.overdue, 1);
  assert.equal(evidence.dueToday, 1);
  assert.deepEqual(json(evidence.items.map(row => [row.companyId, row.title, row.source])), [[atlas.id, "Check acceptance", "task"], [berlin.id, "Confirm quantity", "task"]]);
  assert.equal(evidence.coverage.savedFollowups.status, "partial");
  assert.ok(calls.some(call => call.table === "pipeline" && call.method === "eq" && call.args.join("=") === "owner_id=manager"));
  assert.ok(calls.some(call => call.table === "crm_tasks" && call.method === "eq" && call.args.join("=") === "company.pipeline.owner_id=manager"));
  assert.ok(calls.some(call => call.table === "crm_tasks" && call.method === "eq" && call.args.join("=") === "assigned_to=manager"));
  checkPresentation(evidence, ["metrics", "list"]);
});

test("BD reply triage prioritizes the latest unanswered customer emails and rechecks assignment", async () => {
  const { read, lookups } = fixture({ tables: { companies: [atlas, berlin, revoked] }, emails: {
    atlas: [
      email("question", "2026-12-02T06:00:00Z", "Urgent delivery issue", { threadId: "urgent" }),
      email("auto", "2026-12-02T06:02:00Z", "Automatic reply", { threadId: "urgent", direction: "outbound", automaticResponse: true }),
      email("old", "2026-11-30T06:00:00Z", "Updated quantities", { threadId: "open" }),
      email("resolved", "2026-11-30T06:00:00Z", "Where is the quote?", { threadId: "resolved" }),
      email("reply", "2026-12-01T06:00:00Z", "Quote attached", { threadId: "resolved", direction: "outbound" }),
    ],
    berlin: [email("star", "2026-12-02T05:00:00Z", "Check the sample", { starred: true })],
    revoked: [email("private", "2026-12-02T02:00:00Z", "Private order", { starred: true })],
  } });
  const evidence = await read(manager, all, "urgentReplies", asOf);
  assert.equal(evidence.kind, "urgentReplies");
  assert.equal(evidence.waiting, 3);
  assert.equal(evidence.over24Hours, 1);
  assert.equal(evidence.coverage.conversations.scanned, 2);
  assert.equal(evidence.coverage.conversations.status, "partial");
  assert.deepEqual(json(lookups), [[atlas.id, berlin.id, revoked.id]], "the loader saw the prior assignment and the return check accounts for reassignment");
  assert.deepEqual(json(evidence.items.map(row => [row.subject, row.urgency])), [["Urgent delivery issue", "subject"], ["Check the sample", "starred"], ["Updated quantities", "waiting"]]);
  assert.equal(evidence.items[0].href, `/companies/${atlas.id}?tab=conversations`);
  checkPresentation(evidence, ["metrics", "table", "text"]);
});

test("BD returning customers need recent inbound mail after a verified sixty-day gap", async () => {
  const { read } = fixture({ tables: { companies: [atlas, berlin] }, emails: {
    atlas: [
      email("old", "2026-09-01T00:00:00Z", "Asked for material data"),
      email("return", "2026-12-01T03:00:00Z", "Can you send a sample?"),
      email("more", "2026-12-01T08:00:00Z", "Also a quote"),
    ],
    berlin: [email("first", "2026-12-01T07:00:00Z", "First known activity")],
  } });
  const evidence = await read(manager, all, "dormantReturns", asOf);
  assert.equal(evidence.kind, "dormantReturns");
  assert.equal(evidence.returned, 1);
  assert.equal(evidence.items[0].previousActivityAt, "2026-09-01T00:00:00Z");
  assert.equal(evidence.items[0].latestInboundAt, "2026-12-01T03:00:00Z");
  assert.equal(evidence.items[0].inactiveDays, 91);
  checkPresentation(evidence, ["table", "text"]);
});

test("BD meeting prep finds dated meeting tasks and keeps their source distinct from calendar events", async () => {
  const { read } = fixture({ tables: { crm_tasks: [
    { id: "past", company_id: atlas.id, company: atlas, due_at: "2026-12-02T07:00:00Z", title: "Customer meeting", priority: "normal" },
    { id: "schedule", company_id: atlas.id, company: atlas, due_at: "2026-12-03T07:00:00Z", title: "Schedule customer meeting", priority: "normal" },
    { id: "demo", company_id: berlin.id, company: berlin, due_at: "2026-12-04T07:00:00Z", title: "Demo with the buyer", priority: "normal" },
  ] }, emails: { berlin: [email("brief", "2026-12-01T00:00:00Z", "Questions on the demo sample")] } });
  const evidence = await read(manager, all, "nextMeeting", asOf);
  assert.equal(evidence.kind, "nextMeeting");
  assert.equal(evidence.meetingsConnected, false);
  assert.equal(evidence.items.length, 1);
  assert.equal(evidence.items[0].title, "Demo with the buyer");
  assert.equal(evidence.items[0].source, "task");
  assert.equal(evidence.items[0].taskHref, "/tasks?task=demo");
  assert.equal(evidence.items[0].recentSubject, "Questions on the demo sample");
  checkPresentation(evidence, ["list"]);
});

test("BD German interest distinguishes saved profile tags, shared quote SKUs and completed purchase signals", async () => {
  const { calls, read } = fixture({ tables: {
    companies: [
      { ...atlas, country: "Germany", company_profiles: { interest_tags: ["PLA-RED", "Samples"] } },
      { ...berlin, country: "DE", company_profiles: [] },
      { ...revoked, country: "Deutschland", company_profiles: { interest_tags: ["Private"] } },
    ],
    catalogs: [{ company_id: atlas.id, created_at: "2026-11-27T07:00:00Z", product_skus: ["PLA-RED"] }],
    purchase_orders: [{ company_id: berlin.id, items: [{ productSku: "PLA-RED", quantity: 3 }, { sku: "Freight", quantity: 1 }] }],
  } });
  const evidence = await read(manager, all, "germanyInterest", asOf);
  assert.equal(evidence.kind, "germanyInterest");
  assert.equal(evidence.germanAccounts, 2);
  assert.equal(evidence.accountsWithSignals, 2);
  assert.equal(evidence.topics.length, 3);
  assert.deepEqual(json(evidence.topics[0].signals), ["sharedQuote", "confirmedOrder"]);
  assert.equal(evidence.topics[0].accountCount, 2);
  assert.ok(evidence.topics.slice(1).every(topic => topic.signals.join(",") === "profileTag"));
  assert.ok(calls.some(call => call.table === "catalogs" && call.method === "eq" && call.args.join("=") === "user_id=manager"));
  assert.ok(calls.some(call => call.table === "purchase_orders" && call.method === "eq" && call.args.join("=") === "company.pipeline.owner_id=manager"));
  checkPresentation(evidence, ["metrics", "table", "text"]);
});
