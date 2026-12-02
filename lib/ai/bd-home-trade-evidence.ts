import "server-only";
import { analyticsDay, shiftDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { shipmentStatuses, type PortalShipment } from "../customer-portal.ts";
import { getAiSettings } from "../data/ai-settings.ts";
import { getWorkspaceSettings } from "../data/workspace-settings.ts";
import { activeOrderStatuses } from "../purchase-order-overview.ts";
import { orderLineId } from "../purchase-orders.ts";
import { quotationLabel, quotationToday } from "../quotations.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { AiCustomerAccessError } from "./customer-access.ts";

export type BdHomeTradePromptId = "repeatQuoteViews" | "deliveryRisk" | "dealWin";
export type BdHomeTradeCoverage = { status: "complete" | "partial" | "unavailable" | "disabled"; scanned: number; matching: number | null };
type Source<T> = { rows: T[]; coverage: BdHomeTradeCoverage };
type Page = { data: unknown[] | null; count: number | null; error: unknown };
type DataPolicy = AiPolicy["data"];
type Relation<T> = T | T[] | null;
type Account = { id: string; name: string; href: string };
type Money = { currency: string; minor: number };
type Pipeline = { owner_id: string; stage?: string; estimated_value?: string | number | null; currency?: string; next_followup_at?: string | null };
type Company = { id: string; name: string; pipeline: Relation<Pipeline> };
type Quote = { id: string; company_id: string; company: Relation<Company>; user_id: string; version: number; quote_status: string; quote_order_id: string | null; currency: string; total_minor: string | number | null; valid_until: string | null };
type Share = { company_id: string; company: Relation<Company>; catalog_id: string | null; created_at: string };
type Line = { quantity?: number; purchaseOrderLineId?: string };
type Shipment = Pick<PortalShipment, "status" | "expected_delivery" | "updated_at">;
type OrderInvoice = { company_id: string; status: string; items?: Line[] | null; shipment: Relation<Shipment> };
type Order = { id: string; number: number | null; company_id: string; company: Relation<Company>; reference: string | null; status: string; delivery_date: string | null; items?: Line[] | null; invoices: Relation<OrderInvoice> };
type QuoteReference = { reference: string; href: string; status: string; validUntil: string | null };
type RecentShare = QuoteReference & { account: Account; sharedAt: string; value: Money | null };
type DeliveryRisk = "shipmentException" | "estimateAfterPromise" | "pastPromise" | "dueSoon";
type DeliveryVerification = "noRecordedDelivery" | "partialDelivery" | "unverified";
type DeliveryRow = { account: Account; reference: string; href: string; orderStatus: string; promisedDate: string | null; shipmentStatus: Shipment["status"] | null; expectedDelivery: string | null; shipmentUpdatedAt: string | null; deliveryVerification: DeliveryVerification; risk: DeliveryRisk };
type Deal = { account: Account; stage: string | null; value: Money | null; valueSource: "quote" | "pipeline" | null; quotation: QuoteReference | null; followupAt: string | null };
type NextStep = "confirmDecision" | "refreshQuotation" | "createOrder" | "confirmRequirements";
export type BdHomeTradeReport =
  | { kind: "repeatQuoteViews"; viewActivity: "unavailable"; recentlyShared: RecentShare[]; recentlySharedCount: number | null }
  | { kind: "deliveryRisk"; orders: DeliveryRow[]; counts: Record<DeliveryRisk | "missingPromise", number> | null }
  | { kind: "dealWin"; candidates: Deal[]; candidateCount: number | null; focus: Deal | null; nextStep: NextStep | null };
export type BdHomeTradeEvidence = { asOf: string; timezone: string; period: { start: string; end: string }; sources: Record<string, BdHomeTradeCoverage>; report: BdHomeTradeReport };

const scanLimit = 1_000;
const pageSize = 150;
const visibleRows = 6;
const interestedStages = ["interested", "big_order"];
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const emptyCoverage = (status: BdHomeTradeCoverage["status"]): BdHomeTradeCoverage => ({ status, scanned: 0, matching: null });
const hasRows = (status: BdHomeTradeCoverage["status"]) => status === "complete" || status === "partial";
const all = <T,>(relation: Relation<T>): T[] => Array.isArray(relation) ? relation : relation ? [relation] : [];
const first = <T,>(relation: Relation<T>) => all(relation)[0];
const recordLink = (path: string, id: string) => `/${path}/${encodeURIComponent(id)}`;
const clip = (value: string | null | undefined) => value?.trim().slice(0, 140) || "";
const byLatestShipment = (a: Shipment, b: Shipment) => (b.updated_at ?? "").localeCompare(a.updated_at ?? "");

function validDay(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

function money(currency: string | undefined, amount: string | number | null | undefined, multiplier = 1): Money | null {
  const code = currency?.trim();
  if (!code || !/^[A-Z]{3}$/.test(code) || amount === null || amount === undefined || amount === "") return null;
  const number = Number(amount) * multiplier;
  const minor = multiplier === 1 ? number : Math.round(number);
  return Number.isSafeInteger(minor) && minor >= 0 ? { currency: code, minor } : null;
}

async function scan<T>(enabled: boolean, page: (from: number, to: number) => PromiseLike<Page>): Promise<Source<T>> {
  if (!enabled) return { rows: [], coverage: emptyCoverage("disabled") };
  const rows: T[] = [];
  let matching: number | null = null;
  const result = (status: BdHomeTradeCoverage["status"]): Source<T> => ({ rows, coverage: { status, scanned: rows.length, matching } });
  try {
    while (rows.length < scanLimit) {
      const { data, count, error } = await page(rows.length, Math.min(rows.length + pageSize, scanLimit) - 1);
      if (!data || error) return result(rows.length ? "partial" : "unavailable");
      matching = count;
      rows.push(...data as T[]);
      if (count !== null && rows.length === count) return result("complete");
      if (!data.length || (count !== null && rows.length > count)) return result("partial");
    }
    return result("partial");
  } catch {
    return result(rows.length ? "partial" : "unavailable");
  }
}

function assignedCompany(relation: Relation<Company>, companyId: string, userId: string) {
  const company = first(relation);
  return company?.id === companyId && first(company.pipeline)?.owner_id === userId ? company : undefined;
}

function batchesOf<T>(values: readonly T[]) {
  const batches: T[][] = [];
  for (let offset = 0; offset < values.length; offset += pageSize) batches.push(values.slice(offset, offset + pageSize));
  return batches;
}

function recheckedCoverage(coverage: BdHomeTradeCoverage, original: number, verified: number): BdHomeTradeCoverage {
  return original === verified ? coverage : { status: verified ? "partial" : "unavailable", scanned: verified, matching: null };
}

function account(company: Company): Account {
  return { id: company.id, name: clip(company.name) || "Customer", href: recordLink("companies", company.id) };
}

function quoteReference(quote: Quote, today: string): QuoteReference {
  const validUntil = validDay(quote.valid_until);
  return { reference: quotationLabel(quote), href: recordLink("company-quotations", quote.id), validUntil,
    status: quote.quote_order_id ? "converted" : quote.quote_status === "shared" && validUntil && validUntil < today ? "expired" : quote.quote_status };
}

function verifyDelivery(items: Line[] | null | undefined, delivered: OrderInvoice[]): DeliveryVerification | "full" {
  if (!delivered.length) return "noRecordedDelivery";
  if (!Array.isArray(items) || !items.length || items.some(item => !Number.isFinite(item?.quantity) || (item.quantity ?? 0) <= 0)) return "unverified";
  const quantities = new Map(items.map((_, index) => [orderLineId(index), 0]));
  let allLinesLinked = true;
  for (const invoice of delivered) {
    if (!Array.isArray(invoice.items) || !invoice.items.length) { allLinesLinked = false; continue; }
    for (const item of invoice.items) {
      const id = item?.purchaseOrderLineId;
      const quantity = item?.quantity ?? 0;
      if (!id || !quantities.has(id) || !Number.isFinite(quantity) || quantity <= 0) { allLinesLinked = false; continue; }
      quantities.set(id, (quantities.get(id) ?? 0) + quantity);
    }
  }
  if (items.every((item, index) => (quantities.get(orderLineId(index)) ?? 0) >= (item.quantity ?? 0))) return "full";
  return allLinesLinked ? "partialDelivery" : "unverified";
}

const deliveryRank: Record<DeliveryRisk, number> = { shipmentException: 0, estimateAfterPromise: 1, pastPromise: 2, dueSoon: 3 };

function inspectDelivery(order: Order, customer: Account, today: string, end: string): { row: DeliveryRow | null; missingPromise: boolean } {
  const invoices = all(order.invoices).filter(invoice => invoice.status === "issued" && invoice.company_id === customer.id);
  const deliveryVerification = verifyDelivery(order.items, invoices.filter(invoice => first(invoice.shipment)?.status === "delivered"));
  if (deliveryVerification === "full") return { row: null, missingPromise: false };

  const promisedDate = validDay(order.delivery_date);
  const recorded = invoices.flatMap(invoice => all(invoice.shipment)).filter(shipment => shipmentStatuses.includes(shipment.status));
  const shipments = recorded.filter(shipment => shipment.status !== "delivered");
  const exception = shipments.filter(shipment => shipment.status === "exception").sort(byLatestShipment)[0];
  const slowest = shipments.filter(shipment => validDay(shipment.expected_delivery))
    .sort((a, b) => b.expected_delivery.localeCompare(a.expected_delivery))[0];
  const selected = exception ?? slowest ?? shipments.sort(byLatestShipment)[0];
  const expectedDelivery = validDay(selected?.expected_delivery);
  const missingEstimate = !expectedDelivery || invoices.some(invoice => {
    const shipment = first(invoice.shipment);
    return !shipment || (shipment.status !== "delivered" && !validDay(shipment.expected_delivery));
  });
  const risk: DeliveryRisk | null = exception ? "shipmentException"
    : promisedDate && expectedDelivery && expectedDelivery > promisedDate ? "estimateAfterPromise"
    : promisedDate && promisedDate < today ? "pastPromise"
    : promisedDate && promisedDate <= end && missingEstimate ? "dueSoon"
    : null;
  const shipment = selected ?? recorded.sort(byLatestShipment)[0];
  const row = risk ? { account: customer, reference: order.number ? `#${order.number}` : clip(order.reference) || "Purchase order",
    href: recordLink("purchase-orders", order.id), orderStatus: order.status, promisedDate, shipmentStatus: shipment?.status ?? null, expectedDelivery,
    shipmentUpdatedAt: shipment?.updated_at ?? null, deliveryVerification, risk } : null;
  return { row, missingPromise: !promisedDate };
}

function sortDeals(a: Deal, b: Deal) {
  const rank = (deal: Deal) => deal.quotation?.status === "accepted" ? 0 : deal.quotation?.status === "shared" ? 1 : deal.quotation ? 2 : 3;
  return rank(a) - rank(b) || (a.quotation?.validUntil ?? a.followupAt ?? "9999").localeCompare(b.quotation?.validUntil ?? b.followupAt ?? "9999")
    || a.account.name.localeCompare(b.account.name) || (a.quotation?.reference ?? a.account.id).localeCompare(b.quotation?.reference ?? b.account.id);
}

function dealNextStep(deal: Deal): NextStep {
  if (deal.quotation?.status === "accepted") return "createOrder";
  if (deal.quotation?.status === "expired") return "refreshQuotation";
  return deal.quotation ? "confirmDecision" : "confirmRequirements";
}

/** Report data is scoped and re-read on every request. No inference from unrelated customer activity. */
export async function readBdHomeTradeEvidence(viewer: WorkspaceViewer, dataPolicy: DataPolicy, id: BdHomeTradePromptId, now = new Date(), signal?: AbortSignal): Promise<BdHomeTradeEvidence> {
  if (viewer.role !== "bd_manager") throw new AiCustomerAccessError("This report requires a business development manager.");
  return withWorkspaceViewer(viewer, async (): Promise<BdHomeTradeEvidence> => {
    const [{ policy }, { timezone }] = await Promise.all([getAiSettings(), getWorkspaceSettings()]);
    const allowed = (key: keyof DataPolicy) => policy.enabled && policy.data[key] && dataPolicy[key];
    const customers = allowed("customers");
    const billing = customers && allowed("billing");
    const products = allowed("products");
    const quotations = billing && products;
    const followups = customers && allowed("tasks");
    const asOf = now.toISOString();
    const today = analyticsDay(now, timezone);
    const quoteBusinessDay = quotationToday(now);
    const start = id === "deliveryRisk" ? today : shiftDay(today, -29);
    const end = id === "deliveryRisk" ? shiftDay(today, 6) : today;
    const base = { asOf, timezone, period: { start, end } };
    const deadline = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
    const db = createSupabaseAdmin();
    const stages = ["owner_id", id === "dealWin" && "stage", id === "dealWin" && billing && "estimated_value,currency", id === "dealWin" && followups && "next_followup_at"].filter(Boolean).join(",");
    const companyFields = `id,name,pipeline!inner(${stages})`;
    const companyJoin = `company:companies!inner(${companyFields})`;
    const quoteFields = `id,user_id,company_id,version,quote_status,quote_order_id,currency,total_minor:quote_document->>totalMinor,valid_until:quote_document->>validUntil,${companyJoin}`;
    const quoteQuery = () => db.from("catalogs").select(quoteFields, { count: "exact" })
      .eq("user_id", viewer.id).eq("company.pipeline.owner_id", viewer.id)
      .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" });
    const recheckAssignments = async (companyIds: string[]) => {
      const ids = [...new Set(companyIds)];
      const verified = await Promise.all(batchesOf(ids).map(batch => scan<{ company_id: string }>(customers, (from, to) => db.from("pipeline")
        .select("company_id", { count: "exact" }).eq("owner_id", viewer.id).in("company_id", batch).order("company_id").range(from, to).abortSignal(deadline))));
      return new Set(verified.filter(source => source.coverage.status === "complete").flatMap(source => source.rows.map(row => row.company_id)));
    };

    if (id === "repeatQuoteViews") {
      // The CRM records staff sharing a quote and outcomes, with no customer view event.
      const shares = await scan<Share>(quotations, (from, to) => db.from("events")
        .select(`company_id,created_at,catalog_id:data->>catalogId,${companyJoin}`, { count: "exact" })
        .eq("type", "catalog_quotation_share").eq("actor_id", viewer.id).eq("company.pipeline.owner_id", viewer.id)
        .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
        .gte("created_at", `${shiftDay(start, -1)}T00:00:00Z`).lte("created_at", asOf)
        .order("created_at", { ascending: false }).order("id").range(from, to).abortSignal(deadline));
      const shareByQuote = new Map<string, Share>();
      for (const event of shares.rows) {
        if (!event.catalog_id || !uuid.test(event.catalog_id) || shareByQuote.has(event.catalog_id) || !assignedCompany(event.company, event.company_id, viewer.id)) continue;
        const day = analyticsDay(event.created_at, timezone);
        if (day >= start && day <= today) shareByQuote.set(event.catalog_id, event);
      }
      const records = await Promise.all(batchesOf([...shareByQuote.keys()]).map(ids => scan<Quote>(quotations, (from, to) => quoteQuery()
        .in("id", ids).order("id").range(from, to).abortSignal(deadline))));
      const matched = records.flatMap(source => source.rows).flatMap(quote => {
        const event = shareByQuote.get(quote.id);
        const company = assignedCompany(quote.company, quote.company_id, viewer.id);
        if (!company || event?.company_id !== quote.company_id || quote.user_id !== viewer.id) return [];
        return [{ ...quoteReference(quote, quoteBusinessDay), account: account(company), sharedAt: event.created_at, value: money(quote.currency, quote.total_minor) }];
      }).sort((a, b) => b.sharedAt.localeCompare(a.sharedAt));
      const assigned = await recheckAssignments(matched.map(row => row.account.id));
      const verified = matched.filter(row => assigned.has(row.account.id));
      const quotesComplete = records.every(source => source.coverage.status === "complete");
      const status = !quotations ? "disabled" : !hasRows(shares.coverage.status) ? "unavailable" : quotesComplete ? "complete"
        : records.some(source => hasRows(source.coverage.status)) ? "partial" : "unavailable";
      return { ...base, sources: { quoteViews: emptyCoverage(quotations ? "unavailable" : "disabled"), shares: shares.coverage,
        quotations: recheckedCoverage({ status, scanned: records.reduce((total, source) => total + source.coverage.scanned, 0),
          matching: status === "complete" ? verified.length : null }, matched.length, verified.length) },
        report: { kind: id, viewActivity: "unavailable", recentlyShared: verified.slice(0, visibleRows),
          recentlySharedCount: quotesComplete && shares.coverage.status === "complete" && matched.length === verified.length ? verified.length : null } };
    }

    if (id === "deliveryRisk") {
      const lineItems = products ? ",items:document->items" : "";
      const orderFields = `id,number,company_id,reference:document->>reference,status:document->>status,delivery_date:document->>deliveryDate${lineItems},${companyJoin},invoices:invoices!invoices_purchase_order_id_fkey(company_id,status${lineItems},company:companies!inner(pipeline!inner(owner_id)),shipment:customer_portal_shipments(status,expected_delivery,updated_at))`;
      const active = await scan<Order>(billing, (from, to) => db.from("purchase_orders").select(orderFields, { count: "exact" })
        .eq("company.pipeline.owner_id", viewer.id).eq("invoices.company.pipeline.owner_id", viewer.id).eq("invoices.status", "issued")
        .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
        .in("document->>status", [...activeOrderStatuses]).order("id").range(from, to).abortSignal(deadline));
      const assigned = await recheckAssignments(active.rows.map(row => row.company_id));
      const verified = active.rows.filter(order => assigned.has(order.company_id) && assignedCompany(order.company, order.company_id, viewer.id));
      const coverage = recheckedCoverage(active.coverage, active.rows.length, verified.length);
      const counts = { shipmentException: 0, estimateAfterPromise: 0, pastPromise: 0, dueSoon: 0, missingPromise: 0 };
      const orders: DeliveryRow[] = [];
      for (const order of verified) {
        const company = assignedCompany(order.company, order.company_id, viewer.id);
        if (!company || !activeOrderStatuses.some(status => status === order.status)) continue;
        const { row, missingPromise } = inspectDelivery(products ? order : { ...order, items: null }, account(company), today, end);
        if (missingPromise) counts.missingPromise++;
        if (row) { orders.push(row); counts[row.risk]++; }
      }
      orders.sort((a, b) => deliveryRank[a.risk] - deliveryRank[b.risk] || (a.promisedDate ?? "9999").localeCompare(b.promisedDate ?? "9999") || a.href.localeCompare(b.href));
      return { ...base, sources: { orders: coverage },
        report: { kind: id, orders: orders.slice(0, visibleRows), counts: hasRows(coverage.status) ? counts : null } };
    }

    const [pipeline, openQuotes] = await Promise.all([
      scan<Company>(customers, (from, to) => db.from("companies").select(companyFields, { count: "exact" })
        .eq("pipeline.owner_id", viewer.id).in("pipeline.stage", interestedStages)
        .or("source.is.null,source.neq.sample_seed").order("id").range(from, to).abortSignal(deadline)),
      scan<Quote>(quotations, (from, to) => quoteQuery()
        .in("quote_status", ["shared", "accepted"]).is("quote_order_id", null)
        .or(`quote_status.eq.accepted,quote_document->>validUntil.gte.${start},quote_document->>validUntil.is.null,quote_document->>validUntil.eq.""`)
        .order("id").range(from, to).abortSignal(deadline)),
    ]);
    const candidate = (company: Company, quote?: Quote): Deal => {
      const opportunity = first(company.pipeline);
      const quoteValue = quote && money(quote.currency, quote.total_minor);
      const estimated = billing && money(opportunity?.currency, opportunity?.estimated_value, 100);
      return { account: account(company), stage: opportunity?.stage ?? null, value: quoteValue || estimated || null,
        valueSource: quoteValue ? "quote" : estimated ? "pipeline" : null,
        quotation: quote ? quoteReference(quote, quoteBusinessDay) : null, followupAt: followups ? opportunity?.next_followup_at ?? null : null };
    };
    const candidates: Deal[] = [];
    const quotedAccounts = new Set<string>();
    for (const quote of openQuotes.rows) {
      const company = assignedCompany(quote.company, quote.company_id, viewer.id);
      if (!company || quote.user_id !== viewer.id || quote.quote_order_id || !["shared", "accepted"].includes(quote.quote_status)) continue;
      const validUntil = validDay(quote.valid_until);
      if (quote.quote_status === "shared" && validUntil && validUntil < start) continue;
      candidates.push(candidate(company, quote));
      quotedAccounts.add(company.id);
    }
    for (const company of pipeline.rows) {
      if (!quotedAccounts.has(company.id) && first(company.pipeline)?.owner_id === viewer.id && interestedStages.includes(first(company.pipeline)?.stage ?? "")) {
        candidates.push(candidate(company));
      }
    }
    const assigned = await recheckAssignments(candidates.map(row => row.account.id));
    const verified = candidates.filter(deal => assigned.has(deal.account.id)).sort(sortDeals);
    const originalQuotes = candidates.filter(deal => deal.quotation).length;
    const keptQuotes = verified.filter(deal => deal.quotation).length;
    const pipelineCoverage = recheckedCoverage(pipeline.coverage, candidates.length - originalQuotes, verified.length - keptQuotes);
    const quoteCoverage = recheckedCoverage(openQuotes.coverage, originalQuotes, keptQuotes);
    const complete = pipelineCoverage.status === "complete" && quoteCoverage.status === "complete" && candidates.length === verified.length;
    const focus = complete && verified.length === 1 ? verified[0] : null;
    return { ...base, sources: { pipeline: pipelineCoverage, quotations: quoteCoverage },
      report: { kind: id, candidates: verified.slice(0, visibleRows), candidateCount: complete ? verified.length : null, focus, nextStep: focus ? dealNextStep(focus) : null } };
  });
}
