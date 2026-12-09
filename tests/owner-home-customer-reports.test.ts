import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDecliningAccountsReport, buildOverduePaymentsReport, buildReorderTimingReport, buildStuckDealsReport,
  type CustomerAccount, type CustomerInvoice, type CustomerOrder, type CustomerQuote,
} from "../lib/ai/owner-home-customer-reports.ts";
import type { OwnerSource } from "../lib/ai/owner-home-data.ts";
import { ownerHomeReportSchema } from "../lib/ai/owner-home-report.ts";

const context = { today: "2026-12-09", timezone: "Asia/Shanghai", language: "en" as const, ownerNames: new Map([["owner", "Casey"]]) };
const account: CustomerAccount = { id: "first", name: "First Account", ownerId: "owner", followupDay: null };
const second = { ...account, id: "second", name: "Second Account" };
const order = (id: string, date: string, changes?: Partial<CustomerOrder>): CustomerOrder => ({
  account, link: { text: id, href: `/purchase-orders/${id}` }, date, status: "confirmed", currency: "USD", minor: 10000,
  deliveryDay: null, items: ["PRODUCT-123 × 10"], ...changes,
});
function source<T>(rows: T[], status: OwnerSource<T>["coverage"]["status"] = "complete"): OwnerSource<T> {
  return { rows, coverage: { status, scanned: rows.length, matching: status === "complete" ? rows.length : null } };
}

test("stuck deals use dated records and keep fulfillment delays separate", () => {
  const quote = (id: string, changes: Partial<CustomerQuote>): CustomerQuote => ({
    account, link: { text: id, href: `/company-quotations/${id}` }, status: "shared", currency: "USD", minor: 5000, validUntil: null, statusDay: null, ...changes,
  });
  const orders = source([order("late", "2026-11-01", { deliveryDay: "2026-12-06", status: "in_production" })]);
  const report = buildStuckDealsReport(context, source([
    quote("missing-event", {}),
    quote("accepted-dated", { account: second, status: "accepted", statusDay: "2026-12-01" }),
    quote("shared-expired", { validUntil: "2026-12-02" }),
  ]), source([], "partial").coverage, orders, true);
  assert.equal(ownerHomeReportSchema.safeParse(report).success, true);
  assert.equal(report.sections.length, 2);
  assert.match(report.summary, /Coverage limits/);
  const output = JSON.stringify(report);
  assert.match(output, /accepted-dated/);
  assert.match(output, /shared-expired/);
  assert.match(output, /Late active orders/);
  assert.doesNotMatch(output, /missing-event/);
});

test("overdue balances respect local date, paid amounts, currencies and unlinked snapshots", () => {
  const invoice = (id: string, changes: Partial<CustomerInvoice>): CustomerInvoice => ({ account, billingName: account.name,
    link: { text: id, href: `/invoices/${id}` }, currency: "USD", dueDay: "2026-12-02", total: 20000, paid: 5000, ...changes });
  const report = buildOverduePaymentsReport(context, source([
    invoice("most-overdue", { account: null, billingName: "Saved debtor", dueDay: "2026-12-01", currency: "EUR", paid: 0 }),
    invoice("partially-paid", {}),
    invoice("due-today", { dueDay: context.today }),
    invoice("fully-paid", { paid: 20000 }),
    invoice("missing-due-date", { dueDay: null }),
  ]));
  assert.equal(ownerHomeReportSchema.safeParse(report).success, true);
  assert.match(report.summary, /oldest verified item is Saved debtor/);
  assert.match(report.coverage ?? "", /1 issued invoice/);
  const output = JSON.stringify(report);
  assert.match(output, /Saved debtor \(billing snapshot\)/);
  assert.match(output, /USD 150\.00/);
  assert.match(output, /EUR 200\.00/);
  assert.doesNotMatch(output, /due-today|fully-paid|missing-due-date/);
});

test("account decline uses a prior baseline without comparing amounts across currencies", () => {
  const rows = [order("prior-order", "2026-08-01", { minor: 40000 }), order("new-order", "2026-10-01", { minor: 10000 }),
    order("only-current", "2026-11-01", { account: second, currency: "CNY", minor: 90000 }),
    order("prior-eur", "2026-08-02", { account: second, currency: "EUR", minor: 6000 }),
    order("missing-current-eur", "2026-11-02", { account: second, currency: "EUR", minor: null })];
  const report = buildDecliningAccountsReport(context, source(rows));
  assert.equal(ownerHomeReportSchema.safeParse(report).success, true);
  assert.match(JSON.stringify(report), /USD 300\.00 \(75%\)/);
  assert.doesNotMatch(JSON.stringify(report.sections), /Second Account/);
  assert.equal(buildDecliningAccountsReport(context, source(rows, "partial")).sections.length, 0);
});

test("reorder cadence requires distinct regular purchase dates and complete coverage", () => {
  const rows = [
    order("first", "2026-08-10"), order("second", "2026-09-09"), order("third", "2026-10-09"), order("latest", "2026-11-08"),
    order("same-date", "2026-11-08"),
    order("irregular-1", "2026-08-01", { account: second }), order("irregular-2", "2026-10-10", { account: second }),
    order("irregular-3", "2026-11-01", { account: second }), order("irregular-4", "2026-11-08", { account: second }),
  ];
  const report = buildReorderTimingReport(context, source(rows), true);
  assert.equal(ownerHomeReportSchema.safeParse(report).success, true);
  assert.match(JSON.stringify(report.sections), /30 days \(3 gaps\).*2026-12-08/);
  assert.doesNotMatch(JSON.stringify(report.sections), /Second Account/);
  assert.doesNotMatch(JSON.stringify(buildReorderTimingReport(context, source(rows), false).sections), /PRODUCT-123/);
  assert.equal(buildReorderTimingReport(context, source(rows, "partial"), true).sections.length, 0);
});
