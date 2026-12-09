import assert from "node:assert/strict";
import test from "node:test";
import { analyticsDay } from "../lib/analytics-dashboard.ts";
import type { OwnerSource } from "../lib/ai/owner-home-data.ts";
import { marketReportWindows, presentMarketGrowth, presentMarketConversion, presentProductMarkets, summarizeProductMarkets,
  type MarketInquiry, type MarketOrder } from "../lib/ai/owner-home-market-content.ts";
import { ownerHomeReportSchema, type OwnerHomeReport } from "../lib/ai/owner-home-report.ts";

const timezone = "Asia/Shanghai";
const { current, prior } = marketReportWindows("2026-12-09");
const day = (value: string) => analyticsDay(value, timezone);
const source = <T,>(rows: T[], status: OwnerSource<T>["coverage"]["status"] = "complete"): OwnerSource<T> => ({
  rows, coverage: { status, scanned: rows.length, matching: status === "complete" ? rows.length : null },
});
const purchase = (id: string, companyId: string, country: string, date: string, currency = "EUR", amount = 10_000): MarketOrder => ({
  id, company_id: companyId, company: { id: companyId, country }, order_date: date, reference: id, number: null, currency, total_minor: amount,
});
const inquiry = (id: string, companyId: string, date: string, country = "DE"): MarketInquiry => ({
  id, company_id: companyId, company: { id: companyId, name: companyId, country }, created_at: `${date}T00:00:00Z`,
});

function verified(report: OwnerHomeReport) {
  return ownerHomeReportSchema.parse(report);
}

test("market growth compares complete local windows and keeps currency and missing countries visible", () => {
  assert.deepEqual(current, { from: "2026-11-09", to: "2026-12-08" });
  assert.deepEqual(prior, { from: "2026-10-10", to: "2026-11-08" });
  const rows = [purchase("current-eur", "a", "Germany", current.from), purchase("current-usd", "b", "DE", current.to, "USD"),
    purchase("prior-fr", "c", "France", prior.to), purchase("unknown", "d", "Unknown", current.from)];
  const report = verified(presentMarketGrowth({ orders: source(rows), current, prior, timezone }, "en"));
  assert.match(report.summary, /Germany recorded 2 more orders\. France recorded 1 fewer orders/);
  const [trend, amount, unassigned] = report.sections;
  assert.equal(trend.kind, "table");
  assert.deepEqual(trend.rows[0].slice(0, 6), ["Germany", "2", "0", "+2", "2", "0"]);
  assert.equal(amount.kind, "table");
  assert.deepEqual(amount.rows.filter(row => row[0] === "Germany").map(row => row[1]), ["EUR 100.00", "USD 100.00"]);
  assert.equal(unassigned.kind, "metrics");
  assert.equal(unassigned.items[0].detail, "EUR 100.00");

  const incomplete = verified(presentMarketGrowth({ orders: source(rows, "partial"), current, prior, timezone }, "zh-CN"));
  assert.match(incomplete.summary, /覆盖不完整/);
  assert.equal(incomplete.sections[0].kind, "table");
  assert.equal(incomplete.sections[0].rows[0][3], "—");
});

test("inquiry cohorts deduplicate companies and count only orders after the first form within 30 days", () => {
  const shopify = ["a", "b", "c", "d", "e"].map(id => inquiry(`form-${id}`, id, "2026-10-20"));
  const meta = [inquiry("follow-on", "d", "2026-10-30"), inquiry("f", "f", "2026-11-01", ""), inquiry("g", "g", "2026-11-09")];
  const orders = [purchase("prior", "a", "DE", "2026-10-19"), purchase("same-day", "b", "DE", "2026-10-20"),
    purchase("day-thirty", "c", "DE", "2026-11-19"), purchase("late", "d", "DE", "2026-11-20")];
  const input = { orders: source(orders), shopify: source([...shopify, shopify[0]]), meta: source(meta), cohort: prior, timezone, day };
  const report = verified(presentMarketConversion(input, "en"));
  assert.match(report.summary, /Germany had the most inquiry companies/);
  const table = report.sections[0];
  assert.equal(table.kind, "table");
  assert.deepEqual(table.rows[0].slice(0, 7), ["Germany", "5", "1", "5", "1", "20%", "Priority"]);
  assert.match(report.coverage ?? "", /country \(1\) are outside the market comparison/);
  const incomplete = verified(presentMarketConversion({ ...input, orders: source(orders, "partial") }, "en"));
  assert.equal(incomplete.sections[0].kind, "table");
  assert.equal(incomplete.sections[0].rows[0][5], "—");
  assert.equal(incomplete.sections.length, 1);
});

test("product market sales merge parent SKU lines, count distinct buyers and suppress unsupported outreach", () => {
  const item = { productSku: "FILAMENT", sku: "BLUE", quantity: 2, unitPriceMinor: 1_000 };
  const orders = [
    { ...purchase("one", "buyer1", "DE", current.from), items: [item, item, { sku: "FREIGHT", quantity: 1, unitPriceMinor: 100 }] },
    { ...purchase("two", "buyer2", "Germany", current.to, "USD"), items: [{ ...item, sku: "RED" }] },
    { ...purchase("three", "buyer1", "Germany", prior.from), items: [item] },
  ];
  const demand = summarizeProductMarkets(orders, current, prior, "en");
  const products = source([{ sku: "FILAMENT", name: "PLA filament", active: true }]);
  const input = { demand, orders: source(orders).coverage, products, current, prior, timezone };
  const report = verified(presentProductMarkets(input, "en"));
  const [table, outreach] = report.sections;
  assert.equal(table.kind, "table");
  assert.deepEqual(table.rows[0].slice(0, 7), [
    { text: "PLA filament · FILAMENT", href: "/products/FILAMENT" }, "Germany", "2", "2", "6 / 2", "+4", "EUR 40.00 · USD 20.00",
  ]);
  assert.equal(outreach.kind, "list");
  assert.match(outreach.items[0].detail, /2 purchasing companies/);
  const incomplete = verified(presentProductMarkets({ ...input, orders: source(orders, "partial").coverage }, "en"));
  assert.equal(incomplete.sections.length, 1);
  assert.match(incomplete.summary, /coverage is incomplete/);
});
