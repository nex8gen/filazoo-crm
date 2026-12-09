import "server-only";
import { shiftDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { AppLanguage } from "../app-language.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { invoiceLabel } from "../invoices.ts";
import { quotationLabel } from "../quotations.ts";
import { workspaceIdSchema } from "../workspaces.ts";
import {
  buildDecliningAccountsReport, buildOverduePaymentsReport, buildReorderTimingReport, buildStuckDealsReport,
  declineWindows, reorderHistoryStart, type CustomerAccount, type CustomerInvoice, type CustomerOrder,
  type CustomerQuote, type OwnerHomeCustomerPromptId,
} from "./owner-home-customer-reports.ts";
import { confirmedOrderStates, scanOwnerRows, withOwnerHomeData, type OwnerCoverage, type OwnerHomeData, type OwnerSource } from "./owner-home-data.ts";

type Relation<T> = T | T[] | null;
type AccountRow = { id: string; name: string; source: string | null; pipeline?: Relation<{ owner_id?: string | null; next_followup_at?: string | null }> };
type OrderRow = { id: string; number?: number; reference: string; company_id: string; company: Relation<AccountRow>; date: string; status: string; currency?: string; total_minor?: number | string; delivery_date?: string; items?: unknown };
type QuoteRow = { id: string; version: number; company_id: string; company: Relation<AccountRow>; quote_status: "shared" | "accepted"; currency: string; total_minor: number | string | null; valid_until: string | null };
type InvoiceRow = { id: string; number: number; company_id: string | null; company: Relation<AccountRow>; purchase_order_id: string | null; order_managed: boolean; customer_name: string | null; due_day: string | null; currency: string | null; total_minor: number | string | null; paid_minor: number | string | null };
type EventRow = { company_id: string; catalog_id: string; created_at: string; type: "catalog_quotation_share" | "catalog_quotation_accept" };
type MemberRow = { user_id: string; display_name: string | null };

const unsampled = "source.is.null,source.neq.sample_seed";
const first = <T,>(value?: Relation<T>) => Array.isArray(value) ? value[0] : value;
const bounded = (value?: string | null, max = 160) => value?.trim().slice(0, max) || "";
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

function savedDay(value?: string | null) {
  if (!value || !datePattern.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function currencyCode(value?: string | null) {
  const code = bounded(value, 16);
  return /^[A-Z]{3}$/u.test(code) ? code : null;
}

function minorUnits(value?: number | string | null) {
  if (value == null || (typeof value === "string" && !/^\d+$/u.test(value))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function account(scope: OwnerHomeData, linked: Relation<AccountRow>, companyId: string, fallback: string): CustomerAccount | null {
  const company = first(linked);
  if (!company || company.id !== companyId || company.source === "sample_seed") return null;
  const pipeline = first(company.pipeline);
  return { id: company.id, name: bounded(company.name) || fallback, ownerId: pipeline?.owner_id ?? null,
    followupDay: pipeline?.next_followup_at ? savedDay(scope.day(pipeline.next_followup_at)) : null };
}

function companySelection(scope: OwnerHomeData, followups: boolean, inner = true) {
  const pipeline = [scope.allowed("team") ? "owner_id" : "", followups ? "next_followup_at" : ""].filter(Boolean).join(",");
  return `company:companies${inner ? "!inner" : ""}(id,name,source${pipeline ? `,pipeline(${pipeline})` : ""})`;
}

function safeRows<T>(source: OwnerSource<unknown>, rows: T[], removed: number): OwnerSource<T> {
  return { rows, coverage: removed ? { status: rows.length ? "partial" : "unavailable", scanned: rows.length, matching: source.coverage.matching } : source.coverage };
}

function orderedItems(items: unknown) {
  if (!Array.isArray(items)) return [];
  return items.flatMap(value => {
    if (!value || typeof value !== "object") return [];
    const { sku, variantSku, productSku, description, quantity } = value as Record<string, unknown>;
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0) return [];
    const label = [variantSku, sku, productSku, description].find((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()));
    if (!label || /^(?:freight|shipping)$/iu.test(label.trim())) return [];
    return [`${bounded(label, 85)} × ${quantity}`];
  });
}

async function readOrders(scope: OwnerHomeData, enabled: boolean, fallback: string, kind: "late" | "decline" | "reorder", products = false) {
  const fields = ["id,number,company_id,reference,date:document->>orderDate,status:document->>status", companySelection(scope, false),
    kind !== "reorder" ? "currency:document->>currency,total_minor" : "", kind === "late" ? "delivery_date:document->>deliveryDate" : "", products ? "items:document->items" : ""].filter(Boolean).join(",");
  const source = await scanOwnerRows<OrderRow>(enabled, (from, to) => {
    const query = scope.db.from("purchase_orders").select(fields, { count: "exact" }).or(unsampled, { referencedTable: "company" })
      .in("document->>status", kind === "late" ? ["confirmed", "in_production"] : confirmedOrderStates);
    if (kind === "late") query.neq("document->>deliveryDate", "").lt("document->>deliveryDate", scope.today);
    else query.gte("document->>orderDate", kind === "decline" ? declineWindows(scope.today).previous.from : reorderHistoryStart(scope.today))
      .lte("document->>orderDate", kind === "decline" ? shiftDay(scope.today, -1) : scope.today);
    return query.order("id").range(from, to).abortSignal(scope.deadline);
  });
  const rows = source.rows.flatMap(row => {
    const party = account(scope, row.company, row.company_id, fallback);
    const date = savedDay(row.date);
    const deliveryDay = savedDay(row.delivery_date);
    if (!party || !date || (kind === "late" && (!deliveryDay || deliveryDay >= scope.today))) return [];
    return [{ account: party, link: { text: row.number ? `#${row.number}` : bounded(row.reference) || fallback, href: `/purchase-orders/${encodeURIComponent(row.id)}` },
      date, status: row.status, currency: currencyCode(row.currency), minor: minorUnits(row.total_minor), deliveryDay,
      items: products ? orderedItems(row.items) : [] } satisfies CustomerOrder];
  });
  return safeRows(source, rows, source.rows.length - rows.length);
}

async function readInvoices(scope: OwnerHomeData, viewer: WorkspaceViewer, enabled: boolean, fallback: string, snapshotFallback: string) {
  const workspaceId = workspaceIdSchema.safeParse(viewer.workspaceId);
  const fields = `id,number,company_id,purchase_order_id,order_managed,total_minor,paid_minor,customer_name:document->>customerName,due_day:document->>dueDate,currency:document->>currency,${companySelection(scope, false, false)}`;
  const source = await scanOwnerRows<InvoiceRow>(enabled, (from, to) => {
    const query = scope.db.from("invoices").select(fields, { count: "exact" }).eq("status", "issued");
    if (workspaceId.success) query.eq("workspace_id", workspaceId.data);
    return query.order("document->>dueDate", { nullsFirst: false }).order("id").range(from, to).abortSignal(scope.deadline);
  });
  let removed = 0;
  const rows = source.rows.flatMap(row => {
    if (first(row.company)?.source === "sample_seed") return [];
    const party = row.company_id ? account(scope, row.company, row.company_id, fallback) : null;
    if ((row.company_id && !party) || (!workspaceId.success && !party)) { removed++; return []; }
    return [{ account: party, billingName: bounded(row.customer_name) || snapshotFallback,
      link: { text: invoiceLabel(row), href: `/invoices/${encodeURIComponent(row.id)}` }, currency: currencyCode(row.currency), dueDay: savedDay(row.due_day),
      total: minorUnits(row.total_minor), paid: minorUnits(row.paid_minor) } satisfies CustomerInvoice];
  });
  return safeRows(source, rows, removed);
}

async function readQuotes(scope: OwnerHomeData, viewer: WorkspaceViewer, enabled: boolean, followups: boolean, fallback: string, now: Date) {
  const fields = `id,company_id,version,quote_status,currency,total_minor:quote_document->>totalMinor,valid_until:quote_document->>validUntil,${companySelection(scope, followups)}`;
  const source = await scanOwnerRows<QuoteRow>(enabled, (from, to) => scope.db.from("catalogs").select(fields, { count: "exact" })
    .eq("user_id", viewer.id).in("quote_status", ["shared", "accepted"]).is("quote_order_id", null)
    .or(unsampled, { referencedTable: "company" }).order("id").range(from, to).abortSignal(scope.deadline));
  const found = source.rows.flatMap(row => {
    const party = account(scope, row.company, row.company_id, fallback);
    return party ? [{ row, party }] : [];
  });
  // Quotation privacy is enforced by its reader. Verify timestamps only for those exact records.
  const byId = new Map(found.map(item => [item.row.id, item]));
  const ids = [...byId.keys()];
  const eventFields = "company_id,catalog_id:data->>catalogId,created_at,type";
  const scans = [];
  for (let index = 0; index < ids.length; index += 125) {
    const batch = ids.slice(index, index + 125);
    scans.push(scanOwnerRows<EventRow>(enabled, (from, to) => scope.db.from("events").select(eventFields, { count: "exact" })
      .eq("actor_id", viewer.id).in("type", ["catalog_quotation_share", "catalog_quotation_accept"])
      .in("data->>catalogId", batch).lte("created_at", now.toISOString()).order("id").range(from, to).abortSignal(scope.deadline), 500));
  }
  const results = await Promise.all(scans);
  const eventByQuote = new Map<string, string>();
  for (const event of results.flatMap(result => result.rows)) {
    const quote = byId.get(event.catalog_id);
    if (!quote || quote.party.id !== event.company_id || event.type !== (quote.row.quote_status === "accepted" ? "catalog_quotation_accept" : "catalog_quotation_share")) continue;
    const day = savedDay(scope.day(event.created_at));
    if (day && day > (eventByQuote.get(event.catalog_id) ?? "")) eventByQuote.set(event.catalog_id, day);
  }
  const rows = found.map(({ row, party }) => ({ account: party, status: row.quote_status, currency: currencyCode(row.currency), minor: minorUnits(row.total_minor), validUntil: savedDay(row.valid_until),
    statusDay: eventByQuote.get(row.id) ?? null, link: { text: quotationLabel(row), href: `/company-quotations/${encodeURIComponent(row.id)}` } } satisfies CustomerQuote));
  const scanned = results.reduce((total, result) => total + result.coverage.scanned, 0);
  const matching = results.every(result => result.coverage.matching !== null) ? results.reduce((total, result) => total + (result.coverage.matching ?? 0), 0) : null;
  const eventStatus = !results.length ? source.coverage.status
    : results.every(result => result.coverage.status === "unavailable") ? "unavailable"
      : results.some(result => result.coverage.status !== "complete") || rows.some(row => row.statusDay === null) ? "partial" : "complete";
  const events: OwnerCoverage = { status: eventStatus, scanned, matching: eventStatus === "complete" ? matching : null };
  return { quotes: safeRows(source, rows, source.rows.length - rows.length), events };
}

export async function readOwnerHomeCustomerReport(viewer: WorkspaceViewer, policy: AiPolicy["data"], id: OwnerHomeCustomerPromptId, language: AppLanguage, now = new Date(), signal?: AbortSignal) {
  return withOwnerHomeData(viewer, policy, now, signal, async scope => {
    const customers = scope.allowed("customers");
    const billing = customers && scope.allowed("billing");
    const products = scope.allowed("products");
    const followups = customers && scope.allowed("tasks");
    const fallback = language === "zh-CN" ? "客户记录" : "Customer record";
    const snapshotFallback = language === "zh-CN" ? "开票名称未记录" : "Billing name unavailable";
    const membersPromise = scanOwnerRows<MemberRow>(billing && scope.allowed("team"), (from, to) => scope.db.from("workspace_members")
      .select("user_id,display_name", { count: "exact" }).order("user_id").range(from, to).abortSignal(scope.deadline), 500);
    const context = async () => {
      const { rows, coverage } = await membersPromise;
      const ownerNames = coverage.status === "complete" || coverage.status === "partial"
        ? new Map(rows.filter(row => bounded(row.display_name)).map(row => [row.user_id, bounded(row.display_name)])) : null;
      return { today: scope.today, timezone: scope.timezone, language, ownerNames };
    };

    if (id === "stuckDeals") {
      const [data, orders, reportContext] = await Promise.all([
        readQuotes(scope, viewer, billing && products, followups, fallback, now), readOrders(scope, billing, fallback, "late"), context(),
      ]);
      return buildStuckDealsReport(reportContext, data.quotes, data.events, orders, followups);
    }
    if (id === "overduePayments") {
      const [invoices, reportContext] = await Promise.all([readInvoices(scope, viewer, billing, fallback, snapshotFallback), context()]);
      return buildOverduePaymentsReport(reportContext, invoices);
    }
    const [orders, reportContext] = await Promise.all([readOrders(scope, billing, fallback, id === "decliningAccounts" ? "decline" : "reorder", id === "reorderTiming" && products), context()]);
    return id === "decliningAccounts" ? buildDecliningAccountsReport(reportContext, orders) : buildReorderTimingReport(reportContext, orders, products);
  });
}
