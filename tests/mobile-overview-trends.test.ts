import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const key = "__mobileOverviewTrendFixtures";
const state = {
  timezone: "Asia/Shanghai",
  followups: 2,
  orders: [] as unknown[],
  leads: [] as unknown[],
  emails: [] as unknown[],
  filters: [] as unknown[],
};
Object.assign(globalThis, { [key]: { state } });

const stub = {
  "../data/workspace-settings": `export async function getWorkspaceSettings() { return { timezone: state.timezone }; }`,
  "../supabase/admin": `function queryFor(table) {
    let statusFilter = null;
    const query = {
      select() { return query; }, or() { return query; }, not() { return query; },
      in(name, values) { if (table === "purchase_orders" && String(name).includes("status")) statusFilter = values; return query; },
      eq(name, value) { state.filters.push([table, name, value]); return query; },
      lte() { return query; }, gte() { return query; }, order() { return query; }, range() { return query; }, abortSignal() { return query; },
      async throwOnError() {
        if (table === "pipeline") return { data: null, count: state.followups, error: null };
        let rows = table === "purchase_orders" ? state.orders : table === "companies" ? state.leads : state.emails;
        if (statusFilter) rows = rows.filter(row => statusFilter.includes(row.status));
        return { data: rows, count: rows.length, error: null };
      },
    };
    return query;
  }
  export function createSupabaseAdmin() { return { from(table) { return queryFor(table); } }; }`,
  "server-only": "export {};",
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = stub[specifier as keyof typeof stub];
    if (source) return { url: `data:text/javascript,${encodeURIComponent(`const {state}=globalThis.${key};${source}`)}`, shortCircuit: true };
    if (specifier.startsWith("@/lib/")) return { url: new URL(`../lib/${specifier.slice(6)}.ts`, import.meta.url).href, shortCircuit: true };
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.includes("/lib/")) {
      try { return nextResolve(`${specifier}.ts`, context); } catch { /* Fall through to the extensionless resolution. */ }
    }
    return nextResolve(specifier, context);
  },
});

const { getMobileSalesOverview, MobileOverviewDateError } = await import("../lib/mobile/sales.ts");
test.after(() => { hooks.deregister(); Reflect.deleteProperty(globalThis, key); });
test.beforeEach(() => {
  state.timezone = "Asia/Shanghai";
  state.followups = 2;
  state.filters = [];
  state.orders = [
    { id: "o1", company_id: "c1", reference: "PO-1", status: "confirmed", currency: "USD", date: "2026-11-05", total_minor: 10000 },
    { id: "o2", company_id: "c2", reference: "PO-2", status: "completed", currency: "USD", date: "2026-11-20", total_minor: 25000 },
    { id: "o3", company_id: "c3", reference: "PO-3", status: "confirmed", currency: "EUR", date: "2026-11-10", total_minor: 90000 },
    { id: "o4", company_id: "c1", reference: "PO-4", status: "confirmed", currency: "EUR", date: "2026-10-15", total_minor: 5000 },
    { id: "o5", company_id: "c9", reference: "PO-5", status: "draft", currency: "USD", date: "2026-11-06", total_minor: 999 },
  ];
  state.leads = [
    { id: "c1", created_at: "2026-10-10T00:00:00.000Z" },
    { id: "c2", created_at: "2026-11-20T01:00:00.000Z" },
    { id: "c3", created_at: "2026-11-10T16:00:00.000Z" },
    { id: "c4", created_at: "2026-11-12T02:00:00.000Z" },
  ];
  state.emails = [
    { sent_at: "2026-11-05T17:00:00.000Z", created_at: "2026-11-05T17:00:00.000Z" },
    { sent_at: "2026-10-20T01:00:00.000Z", created_at: "2026-10-20T01:00:00.000Z" },
  ];
});

test("overview trends bucket sales, leads, emails, orders and conversion into current and previous periods", async () => {
  const viewer = { id: "staff", role: "operator" } as never;
  const overview = await getMobileSalesOverview(viewer, "team", "2026-11-30");
  // Reporting window: Nov 1-30; CRM home comparison window: Oct 2-31.
  assert.equal(overview.trends.leads.points.length, 30);
  assert.deepEqual(overview.trends.leads.points[0].date, "2026-11-01");
  assert.deepEqual(overview.trends.leads.points[0].previousDate, "2026-10-02");
  assert.deepEqual([overview.trends.leads.current, overview.trends.leads.previous], [3, 1]);
  assert.deepEqual([overview.trends.emailsSent.current, overview.trends.emailsSent.previous], [1, 1]);
  assert.deepEqual([overview.trends.orders.current, overview.trends.orders.previous], [3, 1]);
  // c3's lead lands on Nov 11 in Shanghai time, one day after its order.
  const leadDays = overview.trends.leads.points.filter(point => point.current > 0).map(point => point.date);
  assert.deepEqual(leadDays, ["2026-11-11", "2026-11-12", "2026-11-20"]);
  const emailDays = overview.trends.emailsSent.points.filter(point => point.current > 0).map(point => point.date);
  assert.deepEqual(emailDays, ["2026-11-06"]);
  // EUR is the dominant currency; drafts never count.
  assert.equal(overview.trends.sales?.currency, "EUR");
  assert.deepEqual([overview.trends.sales?.current, overview.trends.sales?.previous], [90000, 5000]);
  assert.equal(overview.orderValue, null);
  assert.equal(overview.followups, 2);
  // c3's order predates its lead day, so only c2 converts in the current period.
  assert.ok(Math.abs((overview.trends.conversion.current ?? 0) - 100 / 3) < 1e-9);
  assert.equal(overview.trends.conversion.previous, 100);
  const nov20 = overview.trends.conversion.points.find(point => point.date === "2026-11-20");
  const nov11 = overview.trends.conversion.points.find(point => point.date === "2026-11-11");
  const oct10 = overview.trends.conversion.points.find(point => point.previousDate === "2026-10-10");
  assert.equal(nov20?.current, 100);
  assert.equal(nov11?.current, 0);
  assert.equal(oct10?.previous, 100);
});

test("mine scope filters orders, leads and emails by the viewer and validates the reporting date", async () => {
  const viewer = { id: "staff", role: "operator" } as never;
  const overview = await getMobileSalesOverview(viewer, "mine", "2026-11-30");
  assert.deepEqual([overview.trends.leads.current, overview.trends.orders.current], [3, 3]);
  assert.ok(state.filters.some(([table, name, value]) => table === "purchase_orders" && name === "company.pipeline.owner_id" && value === "staff"));
  assert.ok(state.filters.some(([table, name, value]) => table === "companies" && name === "pipeline.owner_id" && value === "staff"));
  assert.ok(state.filters.some(([table, name, value]) => table === "emails" && name === "owner_id" && value === "staff"));
  await assert.rejects(() => getMobileSalesOverview(viewer, "mine", "2999-01-01"), MobileOverviewDateError);
});

test("custom periods and single days select any date range", async () => {
  const viewer = { id: "staff", role: "operator" } as never;
  // Range Nov 20-30 (11 days); CRM home comparison window Nov 9-19.
  const ranged = await getMobileSalesOverview(viewer, "team", "2026-11-30", "2026-11-20");
  assert.equal(ranged.trends.leads.points.length, 11);
  assert.equal(ranged.trends.leads.points[0].date, "2026-11-20");
  assert.equal(ranged.trends.leads.points[0].previousDate, "2026-11-09");
  assert.deepEqual([ranged.trends.orders.current, ranged.trends.orders.previous], [1, 1]);
  assert.deepEqual([ranged.trends.leads.current, ranged.trends.leads.previous], [1, 2]);
  assert.equal(ranged.trends.sales?.currency, "USD");
  assert.equal(ranged.trends.sales?.current, 25000);
  assert.equal(ranged.trends.conversion.current, 100);
  // A single day is a one-day window with the day before as the comparison.
  const single = await getMobileSalesOverview(viewer, "team", "2026-11-20", "2026-11-20");
  assert.equal(single.trends.leads.points.length, 1);
  assert.equal(single.trends.leads.points[0].date, "2026-11-20");
  assert.equal(single.trends.leads.points[0].previousDate, "2026-11-19");
  assert.deepEqual([single.trends.orders.current, single.trends.leads.current], [1, 1]);
  assert.equal(single.trends.conversion.current, 100);
  // Invalid ranges are rejected: start after the reporting date, or over one year.
  await assert.rejects(() => getMobileSalesOverview(viewer, "team", "2026-11-20", "2026-11-21"), MobileOverviewDateError);
  await assert.rejects(() => getMobileSalesOverview(viewer, "team", "2026-11-30", "2025-10-01"), MobileOverviewDateError);
});

test("an empty workspace reports empty trends without sales", async () => {
  state.orders = [];
  state.leads = [];
  state.emails = [];
  state.followups = 0;
  const viewer = { id: "staff", role: "operator" } as never;
  const overview = await getMobileSalesOverview(viewer, "team", "2026-11-30");
  assert.equal(overview.trends.sales, null);
  assert.deepEqual([overview.trends.leads.current, overview.trends.orders.current, overview.trends.emailsSent.current], [0, 0, 0]);
  assert.equal(overview.trends.conversion.current, null);
  assert.ok(overview.trends.conversion.points.every(point => point.current === null && point.previous === null));
});
