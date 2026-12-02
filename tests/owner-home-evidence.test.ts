import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { analyticsChannelForSource, analyticsDay, shiftDay } from "../lib/analytics-dashboard.ts";
import { defaultAiPolicy, type AiPolicy } from "../lib/ai-policy.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";
import { homePreviousRange } from "../lib/home.ts";
import { quotationLabel } from "../lib/quotations.ts";
import { AiCustomerAccessError } from "../lib/ai/customer-access.ts";
import type { readOwnerHomeEvidence } from "../lib/ai/owner-home-evidence.ts";
import { ownerHomeReportMarkdown, presentOwnerHomeReport } from "../lib/ai/owner-home-report-content.ts";
import { ownerHomeReportSchema, type OwnerHomeReportSection } from "../lib/ai/owner-home-report.ts";
import type { AppLanguage } from "../lib/app-language.ts";

const owner: WorkspaceViewer = {
  id: "owner", ownerId: "owner", workspaceId: "tenant", workspaceName: "Test", role: "admin", displayName: "Owner", email: "owner@example.com",
};
const now = new Date("2026-12-02T08:00:00Z");
const allData = defaultAiPolicy().data;
const serializable = (value: unknown) => JSON.parse(JSON.stringify(value));

function presentation(evidence: Awaited<ReturnType<typeof readOwnerHomeEvidence>>, kinds: OwnerHomeReportSection["kind"][], language: AppLanguage = "en") {
  const view = ownerHomeReportSchema.parse(presentOwnerHomeReport(evidence, language));
  assert.deepEqual(view.sections.map(section => section.kind), kinds);
  return view;
}

function fixture(tables: Record<string, unknown[]> = {}, policy: AiPolicy = defaultAiPolicy()) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const scope: string[] = [];
  const client = { from(table: string) {
    const query: Record<string, unknown> = {};
    calls.push({ table, method: "from", args: [] });
    const rows = tables[table] ?? [];
    let start = 0, end = rows.length;
    for (const method of ["select", "or", "eq", "in", "is", "gte", "lt", "lte", "neq", "not", "order", "range", "abortSignal"]) query[method] = (...args: unknown[]) => {
      calls.push({ table, method, args });
      if (method === "range") { start = Number(args[0]); end = Number(args[1]) + 1; }
      return query;
    };
    query.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows.slice(start, end), count: rows.length, error: null });
    return query;
  } };
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "../analytics-dashboard.ts": { analyticsChannelForSource, analyticsDay, shiftDay },
    "../data/ai-settings.ts": { getAiSettings: async () => ({ policy }) },
    "../data/erp-settings.ts": { configuredErp: async () => null },
    "../data/workspace-settings.ts": { getWorkspaceSettings: async () => ({ timezone: "Asia/Shanghai" }) },
    "../home.ts": { homePreviousRange }, "../lead-country-picker.ts": { makeLeadCountryOptions: (values: string[]) => values.map(value => ({ value, label: value, region: ["France", "Germany"].includes(value) ? "europe" : null })) },
    "../quotations.ts": { quotationLabel }, "../supabase/admin.ts": { createSupabaseAdmin: () => client },
    "../workspace-context.ts": { withWorkspaceViewer: (viewer: WorkspaceViewer, work: () => unknown) => { scope.push(viewer.workspaceId); return work(); } },
    "./customer-access.ts": { AiCustomerAccessError },
  };
  const exports = {} as { readOwnerHomeEvidence: typeof readOwnerHomeEvidence };
  const code = ts.transpileModule(readFileSync(new URL("../lib/ai/owner-home-evidence.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, AbortSignal, require: (name: string) => {
    if (!(name in dependencies)) throw new Error("Unexpected dependency " + name);
    return dependencies[name];
  } });
  return { calls, scope, read: exports.readOwnerHomeEvidence };
}

test("owner evidence rejects other admins and all non-admins before entering workspace scope", async () => {
  const { calls, scope, read } = fixture();
  await assert.rejects(read({ ...owner, id: "other-admin" }, allData, "teamPerformance", now), AiCustomerAccessError);
  await assert.rejects(read({ ...owner, role: "operator" }, allData, "teamPerformance", now), AiCustomerAccessError);
  assert.deepEqual(scope, []);
  assert.deepEqual(calls, []);
});

test("owner evidence applies the stricter current AI policy before querying records", async () => {
  const policy = defaultAiPolicy();
  policy.data.customers = false;
  const { calls, scope, read } = fixture({}, policy);
  const brief = await read(owner, allData, "europeGrowth", now);
  assert.deepEqual(scope, ["tenant"]);
  assert.deepEqual(calls, []);
  assert.ok(Object.values(brief.sources).every(source => source.status === "disabled"));
  const view = presentation(brief, []);
  assert.match(view.coverage ?? "", /restricted sources include customer accounts/);
  assert.match(view.summary, /requires confirmed orders with recorded customer countries/);
});

test("monthly target evidence separates currencies and excludes drafts, cancellations, and dates outside each window", async () => {
  const rows = [
    { order_date: "2026-12-01", status: "confirmed", currency: "USD", total_minor: 100_00 },
    { order_date: "2026-12-02", status: "shipped", currency: "EUR", total_minor: 120_00 },
    { order_date: "2026-12-02", status: "draft", currency: "USD", total_minor: 900_00 },
    { order_date: "2026-12-02", status: "cancelled", currency: "USD", total_minor: 800_00 },
    { order_date: "2026-11-01", status: "completed", currency: "USD", total_minor: 150_00 },
    { order_date: "2026-11-03", status: "completed", currency: "USD", total_minor: 170_00 },
  ];
  const { calls, read } = fixture({ purchase_orders: rows });
  const evidence = await read(owner, allData, "salesForecast", now);
  const { report, sources, period, comparison } = evidence;
  assert.ok("monthToDate" in report);
  assert.deepEqual(serializable(period), { from: "2026-12-01", to: "2026-12-02" });
  assert.deepEqual(serializable(comparison), { from: "2026-11-01", to: "2026-11-01" });
  assert.deepEqual(serializable(report.monthToDate), { confirmedOrders: 2, valueByCurrency: [{ currency: "EUR", minor: 120_00 }, { currency: "USD", minor: 100_00 }] });
  assert.deepEqual(serializable(report.previousMonthComparableDays), { confirmedOrders: 1, valueByCurrency: [{ currency: "USD", minor: 150_00 }] });
  assert.equal(report.target, null);
  assert.equal(report.simpleMonthEndPace, null);
  assert.equal(report.remainingDays, 29);
  assert.equal(sources.orders.status, "complete");
  assert.deepEqual(calls.filter(call => call.method === "from").map(call => call.table), ["purchase_orders"]);

  const [scorecard, pace] = presentation(evidence, ["metrics", "table", "text"]).sections;
  assert.ok(scorecard.kind === "metrics" && pace.kind === "table");
  assert.match(scorecard.items[0].value, /EUR 120\.00.*USD 100\.00/);
  assert.equal(scorecard.items[1].value, "Not recorded");
  assert.ok(pace.rows.every(row => row[4] === "—"), "the report leaves an unsupported projection blank");
});

test("weekly evidence uses the current workspace week and only the owner's quotations", async () => {
  const { calls, read } = fixture();
  const brief = await read(owner, allData, "weeklyPriorities", now);
  assert.deepEqual(serializable(brief.period), { from: "2026-11-30", to: "2026-12-02" });
  assert.deepEqual(serializable(brief.comparison), { from: "2026-11-23", to: "2026-11-25" });
  assert.ok(calls.some(call => call.table === "catalogs" && call.method === "eq" && call.args[0] === "user_id" && call.args[1] === owner.id));
  assert.ok(!calls.some(call => call.table === "emails"));
});

test("month-end pace excludes the in-progress reporting day from the daily baseline", async () => {
  const { read } = fixture({ purchase_orders: [
    { order_date: "2026-12-01", status: "confirmed", currency: "USD", total_minor: 900_00 },
    { order_date: "2026-12-10", status: "confirmed", currency: "USD", total_minor: 100_00 },
    { order_date: "2026-11-06", status: "completed", currency: "USD", total_minor: 125_00 },
  ] });
  const evidence = await read(owner, allData, "salesForecast", new Date("2026-12-10T04:00:00Z"));
  const { report } = evidence;
  assert.ok("forecastByCurrency" in report);
  assert.equal(report.completedDays, 9);
  assert.equal(report.targetStatus, "not_configured");
  assert.deepEqual(serializable(report.forecastByCurrency), [{ currency: "USD", currentMinor: 1_000_00, comparableMinor: 900_00,
    priorComparableMinor: 125_00, changeMinor: 775_00, perCompletedDayMinor: 100_00, monthEndScenarioMinor: 3_100_00 }]);

  const [, pace] = presentation(evidence, ["metrics", "table", "text"]).sections;
  assert.ok(pace.kind === "table");
  assert.deepEqual(pace.rows[0], ["USD", "USD 900.00", "USD 125.00", "USD 100.00", "USD 3,100.00"]);
});

test("weekly actions prioritize a dated delivery exception and avoid duplicate asks for the same account", async () => {
  const { read } = fixture({
    companies: [
      { id: "late", name: "Late order", created_at: "2026-10-11", pipeline: { stage: "interested", next_followup_at: "2026-12-01T00:00:00Z" } },
      { id: "related", name: "Quote expiry", created_at: "2026-10-11", pipeline: { stage: "interested" } },
    ],
    purchase_orders: [{ id: "po", company_id: "late", order_date: "2026-11-30", delivery_date: "2026-12-01", status: "in_production", currency: "USD", total_minor: 100_00 }],
    catalogs: [{ id: "quote", version: 1, company_id: "related", quote_status: "shared", quote_order_id: null, valid_until: "2026-12-04", created_at: "2026-12-01", currency: "USD", total_minor: "10000" }],
  });
  const evidence = await read(owner, allData, "weeklyPriorities", now);
  const { report } = evidence;
  assert.ok("priorities" in report);
  assert.deepEqual(Array.from(report.priorities, item => item.kind), ["overdue_delivery", "expiring_quote"]);
  assert.equal(report.priorities[0].evidence.href, "/purchase-orders/po");
  assert.deepEqual(Array.from(report.priorities[0].relatedSignals), ["overdue_followup"]);
  assert.equal(report.priorities[1].suggestedDueOn, "2026-12-04");

  const [actions] = presentation(evidence, ["list", "table"]).sections;
  assert.ok(actions.kind === "list");
  assert.equal(actions.ordered, true);
  assert.equal(actions.items[0].href, "/purchase-orders/po");
  assert.match(actions.items[1].detail, /Suggested by 4 Dec/);
});

test("Europe sums positive and negative country contributions and reports unattributed sales separately", async () => {
  const { read } = fixture({
    companies: [
      { id: "fr", country: "France", source: "Shopify", created_at: "2026-11-23" },
      { id: "de", country: "Germany", source: "Meta", created_at: "2026-11-02" },
      { id: "unknown", country: null, source: "direct", created_at: "2026-11-02" },
    ],
    purchase_orders: [
      { id: "fr-now", company_id: "fr", order_date: "2026-12-01", status: "confirmed", currency: "EUR", total_minor: 180_00 },
      { id: "de-now", company_id: "de", order_date: "2026-12-01", status: "shipped", currency: "EUR", total_minor: 25_00 },
      { id: "de-before", company_id: "de", order_date: "2026-10-29", status: "completed", currency: "EUR", total_minor: 90_00 },
      { id: "unmapped", company_id: "unknown", order_date: "2026-11-29", status: "confirmed", currency: "EUR", total_minor: 200_00 },
    ],
  });
  const evidence = await read(owner, allData, "europeGrowth", now);
  const { report } = evidence;
  assert.ok("marketChanges" in report);
  const [eur] = report.marketChanges;
  assert.equal(eur.changeMinor, 115_00);
  assert.deepEqual(serializable(eur.markets.map(row => [row.country, row.changeMinor])), [["France", 180_00], ["Germany", -65_00]]);
  assert.deepEqual(serializable(report.current.unattributedValue), [{ currency: "EUR", minor: 200_00 }]);
  assert.equal(report.leadChanges.find(row => row.country === "France")?.currentChannels.store, 1);

  const view = presentation(evidence, ["metrics", "table", "table"], "zh-CN");
  const [movement, markets] = view.sections;
  assert.ok(movement.kind === "metrics" && markets.kind === "table");
  assert.match(view.summary, /欧洲/);
  assert.equal(movement.items[0].value, "EUR +115.00");
  assert.deepEqual(markets.rows.map(row => [row[0], row[3]]), [["France", "EUR +180.00"], ["Germany", "EUR -65.00"]]);
  assert.match(view.coverage ?? "", /EUR 200\.00/);
});

test("product budget uses ordered variant units and exact manual inventory instead of parent's stock", async () => {
  const { read, calls } = fixture({
    products: [{ sku: "shirt", name: "Linen shirt", active: true, lead_time: "3 days" }],
    product_manual_stock: [{ sku: "shirt-blue", quantity: 0, updated_at: "2026-12-01T00:00:00Z" }, { sku: "shirt", quantity: 20, updated_at: "2026-12-01T00:00:00Z" }],
    purchase_orders: [
      { id: "blue", company_id: "one", order_date: "2026-12-01", status: "confirmed", currency: "USD", total_minor: 30_00, items: [{ productSku: "shirt", variantSku: "shirt-blue", quantity: 3, unitPriceMinor: 10_00 }] },
      { id: "red", company_id: "two", order_date: "2026-11-01", status: "confirmed", currency: "USD", total_minor: 20_00, items: [{ productSku: "shirt", variantSku: "shirt-red", quantity: 2, unitPriceMinor: 10_00 }] },
    ],
  });
  const evidence = await read(owner, allData, "productBudget", now);
  const { report } = evidence;
  assert.ok("targetBudget" in report);
  const [candidate] = report.candidates;
  assert.equal(candidate.sku, "shirt-blue");
  assert.equal(candidate.href, "/products/shirt");
  assert.equal(candidate.unitChange, 3);
  assert.equal(candidate.review, "hold");
  assert.equal(candidate.supply?.available, 0);
  assert.ok(calls.some(call => call.table === "product_manual_stock" && call.method === "in" && JSON.stringify(call.args) === '["sku",["shirt-blue"]]'));

  const [shortlist] = presentation(evidence, ["table", "text"]).sections;
  assert.ok(shortlist.kind === "table");
  assert.deepEqual(shortlist.rows[0][0], { text: "Linen shirt · shirt-blue", href: "/products/shirt" });
  assert.match(String(shortlist.rows[0][4]), /^0 manual/);
  assert.equal(shortlist.rows[0][5], "Hold");
});

test("key account candidates can be ranked on a near-expiry shared quotation without calling it sales", async () => {
  const { read } = fixture({
    companies: [{ id: "important", name: "Important customer", created_at: "2026-10-10", pipeline: { stage: "interested", owner_id: "staff" } }],
    catalogs: [
      { id: "quote-one", company_id: "important", version: 1, quote_status: "shared", quote_order_id: null, currency: "USD", total_minor: "85000", valid_until: "2026-12-05", created_at: "2026-12-01" },
      { id: "quote-two", company_id: "important", version: 2, quote_status: "shared", quote_order_id: "converted-po", currency: "USD", total_minor: "90000", valid_until: "2026-12-05", created_at: "2026-12-01" },
    ],
    workspace_members: [{ user_id: "staff", display_name: "Account owner", role: "bd_manager" }],
  });
  const evidence = await read(owner, allData, "keyAccounts", now);
  const { report } = evidence;
  assert.ok("accountsWithRiskSignals" in report);
  assert.equal(report.accountsWithRiskSignals, 1);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].account.currentOwner, "Account owner");
  assert.deepEqual(serializable(report.candidates[0].confirmedValue), []);
  assert.deepEqual(serializable(report.candidates[0].highestSharedQuoteByCurrency), [{ currency: "USD", minor: 850_00 }]);
  assert.equal(report.candidates[0].quotationRisks[0].href, "/company-quotations/quote-one");

  const [accounts] = presentation(evidence, ["list"]).sections;
  assert.ok(accounts.kind === "list");
  assert.equal(accounts.items[0].href, "/companies/important");
  assert.match(accounts.items[0].detail, /Shared quote USD 850\.00/);
  assert.doesNotMatch(accounts.items[0].detail, /Confirmed sales|900\.00/);
});

test("team coaching compares current assignments, outcomes and overdue work without attributing cause", async () => {
  const { read } = fixture({
    companies: [{ id: "account", created_at: "2026-10-07", pipeline: { owner_id: "seller", stage: "interested", next_followup_at: "2026-11-30T08:00:00Z" } }],
    workspace_members: [{ user_id: "seller", display_name: "Maya", role: "bd_manager" }],
    purchase_orders: [
      { id: "prior-order", company_id: "account", order_date: "2026-10-18", currency: "USD", status: "completed", total_minor: 15_000 },
      { id: "unassigned", company_id: "unmapped-account", order_date: "2026-12-01", currency: "EUR", status: "confirmed", total_minor: 5_000 },
    ],
  });
  const evidence = await read(owner, allData, "teamPerformance", now);
  const { report } = evidence;
  assert.ok("team" in report);
  assert.equal(report.unassignedOrUnmappedCurrentOrders, 1);
  assert.equal(report.team[0].orderDelta, -1);
  assert.equal(report.team[0].priorNewAssignedAccounts, 1);
  assert.equal(report.team[0].coachingSignal, "decline_with_overdue_followups");
  assert.equal(report.team[0].overdueFollowups?.oldest[0].href, "/companies/account");
  assert.deepEqual(serializable(report.team[0].salesChangeByCurrency), [{ currency: "USD", currentMinor: 0, previousMinor: 15000, changeMinor: -15000 }]);

  const [team, coaching] = presentation(evidence, ["table", "list"]).sections;
  assert.ok(team.kind === "table" && coaching.kind === "list");
  assert.deepEqual(team.rows[0], ["Maya", "1", "0", "1", "-1"]);
  assert.equal(coaching.items[0].href, "/companies/account");
  assert.match(coaching.items[0].detail, /overdue follow-ups/);
});

test("playbook compares documented, deduplicated same-thread activity and leaves unlinked mail out", async () => {
  const email = (company: string, direction: "received" | "sent", at: string, thread: string, key: string, sender?: string) => ({
    contact: { company_id: company }, direction, sent_at: at, created_at: at, thread_id: thread, message_id: key, owner_id: sender,
  });
  const { read, calls } = fixture({
    companies: ["confirmed-customer", "cancelled-customer"].map(id => ({ id, created_at: "2026-10-07", pipeline: { owner_id: "seller" } })),
    workspace_members: [{ user_id: "seller", display_name: "Maya", role: "bd_manager" }],
    purchase_orders: ["confirmed", "cancelled"].map(status => ({ id: status, company_id: `${status}-customer`, order_date: "2026-12-01", currency: "USD", status, total_minor: 15_000 })),
    emails: [
      email("confirmed-customer", "received", "2026-11-28T08:00:00Z", "a", "one"),
      email("confirmed-customer", "sent", "2026-11-28T09:00:00Z", "b", "two", "seller"),
      email("confirmed-customer", "sent", "2026-11-28T10:00:00Z", "a", "three", "seller"),
      email("confirmed-customer", "sent", "2026-11-28T10:00:00Z", "a", "three", "seller"),
      email("cancelled-customer", "received", "2026-11-28T08:00:00Z", "c", "four"),
      email("cancelled-customer", "sent", "2026-12-02T09:00:00Z", "c", "five", "seller"),
    ],
  });
  const evidence = await read(owner, allData, "winningPlaybook", now);
  const { report } = evidence;
  assert.ok("cohorts" in report);
  assert.deepEqual(serializable(report.examples[0].observedReplyHours), [2]);
  assert.equal(report.examples[0].precedingSentCountByOwner, 2);
  assert.equal(report.cohorts[1].sampledAccounts, 1);
  assert.equal(report.cohorts[1].accountsWithDocumentedActivity, 1);
  assert.equal(report.cohorts[1].accountsWithOwnerOutreach, 0);
  assert.ok(calls.some(call => call.table === "emails" && call.method === "select" && typeof call.args[0] === "string" && !call.args[0].includes("body")));

  const [outreach, cases, pilot] = presentation(evidence, ["table", "list", "text"]).sections;
  assert.ok(outreach.kind === "table" && cases.kind === "list" && pilot.kind === "text");
  assert.deepEqual(outreach.rows[0], ["Confirmed", "1", "1", "1", "1"]);
  assert.match(cases.items[0].detail, /2 recorded owner emails/);
  assert.equal(cases.items[0].href, "/companies/confirmed-customer?tab=email");
  assert.match(pilot.text, /compare buyer replies and confirmed orders/);
});

test("loss evidence uses the decline event date and keeps quote expiry separate from cancellations", async () => {
  const { read, calls } = fixture({
    catalogs: [
      { id: "actual-loss", company_id: "one", version: 1, quote_status: "declined", quote_order_id: null, currency: "USD", total_minor: "50000", valid_until: "2026-12-03", created_at: "2026-09-01" },
      { id: "expired", company_id: "one", version: 1, quote_status: "shared", quote_order_id: null, currency: "EUR", total_minor: "20000", valid_until: "2026-11-28", created_at: "2026-11-01" },
    ],
    events: [
      { company_id: "one", catalog_id: "actual-loss", type: "catalog_quotation_decline", created_at: "2026-11-28T01:00:00Z" },
      { company_id: "other", catalog_id: "actual-loss", type: "catalog_quotation_decline", created_at: "2026-11-29T01:00:00Z" },
    ],
    purchase_orders: [
      { id: "cancel", company_id: "one", order_date: "2026-11-18", status: "cancelled", currency: "USD", total_minor: 100 },
      { id: "win", company_id: "one", order_date: "2026-11-19", status: "confirmed", currency: "USD", total_minor: 200 },
      { id: "draft", company_id: "one", order_date: "2026-11-19", status: "draft", currency: "USD", total_minor: 300 },
    ],
  });
  const evidence = await read(owner, allData, "orderLoss", now);
  const { report } = evidence;
  assert.ok("quotationOutcomes" in report);
  assert.equal(report.quotationOutcomes?.declined.examples[0].recordedAt, "2026-11-28T01:00:00Z");
  assert.equal(report.quotationOutcomes?.declined.count, 1);
  assert.equal(report.expiredQuotesStillShared?.count, 1);
  assert.equal(report.canceledOrders?.comparableOrderCount, 2);
  assert.equal(report.canceledOrders?.examples[0].recordedReason, null);
  assert.ok(calls.some(call => call.table === "events" && call.method === "eq" && call.args.join() === "actor_id,owner"));

  const view = presentation(evidence, ["table", "metrics", "list"]);
  const [stages, openRisks, records] = view.sections;
  assert.ok(stages.kind === "table" && openRisks.kind === "metrics" && records.kind === "list");
  assert.deepEqual(stages.rows[2].slice(0, 2), ["Canceled purchase orders", "1 of 2"]);
  assert.equal(openRisks.items[0].value, "1");
  assert.equal(records.items[0].href, "/company-quotations/actual-loss");
  assert.match(view.coverage ?? "", /Loss reasons are unavailable/);
});

test("report fallback escapes Markdown in saved labels and only accepts verified internal link shapes", () => {
  const inline = ownerHomeReportSchema.parse({ summary: "Use [the records] <carefully>", sections: [
    { kind: "table", title: "Evidence", columns: ["Record", "Value"], rows: [[{ text: "A | [B]", href: "/companies/account" }, "**manual**"]] },
  ] });
  const markdown = ownerHomeReportMarkdown(inline, "en");
  assert.ok(markdown.includes(String.raw`Use \[the records\] \<carefully\>`));
  assert.ok(markdown.includes(String.raw`[A \| \[B\]](</companies/account>)`));
  assert.ok(markdown.includes(String.raw`\*\*manual\*\*`));
  const unsafe = { ...inline, sections: [{ kind: "list", title: "Evidence", items: [{ title: "Record", detail: "Open", href: "javascript:alert(1)" }] }] };
  assert.equal(ownerHomeReportSchema.safeParse(unsafe).success, false);
});
