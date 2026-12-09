import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { analyticsDay, shiftDay } from "../lib/analytics-dashboard.ts";
import { defaultAiPolicy } from "../lib/ai-policy.ts";
import { homePreviousRange } from "../lib/home.ts";
import { quotationLabel } from "../lib/quotations.ts";
import { ownerHomeReportSchema } from "../lib/ai/owner-home-report.ts";
import type { readOwnerHomePerformanceReport } from "../lib/ai/owner-home-performance-report.ts";

const code = ts.transpileModule(readFileSync(new URL("../lib/ai/owner-home-performance-report.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const now = new Date("2026-12-09T08:00:00Z");
const viewer = { id: "workspace-owner", ownerId: "workspace-owner", workspaceId: "test", workspaceName: "Test", role: "admin", displayName: "Workspace owner", email: "owner@example.com" } as const;
const company = { id: "customer-1", name: "Customer 1", pipeline: { owner_id: "rep-1" } };
const otherCompany = { id: "customer-2", name: "Customer 2", pipeline: { owner_id: "rep-2" } };
const member = { user_id: "rep-1", display_name: "Jess", role: "bd_manager", activated_at: "2026-01-01" };
const otherMember = { ...member, user_id: "rep-2", display_name: "Lee" };
const confirmed = ["confirmed", "in_production", "shipped", "completed"];
const policy = defaultAiPolicy().data;

function fixture(records: Record<string, Array<Record<string, unknown>>>) {
  const queryValue = (row: Record<string, unknown>, key: string) => row[({
    "document->>status": "status", "document->>orderDate": "order_date", "quote_document->>issueDate": "issue_date", "data->>purchaseOrderId": "order_id",
  } as Record<string, string>)[key] ?? key];
  const queried: string[] = [];
  const db = { from(table: string) {
    queried.push(table);
    let rows = records[table] ?? [];
    let range: [number, number] = [0, rows.length - 1];
    const filter = (key: string, predicate: (value: unknown) => boolean) => { rows = rows.filter(row => predicate(queryValue(row, key))); return query; };
    const query = {
      select: () => query, abortSignal: () => query, order: () => query, or: () => query,
      in: (key: string, values: string[]) => filter(key, value => values.includes(value as string)),
      eq: (key: string, expected: string) => filter(key, value => value === expected),
      is: (key: string) => filter(key, value => value === null),
      gte: (key: string, value: string) => filter(key, candidate => typeof candidate === "string" && candidate >= value),
      lte: (key: string, value: string) => filter(key, candidate => typeof candidate === "string" && candidate <= value),
      not: () => query,
      range: (from: number, to: number) => { range = [from, to]; return query; },
      then: (resolve: (result: unknown) => void) => resolve({ data: rows.slice(range[0], range[1] + 1), count: rows.length }),
    };
    return query;
  } };
  const exports = {} as { readOwnerHomePerformanceReport: typeof readOwnerHomePerformanceReport };
  const deps: Record<string, unknown> = {
    "server-only": {}, "../analytics-dashboard.ts": { shiftDay }, "../home.ts": { homePreviousRange }, "../quotations.ts": { quotationLabel },
    "./owner-home-data.ts": { confirmedOrderStates: confirmed,
      withOwnerHomeData: (_viewer: unknown, access: typeof policy, clock: Date, _signal: AbortSignal, work: (data: unknown) => Promise<unknown>) => {
        const timezone = "Asia/Shanghai";
        const day = (value: string | Date) => analyticsDay(value, timezone);
        return work({ db, deadline: new AbortController().signal, allowed: (key: keyof typeof policy) => access[key], timezone, today: day(clock), day });
      },
      scanOwnerRows: async (enabled: boolean, read: (from: number, to: number) => Promise<{ data: unknown[] }>) => {
        const rows = enabled ? (await read(0, 1499)).data : [];
        return { rows, coverage: { status: enabled ? "complete" : "disabled", scanned: rows.length, matching: enabled ? rows.length : null } };
      },
    },
  };
  vm.runInNewContext(code, { exports, require: (name: string) => {
    assert.ok(name in deps, `Unexpected dependency ${name}`);
    return deps[name];
  } });
  return { read: exports.readOwnerHomePerformanceReport, queried };
}

function order(id: string, day: string, total: number, status = "confirmed", account = company, currency = "USD") {
  return { id, company_id: account.id, company: account, reference: `PO-${id}`, order_date: day, status, currency, total_minor: total };
}

test("sales team report shows both directions and compares completed periods", async () => {
  const { read } = fixture({ workspace_members: [member, otherMember], companies: [company, otherCompany], purchase_orders: [
    order("001", "2026-12-03", 40_000), order("002", "2026-10-20", 30_000, "confirmed", otherCompany, "EUR"),
    order("003", "2026-12-06", 300_000, "draft", otherCompany), order("004", "2026-12-09", 500_000, "confirmed", otherCompany),
  ] });
  const report = ownerHomeReportSchema.parse(await read(viewer, policy, "teamPerformance", "en", now));
  assert.match(report.summary, /rose for 1, fell for 1/);
  const [rising, falling] = report.sections;
  assert.ok(rising.kind === "table" && falling.kind === "table");
  assert.deepEqual(rising.rows[0].slice(0, 6), ["Jess", "1", "0", "1", "+1", "USD 0.00 → 400.00"]);
  assert.deepEqual(falling.rows[0].slice(0, 6), ["Lee", "1", "1", "0", "-1", "EUR 300.00 → 0.00"]);
});

test("rep conversion verifies historical order confirmations, joins revisions, and measures outcomes within 14 days", async () => {
  const events: Array<Record<string, unknown>> = [];
  const orders: ReturnType<typeof order>[] = [];
  function event(quote: string, action: string, day: string, fields = {}) {
    return { id: String(events.length), catalog_id: quote, company_id: company.id, company, type: `catalog_quotation_${action}`, created_at: `${day}T00:00:00Z`, ...fields };
  }
  function orderEvent(orderId: string, action: string, day: string, status: string) {
    return { id: String(events.length), company_id: company.id, order_id: orderId, type: `purchase_order_${action}`, created_at: `${day}T00:00:00Z`, summary: `PO ${orderId} · ${status} · USD 100.00` };
  }
  for (let i = 0; i < 5; i++) {
    events.push(event(`prior-${i}`, "share", "2026-10-10"), event(`recent-${i}`, "share", "2026-11-10"));
    if (i < 3) {
      const orderId = `12345678-1234-4234-8234-12345678900${i}`;
      events.push(event(`prior-${i}`, "convert", "2026-10-12", { purchase_order_id: orderId }));
      events.push(orderEvent(orderId, "created", "2026-10-12", "draft"), orderEvent(orderId, "updated", "2026-10-13", "confirmed"));
      orders.push(order(orderId, "2026-10-12", 100_00));
    }
  }
  const draftId = "12345678-1234-4234-8234-123456789011";
  events.push(event("recent-0", "convert", "2026-11-12", { purchase_order_id: draftId }), event("recent-1", "accept", "2026-11-12"),
    event("recent-2", "decline", "2026-11-11"), event("recent-3", "cancel", "2026-11-12"),
    event("recent-4", "revise", "2026-11-12", { new_catalog_id: "recent-4-new" }), event("recent-4-new", "share", "2026-11-13"),
    event("recent-4-new", "accept", "2026-11-25"));
  events.push(orderEvent(draftId, "created", "2026-11-12", "draft"), orderEvent(draftId, "updated", "2026-11-25", "confirmed"));
  orders.push(order(draftId, "2026-11-12", 100_00, "confirmed"));
  const { read } = fixture({ workspace_members: [member], events, purchase_orders: orders });
  const report = ownerHomeReportSchema.parse(await read(viewer, policy, "repConversion", "en", now));
  assert.match(report.summary, /Jess.*-60 percentage points/);
  const [rates, stages] = report.sections;
  assert.ok(rates.kind === "table" && stages.kind === "table");
  assert.deepEqual(rates.rows[0], ["Jess", "3/5 (60%)", "2/5 (40%)", "3/5 (60%)", "0/5 (0%)", "-60 pp"]);
  assert.deepEqual(stages.rows[0], ["Jess", "1", "1", "1", "1", "1", "1"]);
});

test("month scorecard keeps actuals, draft orders and accepted quotations separate", async () => {
  const quote = { id: "12345678-1234-4234-8234-123456789012", company, version: 1, user_id: viewer.id, quote_status: "accepted", quote_order_id: null, issue_date: "2026-12-01", valid_until: "2026-12-15", total_minor: "500000", currency: "EUR" };
  const { read, queried } = fixture({ purchase_orders: [
    order("001", "2026-12-01", 1000_00), order("002", "2026-12-09", 500_00), order("003", "2026-12-05", 120_00, "confirmed", company, "EUR"),
    order("004", "2026-12-20", 3000_00, "draft"), order("005", "2026-12-01", 5000_00, "cancelled"),
  ], catalogs: [quote, { ...quote, id: "different", user_id: "another-user" }, { ...quote, id: "linked", quote_order_id: "order" }] });
  const report = ownerHomeReportSchema.parse(await read(viewer, policy, "salesForecast", "en", now));
  const [score, pace, quotes, drafts] = report.sections;
  assert.ok(score.kind === "metrics" && pace.kind === "table" && quotes.kind === "table" && drafts.kind === "table");
  assert.equal(score.items[1].value, "Unavailable");
  assert.deepEqual(pace.rows[1], ["USD", "USD 1,500.00", "USD 125.00", "USD 4,250.00"]);
  assert.equal(quotes.rows.length, 1);
  assert.equal(drafts.rows.length, 1);
  queried.length = 0;
  const restricted = await read(viewer, { ...policy, customers: false }, "salesForecast", "zh-CN", now);
  assert.deepEqual(queried, []);
  assert.match(restricted.coverage ?? "", /访问已关闭/);
});
