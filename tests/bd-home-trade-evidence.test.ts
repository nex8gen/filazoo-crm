import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { analyticsDay, shiftDay } from "../lib/analytics-dashboard.ts";
import { defaultAiPolicy, type AiPolicy } from "../lib/ai-policy.ts";
import { presentBdHomeReport } from "../lib/ai/bd-home-report-content.ts";
import { AiCustomerAccessError } from "../lib/ai/customer-access.ts";
import type { BdHomeTradeEvidence, readBdHomeTradeEvidence } from "../lib/ai/bd-home-trade-evidence.ts";
import { ownerHomeReportSchema } from "../lib/ai/owner-home-report.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";
import { shipmentStatuses } from "../lib/customer-portal.ts";
import { activeOrderStatuses } from "../lib/purchase-order-overview.ts";
import { orderLineId } from "../lib/purchase-orders.ts";
import { quotationLabel, quotationToday } from "../lib/quotations.ts";

const viewer: WorkspaceViewer = { id: "manager", ownerId: "owner", workspaceId: "tenant", workspaceName: "Test", role: "bd_manager", displayName: "Manager", email: "manager@example.com" };
const now = new Date("2026-12-02T08:00:00Z");
const allData = defaultAiPolicy().data;
const value = (input: unknown) => JSON.parse(JSON.stringify(input));
const company = (id: string, owner = viewer.id) => ({ id, name: id, pipeline: { owner_id: owner, stage: "interested", estimated_value: 1200, currency: "USD", next_followup_at: "2026-12-03T08:00:00Z" } });
const companyA = company("Account A");
const companyB = company("Account B");
const outside = company("Someone else's account", "other-manager");
const quoteId = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const quote = (n: number, customer = companyA, user = viewer.id, status = "shared") => ({ id: quoteId(n), company_id: customer.id, company: customer, user_id: user,
  version: 1, quote_status: status, currency: "USD", total_minor: "240500", valid_until: "2026-12-05", quote_order_id: null });
const share = (n: number, customer = companyA, date = "2026-12-01T10:00:00Z") => ({ company: customer, company_id: customer.id, catalog_id: quoteId(n), created_at: date });
const order = (id: string, date: string, invoices: unknown[] = [], customer = companyA) => ({ id, number: null, reference: id, delivery_date: date, status: "in_production", company: customer,
  company_id: customer.id, items: [{ quantity: 12 }], invoices });
const invoice = (status: string, expectedDelivery = "", invoiceStatus = "issued", quantity = 12, companyId = companyA.id) => ({
  status: invoiceStatus, company_id: companyId, items: [{ purchaseOrderLineId: "line-1", quantity }], shipment: { status, expected_delivery: expectedDelivery, updated_at: "2026-12-01T09:00:00Z" },
});

function verifyPresentation(evidence: BdHomeTradeEvidence) {
  for (const language of ["en", "zh-CN"] as const) {
    const report = ownerHomeReportSchema.parse(presentBdHomeReport(evidence, language));
    assert.ok(report.sections.some(section => section.kind === "table"));
  }
}

function fixture(tables: Record<string, unknown[] | null> = {}, policy: AiPolicy = defaultAiPolicy()) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const scope: string[] = [];
  const inferredAssignments = new Set<string>();
  for (const rows of Object.values(tables)) {
    for (const row of (rows ?? []) as Array<typeof companyA | { company: typeof companyA }>) {
      const customer = "company" in row ? row.company : row;
      if (customer.pipeline?.owner_id === viewer.id) inferredAssignments.add(customer.id);
    }
  }
  const assignments = [...inferredAssignments].map(company_id => ({ company_id }));
  const client = { from(table: string) {
    const query: Record<string, unknown> = {};
    calls.push({ table, method: "from", args: [] });
    let rows = tables[table] ?? (table === "pipeline" ? assignments : []);
    let start = 0, end = rows.length;
    for (const method of ["select", "or", "eq", "in", "is", "gte", "lte", "order", "range", "abortSignal"]) query[method] = (...args: unknown[]) => {
      calls.push({ table, method, args });
      if (method === "in" && args[0] === "id") rows = rows.filter(row => (args[1] as string[]).includes((row as { id: string }).id));
      if (method === "in" && args[0] === "company_id") rows = rows.filter(row => (args[1] as string[]).includes((row as { company_id: string }).company_id));
      if (method === "range") { start = Number(args[0]); end = Number(args[1]) + 1; }
      return query;
    };
    query.then = (resolve: (result: unknown) => unknown) => resolve(tables[table] === null
      ? { data: null, count: null, error: new Error("Source unavailable") }
      : { data: rows.slice(start, end), count: rows.length, error: null });
    return query;
  } };
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "../analytics-dashboard.ts": { analyticsDay, shiftDay }, "../customer-portal.ts": { shipmentStatuses },
    "../data/ai-settings.ts": { getAiSettings: async () => ({ policy }) },
    "../data/workspace-settings.ts": { getWorkspaceSettings: async () => ({ timezone: "Asia/Shanghai" }) },
    "../purchase-order-overview.ts": { activeOrderStatuses }, "../purchase-orders.ts": { orderLineId }, "../quotations.ts": { quotationLabel, quotationToday },
    "../supabase/admin.ts": { createSupabaseAdmin: () => client }, "./customer-access.ts": { AiCustomerAccessError },
    "../workspace-context.ts": { withWorkspaceViewer: (actor: WorkspaceViewer, work: () => unknown) => { scope.push(actor.workspaceId); return work(); } },
  };
  const exports = {} as { readBdHomeTradeEvidence: typeof readBdHomeTradeEvidence };
  const code = ts.transpileModule(readFileSync(new URL("../lib/ai/bd-home-trade-evidence.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, AbortSignal, require: (name: string) => {
    if (!(name in dependencies)) throw new Error("Unexpected dependency " + name);
    return dependencies[name];
  } });
  const filtered = (table: string, key: string, target: unknown) => calls.some(call => call.table === table && call.method === "eq" && call.args[0] === key && call.args[1] === target);
  return { calls, filtered, scope, read: exports.readBdHomeTradeEvidence };
}

test("BD trade evidence only enters workspace scope for a BD manager", async () => {
  const { read, calls, scope } = fixture();
  for (const role of ["admin", "operator", "viewer"] as const) {
    await assert.rejects(read({ ...viewer, role }, allData, "dealWin", now), AiCustomerAccessError);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(scope, []);
});

test("quotation sharing requires a matching private quote and current assignment and never counts as a view", async () => {
  const { read, scope, filtered } = fixture({
    events: [share(1), share(1), share(2), share(3), share(4, outside), share(5, companyB), share(6, companyA, "2026-11-02T06:00:00Z")],
    catalogs: [quote(1), quote(2, companyA, "other-manager"), quote(3, outside), quote(4, outside), quote(5), quote(6)],
  });
  const result = await read(viewer, allData, "repeatQuoteViews", now);
  const { report, sources } = result;
  if (report.kind !== "repeatQuoteViews") assert.fail();
  assert.deepEqual(scope, [viewer.workspaceId]);
  assert.equal(sources.quoteViews.status, "unavailable");
  assert.equal(report.viewActivity, "unavailable");
  assert.equal(report.recentlySharedCount, 1);
  assert.deepEqual(value(report.recentlyShared.map(({ reference }) => reference)), ["Q-00000001-V1"]);
  assert.equal(filtered("events", "type", "catalog_quotation_share"), true);
  assert.equal(filtered("events", "actor_id", viewer.id), true);
  assert.equal(filtered("events", "company.pipeline.owner_id", viewer.id), true);
  assert.equal(filtered("catalogs", "company.pipeline.owner_id", viewer.id), true);
  assert.equal(filtered("catalogs", "user_id", viewer.id), true);
  verifyPresentation(result);
});

test("delivery risk distinguishes recorded exceptions, late ETAs, missing dates and incomplete delivery", async () => {
  const { read, filtered } = fixture({ purchase_orders: [
    order("exception", "", [invoice("exception")]),
    order("late eta", "2026-12-06", [invoice("in_transit", "2026-12-08")]),
    order("past promise", "2026-11-30", [invoice("delivered", "", "issued", 10)]),
    order("due soon", "2026-12-08", [invoice("exception", "", "void"), invoice("exception", "", "issued", 12, "wrong order customer")]),
    order("on time", "2026-12-06", [invoice("in_transit", "2026-12-06")]),
    order("all delivered", "2026-11-30", [invoice("delivered")]),
    order("older delivered", "2026-12-01", [{ ...invoice("delivered"), items: [{ quantity: 12 }] }]),
    order("outside", "2026-12-06", [invoice("exception")], outside),
  ] });
  const result = await read(viewer, allData, "deliveryRisk", now);
  const { report, period } = result;
  if (report.kind !== "deliveryRisk") assert.fail();
  assert.deepEqual(value(period), { start: "2026-12-02", end: "2026-12-08" });
  assert.deepEqual(value(report.counts), { shipmentException: 1, estimateAfterPromise: 1, pastPromise: 2, dueSoon: 1, missingPromise: 1 });
  assert.deepEqual(value(report.orders.map(row => [row.reference, row.risk, row.shipmentStatus, row.deliveryVerification])), [
    ["exception", "shipmentException", "exception", "noRecordedDelivery"], ["late eta", "estimateAfterPromise", "in_transit", "noRecordedDelivery"],
    ["past promise", "pastPromise", "delivered", "partialDelivery"], ["older delivered", "pastPromise", "delivered", "unverified"],
    ["due soon", "dueSoon", null, "noRecordedDelivery"],
  ]);
  assert.equal(filtered("purchase_orders", "company.pipeline.owner_id", viewer.id), true);
  assert.equal(filtered("purchase_orders", "invoices.company.pipeline.owner_id", viewer.id), true);
  assert.equal(filtered("purchase_orders", "invoices.status", "issued"), true);
  verifyPresentation(result);
});

test("deal advice requires one verified opportunity and preserves value provenance", async () => {
  const near = { ...quote(1, companyA, viewer.id, "accepted"), valid_until: "2026-11-29" };
  const { read } = fixture({ companies: [companyA, outside], catalogs: [near, quote(2, companyA, "other-manager")] });
  const result = await read(viewer, allData, "dealWin", now);
  const { report } = result;
  if (report.kind !== "dealWin") assert.fail();
  assert.equal(report.candidateCount, 1);
  assert.deepEqual(value(report.focus?.value), { currency: "USD", minor: 240500 });
  assert.equal(report.focus?.valueSource, "quote");
  assert.equal(report.focus?.quotation?.status, "accepted");
  assert.equal(report.nextStep, "createOrder");
  verifyPresentation(result);

  const multiple = await fixture({ companies: [companyA, companyB], catalogs: [near] }).read(viewer, allData, "dealWin", now);
  if (multiple.report.kind !== "dealWin") assert.fail();
  assert.equal(multiple.report.candidateCount, 2);
  assert.equal(multiple.report.focus, null);
  assert.equal(multiple.report.nextStep, null);
  assert.equal(multiple.report.candidates[1].valueSource, "pipeline");

  const unknownValidity = await fixture({ companies: [companyA], catalogs: [{ ...quote(1), valid_until: null }] }).read(viewer, allData, "dealWin", now);
  if (unknownValidity.report.kind !== "dealWin") assert.fail();
  assert.equal(unknownValidity.report.focus?.quotation?.status, "shared");
  assert.equal(unknownValidity.report.focus?.quotation?.validUntil, null);
});

test("fresh AI settings restrict fields and a failed quotation lookup leaves deal selection open", async () => {
  const restricted = defaultAiPolicy();
  restricted.data.billing = false;
  restricted.data.tasks = false;
  const { read, calls } = fixture({ companies: [companyA], catalogs: [quote(1)] }, restricted);
  const { report, sources } = await read(viewer, allData, "dealWin", now);
  if (report.kind !== "dealWin") assert.fail();
  assert.equal(sources.quotations.status, "disabled");
  assert.equal(report.candidates[0].value, null);
  assert.equal(report.candidates[0].followupAt, null);
  assert.equal(calls.some(call => call.table === "catalogs"), false);
  const select = calls.find(call => call.table === "companies" && call.method === "select")?.args[0];
  assert.doesNotMatch(String(select), /estimated_value|next_followup_at/);

  const partial = await fixture({ companies: [companyA], catalogs: null }).read(viewer, allData, "dealWin", now);
  if (partial.report.kind !== "dealWin") assert.fail();
  assert.equal(partial.sources.quotations.status, "unavailable");
  assert.equal(partial.report.candidateCount, null);
  assert.equal(partial.report.focus, null);
  assert.equal(partial.report.nextStep, null);

  const delivery = fixture({ purchase_orders: [order("order", "2026-12-05")] });
  await delivery.read(viewer, { ...allData, products: false }, "deliveryRisk", now);
  const orderSelect = delivery.calls.find(call => call.table === "purchase_orders" && call.method === "select")?.args[0];
  assert.doesNotMatch(String(orderSelect), /document->items/);
});

test("assignment changes remove stale customer evidence and prevent a misleading zero count", async () => {
  const { read, filtered } = fixture({ events: [share(1)], catalogs: [quote(1)], pipeline: [] });
  const { report, sources } = await read(viewer, allData, "repeatQuoteViews", now);
  if (report.kind !== "repeatQuoteViews") assert.fail();
  assert.equal(filtered("pipeline", "owner_id", viewer.id), true);
  assert.equal(report.recentlyShared.length, 0);
  assert.equal(report.recentlySharedCount, null);
  assert.equal(sources.quotations.status, "unavailable");
});
