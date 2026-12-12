import "server-only";
import { analyticsDay, shiftDay } from "../analytics-dashboard";
import type { WorkspaceViewer } from "../auth";
import { getWorkspaceSettings } from "../data/workspace-settings";
import { validHomeDate } from "../home";
import { activeOrderStatuses } from "../purchase-order-overview";
import { createSupabaseAdmin } from "../supabase/admin";
import { monthKeys, orderTotals } from "./sales-summary";

const confirmedStatuses = [...activeOrderStatuses, "completed"];
const orderFields = "id,company_id,reference,status:document->>status,currency:document->>currency,date:document->>orderDate,product:document->items->0->>description,total_minor";
const pageSize = 500;
type Scope = "team" | "mine";
type Order = { id: string; company_id: string; reference: string; status: string; currency: string; date: string; product: string | null; total_minor: number };

export function canReadMobileTeamOverview(viewer: WorkspaceViewer) {
  return viewer.role === "admin" || viewer.role === "operator";
}

async function readOrders(input: { from?: string; through: string; companyIds?: string[]; ownerId?: string; confirmedOnly?: boolean; limit?: number }) {
  if (input.companyIds?.length === 0) return [];
  const db = createSupabaseAdmin();
  const linkedCompany = input.ownerId ? "company:companies!inner(source,pipeline!inner(owner_id))" : "company:companies!inner(source)";
  const orders: Order[] = [];
  const deadline = AbortSignal.timeout(12_000);
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from("purchase_orders").select(`${orderFields},${linkedCompany}`)
      .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
      .lte("document->>orderDate", input.through);
    if (input.from) query = query.gte("document->>orderDate", input.from);
    if (input.ownerId) query = query.eq("company.pipeline.owner_id", input.ownerId);
    if (input.companyIds) query = query.in("company_id", input.companyIds);
    query = input.confirmedOnly ? query.in("document->>status", confirmedStatuses) : query.neq("document->>status", "draft");
    const { data } = await query.order("document->>orderDate", { ascending: false }).order("id")
      .range(offset, offset + (input.limit ?? pageSize) - 1).abortSignal(deadline).throwOnError();
    const page = (data ?? []) as unknown as Order[];
    orders.push(...page);
    if (input.limit || page.length < pageSize) return orders;
  }
}

export class MobileOverviewDateError extends Error {}

export type MobileOverviewTrendPoint = { date: string; previousDate: string; current: number | null; previous: number | null };
export type MobileOverviewTrend = { current: number | null; previous: number | null; points: MobileOverviewTrendPoint[] };
export type MobileOverviewTrends = {
  sales: (MobileOverviewTrend & { currency: string }) | null;
  leads: MobileOverviewTrend;
  emailsSent: MobileOverviewTrend;
  orders: MobileOverviewTrend;
  conversion: MobileOverviewTrend;
};

async function readLeadRows(input: { from: string; through: string; ownerId?: string }) {
  const db = createSupabaseAdmin();
  const rows: { id: string; created_at: string }[] = [];
  const deadline = AbortSignal.timeout(12_000);
  // Wide UTC bounds; rows are bucketed by workspace day so timezone offsets never drop activity.
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from("companies").select(`id,created_at${input.ownerId ? ",pipeline!inner(owner_id)" : ""}`)
      .or("source.is.null,source.neq.sample_seed")
      .gte("created_at", `${shiftDay(input.from, -1)}T00:00:00.000Z`)
      .lte("created_at", `${shiftDay(input.through, 1)}T23:59:59.999Z`);
    if (input.ownerId) query = query.eq("pipeline.owner_id", input.ownerId);
    const { data } = await query.order("created_at").order("id")
      .range(offset, offset + pageSize - 1).abortSignal(deadline).throwOnError();
    const page = (data ?? []) as unknown as { id: string; created_at: string }[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function readSentEmailRows(input: { from: string; through: string; ownerId?: string }) {
  const db = createSupabaseAdmin();
  const rows: { sent_at: string | null; created_at: string }[] = [];
  const deadline = AbortSignal.timeout(12_000);
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from("emails").select("sent_at,created_at")
      .eq("direction", "sent").eq("status", "sent").not("sent_at", "is", null)
      .gte("sent_at", `${shiftDay(input.from, -1)}T00:00:00.000Z`)
      .lte("sent_at", `${shiftDay(input.through, 1)}T23:59:59.999Z`);
    if (input.ownerId) query = query.eq("owner_id", input.ownerId);
    const { data } = await query.order("sent_at").order("id")
      .range(offset, offset + pageSize - 1).abortSignal(deadline).throwOnError();
    const page = (data ?? []) as unknown as { sent_at: string | null; created_at: string }[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export async function getMobileSalesOverview(viewer: WorkspaceViewer, scope: Scope, requestedThrough?: string, requestedFrom?: string) {
  if (scope === "team" && !canReadMobileTeamOverview(viewer)) throw new Error("Team overview is unavailable for this role.");
  const now = new Date();
  const { timezone } = await getWorkspaceSettings();
  const today = analyticsDay(now, timezone);
  const through = requestedThrough ?? today;
  if (!validHomeDate(through) || through > today) {
    throw new MobileOverviewDateError("Choose a valid reporting date up to today.");
  }
  // Any period can be selected: from the start date through the reporting date,
  // defaulting to the month through the reporting date like the CRM home report.
  if (requestedFrom !== undefined && (!validHomeDate(requestedFrom) || requestedFrom > through)) {
    throw new MobileOverviewDateError("Choose a valid start date on or before the reporting date.");
  }
  const currentFrom = requestedFrom ?? `${through.slice(0, 7)}-01`;
  const days = Math.round((Date.parse(through) - Date.parse(currentFrom)) / 86400000) + 1;
  if (days > 366) throw new MobileOverviewDateError("Choose a reporting period of one year or less.");
  const ownerId = scope === "mine" ? viewer.id : undefined;
  const db = createSupabaseAdmin();
  let followupQuery = db.from("pipeline").select("company_id,company:companies!inner(source)", { count: "exact", head: true })
    .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" }).not("stage", "in", "(won,lost)")
    .lte("next_followup_at", now.toISOString());
  if (ownerId) followupQuery = followupQuery.eq("owner_id", ownerId);
  // The previous period is the equal-length window that ends the day before the
  // selected period starts, matching the CRM home comparison.
  const previousFrom = shiftDay(currentFrom, -days);
  const previousTo = shiftDay(currentFrom, -1);
  const [orders, leads, emails, followups] = await Promise.all([
    readOrders({ from: previousFrom, through, ownerId, confirmedOnly: true }),
    readLeadRows({ from: previousFrom, through, ownerId }),
    readSentEmailRows({ from: previousFrom, through, ownerId }),
    followupQuery.throwOnError(),
  ]);
  const totals = orderTotals(orders.filter(order => order.date >= currentFrom && order.date <= through));
  const skeleton: { date: string; previousDate: string; current: number; previous: number }[] = Array.from({ length: days }, (_, index) => ({
    date: shiftDay(currentFrom, index),
    previousDate: shiftDay(previousFrom, index),
    current: 0, previous: 0,
  }));
  const orderPoints = skeleton.map(point => ({ ...point }));
  const salesPoints = skeleton.map(point => ({ ...point }));
  const leadPoints = skeleton.map(point => ({ ...point }));
  const emailPoints = skeleton.map(point => ({ ...point }));
  const dayIndex = (day: string, start: string) => Math.round((Date.parse(day) - Date.parse(start)) / 86400000);
  const inCurrent = (day: string) => day >= currentFrom && day <= through;
  const inPrevious = (day: string) => day >= previousFrom && day <= previousTo;
  // The mobile chart plots a single line, so it follows the workspace's dominant currency.
  const salesCurrency = orderTotals(orders.filter(order => inCurrent(order.date))).sort((a, b) => b.value - a.value)[0]?.currency
    ?? orderTotals(orders).sort((a, b) => b.value - a.value)[0]?.currency ?? null;
  for (const order of orders) {
    const field = inCurrent(order.date) ? "current" : inPrevious(order.date) ? "previous" : null;
    if (!field) continue;
    const index = dayIndex(order.date, field === "current" ? currentFrom : previousFrom);
    if (index < 0 || index >= days) continue;
    orderPoints[index][field]++;
    if (order.currency === salesCurrency) salesPoints[index][field] += order.total_minor;
  }
  const leadDays = new Map(leads.map(lead => [lead.id, analyticsDay(lead.created_at, timezone)]));
  for (const day of leadDays.values()) {
    if (inCurrent(day)) leadPoints[dayIndex(day, currentFrom)].current++;
    else if (inPrevious(day)) leadPoints[dayIndex(day, previousFrom)].previous++;
  }
  for (const email of emails) {
    const day = analyticsDay(email.sent_at || email.created_at, timezone);
    if (inCurrent(day)) emailPoints[dayIndex(day, currentFrom)].current++;
    else if (inPrevious(day)) emailPoints[dayIndex(day, previousFrom)].previous++;
  }
  // A conversion is a unique new lead with a confirmed order on or after its creation day.
  const convertedIds = (from: string, to: string) => new Set(orders.filter(order => {
    const leadDay = leadDays.get(order.company_id);
    return leadDay && order.date >= leadDay && order.date >= from && order.date <= to;
  }).map(order => order.company_id));
  const convertedCurrent = convertedIds(currentFrom, through);
  const convertedPrevious = convertedIds(previousFrom, previousTo);
  const convertedCounts = skeleton.map(point => ({ ...point }));
  for (const [companyId, day] of leadDays) {
    if (inCurrent(day)) convertedCounts[dayIndex(day, currentFrom)].current += convertedCurrent.has(companyId) ? 1 : 0;
    else if (inPrevious(day)) convertedCounts[dayIndex(day, previousFrom)].previous += convertedPrevious.has(companyId) ? 1 : 0;
  }
  const conversionPoints = skeleton.map((point, index) => ({
    ...point,
    current: leadPoints[index].current ? convertedCounts[index].current / leadPoints[index].current * 100 : null,
    previous: leadPoints[index].previous ? convertedCounts[index].previous / leadPoints[index].previous * 100 : null,
  }));
  const sum = (values: (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
  const conversionTotal = (from: string, to: string, converted: Set<string>) => {
    let total = 0, won = 0;
    for (const [companyId, day] of leadDays) {
      if (day < from || day > to) continue;
      total++;
      if (converted.has(companyId)) won++;
    }
    return total ? won / total * 100 : null;
  };
  const trends: MobileOverviewTrends = {
    sales: salesCurrency ? { currency: salesCurrency, current: sum(salesPoints.map(point => point.current)), previous: sum(salesPoints.map(point => point.previous)), points: salesPoints } : null,
    leads: { current: sum(leadPoints.map(point => point.current)), previous: sum(leadPoints.map(point => point.previous)), points: leadPoints },
    emailsSent: { current: sum(emailPoints.map(point => point.current)), previous: sum(emailPoints.map(point => point.previous)), points: emailPoints },
    orders: { current: sum(orderPoints.map(point => point.current)), previous: sum(orderPoints.map(point => point.previous)), points: orderPoints },
    conversion: { current: conversionTotal(currentFrom, through, convertedCurrent), previous: conversionTotal(previousFrom, previousTo, convertedPrevious), points: conversionPoints },
  };
  return { through, today, orderValue: totals.length < 2 ? totals[0]?.value ?? 0 : null, currency: totals.length === 1 ? totals[0].currency : null,
    targetProgress: null, followups: followups.count ?? 0, orderTotals: totals, trends };
}

export async function getMobileAccountSales(companyIds: string[], includeRecent = false) {
  if (!companyIds.length) return new Map();
  const { timezone } = await getWorkspaceSettings();
  const today = analyticsDay(new Date(), timezone);
  const months = monthKeys(today, 6);
  const [orders, stages, recentOrders] = await Promise.all([
    readOrders({ from: `${months[0]}-01`, through: today, companyIds }),
    createSupabaseAdmin().from("pipeline").select("company_id,stage").in("company_id", companyIds).throwOnError(),
    includeRecent ? readOrders({ through: today, companyIds, limit: 12 }) : null,
  ]);
  const stageById = new Map((stages.data ?? []).map(row => [row.company_id as string, row.stage as string]));
  return new Map(companyIds.map(id => {
    const history = orders.filter(order => order.company_id === id);
    const confirmed = history.filter(order => confirmedStatuses.includes(order.status));
    const totals = orderTotals(confirmed);
    const currency = totals.length === 1 ? totals[0].currency : null;
    const monthlyByCurrency = totals.map(({ currency }) => ({ currency, monthly: months.map(month => ({ month,
      value: confirmed.filter(order => order.currency === currency && order.date.startsWith(month)).reduce((sum, order) => sum + order.total_minor, 0) })) }));
    const monthly = monthlyByCurrency.length === 1 ? monthlyByCurrency[0].monthly : [];
    const recent = (recentOrders?.filter(order => order.company_id === id) ?? history.slice(0, 12)).map(order => ({ id: order.id, title: order.reference, amount: order.total_minor,
      currency: order.currency, status: order.status, date: order.date }));
    return [id, { product: recentOrders?.find(order => order.company_id === id)?.product ?? history[0]?.product ?? null,
      status: stageById.get(id) ?? null, orderValue: totals.length < 2 ? totals[0]?.value ?? 0 : null,
      currency, sparkline: monthly.map(point => point.value), sales: { currency, monthly, monthlyByCurrency, orders: recent, orderTotals: totals } }];
  }));
}
