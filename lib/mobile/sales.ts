import "server-only";
import { analyticsDay } from "../analytics-dashboard";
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

export async function getMobileSalesOverview(viewer: WorkspaceViewer, scope: Scope, requestedThrough?: string) {
  if (scope === "team" && !canReadMobileTeamOverview(viewer)) throw new Error("Team overview is unavailable for this role.");
  const now = new Date();
  const { timezone } = await getWorkspaceSettings();
  const today = analyticsDay(now, timezone);
  const through = requestedThrough ?? today;
  if (!validHomeDate(through) || through > today) {
    throw new MobileOverviewDateError("Choose a valid reporting date up to today.");
  }
  const ownerId = scope === "mine" ? viewer.id : undefined;
  const db = createSupabaseAdmin();
  let followupQuery = db.from("pipeline").select("company_id,company:companies!inner(source)", { count: "exact", head: true })
    .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" }).not("stage", "in", "(won,lost)")
    .lte("next_followup_at", now.toISOString());
  if (ownerId) followupQuery = followupQuery.eq("owner_id", ownerId);
  const [orders, followups] = await Promise.all([
    readOrders({ from: `${through.slice(0, 7)}-01`, through, ownerId, confirmedOnly: true }),
    followupQuery.throwOnError(),
  ]);
  const totals = orderTotals(orders);
  return { through, today, orderValue: totals.length < 2 ? totals[0]?.value ?? 0 : null, currency: totals.length === 1 ? totals[0].currency : null,
    targetProgress: null, followups: followups.count ?? 0, orderTotals: totals };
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
