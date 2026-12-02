import "server-only";
import { analyticsChannelForSource, analyticsDay, shiftDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { getAiSettings } from "../data/ai-settings.ts";
import { configuredErp } from "../data/erp-settings.ts";
import { getWorkspaceSettings } from "../data/workspace-settings.ts";
import type { OwnerHomePrompt } from "../home-prompts.ts";
import { homePreviousRange, type HomeRange } from "../home.ts";
import { makeLeadCountryOptions } from "../lead-country-picker.ts";
import { quotationLabel } from "../quotations.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { AiCustomerAccessError } from "./customer-access.ts";

type PromptId = OwnerHomePrompt["id"];
type Policy = AiPolicy["data"];
type Coverage = { status: "complete" | "partial" | "unavailable" | "disabled"; scanned: number; matching: number | null };
type Source<T> = { rows: T[]; coverage: Coverage };
type Page = { data: unknown[] | null; count: number | null; error: unknown };
type Relation<T> = T | T[] | null;
type Account = { owner_id?: string | null; stage?: string; next_followup_at?: string | null; estimated_value?: number | null; currency?: string };
type Company = { id: string; name?: string; country?: string | null; source?: string | null; created_at: string; pipeline?: Relation<Account> };
type Order = { id: string; reference?: string; company_id: string; order_date: string; status: string; currency: string; total_minor: number; delivery_date?: string; items?: unknown };
type Member = { user_id: string; display_name: string | null; role: string };
type Quote = { id: string; company_id: string; version: number; quote_status: string; quote_order_id: string | null; quote_previous_id?: string | null; currency: string; total_minor: string | null; valid_until: string | null; created_at: string; product_skus?: string[] };
type AccountEmail = { owner_id: string | null; sent_at: string | null; created_at: string; direction: "sent" | "received"; thread_id: string | null; message_id: string | null; contact: Relation<{ company_id: string }> };
type QuoteOutcomeEvent = { company_id: string; created_at: string; type: "catalog_quotation_decline" | "catalog_quotation_cancel"; catalog_id: string | null };
type Stock = { sku: string; available: number; synced_at: string };
type Money = { currency: string; minor: number };

const confirmedStates = new Set(["confirmed", "in_production", "shipped", "completed"]);
const activeStates = new Set(["confirmed", "in_production"]);
const pageSize = 250;
const scanLimit = 1_500;
const first = <T,>(relation?: Relation<T>) => Array.isArray(relation) ? relation[0] : relation ?? undefined;
const between = (day: string, range: HomeRange) => day >= range.from && day <= range.to;
const dayCount = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
const clip = (text: string | null | undefined, size = 160) => text?.trim().slice(0, size) ?? "";
const absent = <T,>(status: Coverage["status"]): Source<T> => ({ rows: [], coverage: { status, scanned: 0, matching: null } });
const ready = (coverage: Coverage) => coverage.status === "complete" || coverage.status === "partial";
const customerLink = (id: string) => "/companies/" + encodeURIComponent(id);
const orderLink = (id: string) => "/purchase-orders/" + encodeURIComponent(id);
const quoteLink = (id: string) => "/company-quotations/" + encodeURIComponent(id);

async function scan<T>(enabled: boolean, page: (from: number, to: number) => PromiseLike<Page>, limit = scanLimit): Promise<Source<T>> {
  if (!enabled) return absent("disabled");
  const rows: T[] = [];
  let matching: number | null = null;
  const result = (status: Coverage["status"]): Source<T> => ({ rows, coverage: { status, scanned: rows.length, matching } });
  try {
    while (rows.length < limit) {
      const { data, count, error } = await page(rows.length, Math.min(rows.length + pageSize, limit) - 1);
      if (!data || error) return result(rows.length ? "partial" : "unavailable");
      matching = count;
      rows.push(...data as T[]);
      if (count !== null && rows.length >= count) return result(rows.length === count ? "complete" : "partial");
      if (!data.length) return result("partial");
    }
    return result("partial");
  } catch {
    return result(rows.length ? "partial" : "unavailable");
  }
}

function windows(id: PromptId, today: string) {
  if (id === "weeklyPriorities") {
    const sinceMonday = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7;
    const from = shiftDay(today, -sinceMonday);
    return { period: { from, to: today }, comparison: { from: shiftDay(from, -7), to: shiftDay(today, -7) }, lookback: shiftDay(today, -29) };
  }
  const days = id === "keyAccounts" ? 90 : 30;
  const to = id === "europeGrowth" || id === "productBudget" ? shiftDay(today, -1) : today;
  const period = { from: shiftDay(to, 1 - days), to };
  if (id === "keyAccounts") return { period, comparison: null, lookback: period.from };
  if (id !== "salesForecast") {
    const comparison = homePreviousRange(period);
    return { period, comparison, lookback: comparison.from };
  }
  const monthStart = today.slice(0, 7) + "-01";
  const previousEnd = shiftDay(monthStart, -1);
  const previousStart = previousEnd.slice(0, 7) + "-01";
  return {
    period: { from: monthStart, to: today },
    comparison: { from: previousStart, to: shiftDay(previousStart, Math.min(dayCount(monthStart, today), dayCount(previousStart, previousEnd)) - 1) },
    lookback: previousStart,
  };
}

function money(rows: readonly Money[]): Money[] {
  const totals = new Map<string, number>();
  for (const { currency, minor } of rows) {
    if (/^[A-Z]{3}$/.test(currency) && Number.isSafeInteger(minor) && minor >= 0) totals.set(currency, (totals.get(currency) ?? 0) + minor);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor }));
}

const orderMoney = (rows: readonly Order[]) => money(rows.map(row => ({ currency: row.currency, minor: Number(row.total_minor) })));
const sales = (rows: readonly Order[], range: HomeRange) => rows.filter(row => confirmedStates.has(row.status) && between(row.order_date, range));
const totals = (rows: readonly Order[], source: Coverage) => ready(source)
  ? { confirmedOrders: rows.length, valueByCurrency: orderMoney(rows) }
  : null;

function group<T>(rows: readonly T[], key: (row: T) => string) {
  const result = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const values = result.get(id);
    if (values) values.push(row);
    else result.set(id, [row]);
  }
  return result;
}

function quoteState(row: Quote, today: string) {
  if (row.quote_order_id) return "converted";
  return row.quote_status === "shared" && row.valid_until && row.valid_until < today ? "expired" : row.quote_status;
}

function orderEvidence(row: Order) {
  return { companyId: row.company_id, reference: clip(row.reference), href: orderLink(row.id), date: row.order_date, status: row.status, currency: row.currency, minor: Number(row.total_minor), deliveryDate: row.delivery_date || null };
}

function quoteEvidence(row: Quote, today: string) {
  return { companyId: row.company_id, reference: quotationLabel(row),
    href: quoteLink(row.id), createdAt: row.created_at, status: quoteState(row, today), currency: row.currency, minor: row.total_minor === null ? null : Number(row.total_minor), validUntil: row.valid_until,
    ...(row.product_skus ? { skus: row.product_skus.slice(0, 8) } : {}) };
}

function productDemand(rows: readonly Order[], byVariant = false) {
  const products = new Map<string, { sku: string; productSku: string; currency: string; orders: Set<string>; customers: Set<string>; units: number; minor: number; examples: Set<string> }>();
  for (const row of rows) {
    for (const value of Array.isArray(row.items) ? row.items.slice(0, 100) : []) {
      if (!value || typeof value !== "object") continue;
      const { productSku, variantSku, variantId, sku, quantity, unitPriceMinor } = value as Record<string, unknown>;
      const product = typeof productSku === "string" && productSku.trim() ? productSku.trim() : typeof sku === "string" ? sku.trim() : "";
      if (!product.trim() || /^freight$/i.test(product.trim()) || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0
        || typeof unitPriceMinor !== "number" || !Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 0) continue;
      const variant = typeof variantSku === "string" && variantSku.trim() ? variantSku.trim()
        : typeof variantId === "string" && variantId && typeof sku === "string" ? sku.trim() : "";
      const itemSku = byVariant && variant ? variant : product;
      const key = JSON.stringify([row.currency, product, itemSku]);
      const entry = products.get(key) ?? { sku: itemSku, productSku: product, currency: row.currency, orders: new Set<string>(), customers: new Set<string>(), units: 0, minor: 0, examples: new Set<string>() };
      entry.orders.add(row.id);
      entry.customers.add(row.company_id);
      entry.units += quantity;
      entry.minor += quantity * unitPriceMinor;
      if (entry.examples.size < 3) entry.examples.add(orderLink(row.id));
      products.set(key, entry);
    }
  }
  return [...products.values()].map(({ orders, customers, examples, ...row }) => ({ ...row, orders: orders.size, customers: customers.size, examples: [...examples] }));
}

/** Load evidence for an authenticated owner. The caller already checked the requested AI feature. */
export async function readOwnerHomeEvidence(viewer: WorkspaceViewer, dataPolicy: Policy, id: PromptId, now = new Date(), signal?: AbortSignal) {
  if (viewer.role !== "admin" || viewer.id !== viewer.ownerId) throw new AiCustomerAccessError("Only the current workspace owner can run this workspace review.");
  return withWorkspaceViewer(viewer, async () => {
    const [{ policy }, settings] = await Promise.all([getAiSettings(), getWorkspaceSettings()]);
    const allowed = (key: keyof Policy) => policy.enabled && policy.data[key] && dataPolicy[key];
    const day = (date: string | Date) => analyticsDay(date, settings.timezone);
    const today = day(now);
    const { period, comparison, lookback } = windows(id, today);
    const deadline = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
    const db = createSupabaseAdmin();
    const teamReport = id === "teamPerformance" || id === "winningPlaybook";
    const geography = id === "europeGrowth";
    const demand = id === "productBudget";
    const intervention = id === "keyAccounts" || id === "orderLoss" || id === "weeklyPriorities";
    const customers = allowed("customers");
    const billing = customers && allowed("billing");
    const products = allowed("products");
    const owners = customers && allowed("team") && (teamReport || intervention);
    const followups = customers && allowed("tasks") && (intervention || id === "teamPerformance");
    const readCompanies = teamReport || geography || intervention;
    const fromTimestamp = shiftDay(lookback, -1) + "T00:00:00Z";
    const pipelineFields = [owners && "owner_id", (intervention || id === "teamPerformance") && "stage", followups && "next_followup_at", id === "keyAccounts" && billing && "estimated_value,currency"].filter(Boolean);
    const companyFields = ["id", "created_at", intervention && "name", geography && "country,source", pipelineFields.length && "pipeline(" + pipelineFields.join(",") + ")"].filter(Boolean).join(",");
    const orderFields = ["id", "company_id", "order_date:document->>orderDate", "status:document->>status", "currency:document->>currency", "total_minor",
      (intervention || id === "winningPlaybook") && "reference,delivery_date:document->>deliveryDate",
      products && (demand || id === "orderLoss") && "items:document->items", "company:companies!inner(source)"].filter(Boolean).join(",");
    const quoteFields = ["id,company_id,version,quote_status,quote_order_id,currency,created_at,total_minor:quote_document->>totalMinor,valid_until:quote_document->>validUntil",
      id === "orderLoss" && "quote_previous_id", products && (demand || id === "orderLoss") && "product_skus", "company:companies!inner(source)"].filter(Boolean).join(",");
    const [companies, orders, members, scannedQuotes] = await Promise.all([
      scan<Company>(customers && readCompanies && (!teamReport || owners), (from, to) => {
        let query = db.from("companies").select(companyFields, { count: "exact" }).or("source.is.null,source.neq.sample_seed");
        if (geography) {
          // Older European customers with recent orders are fetched below by exact order customer ID.
          query = query.gte("created_at", fromTimestamp).lte("created_at", now.toISOString());
        }
        return query.order("id").range(from, to).abortSignal(deadline);
      }),
      scan<Order>(billing && (!demand || products), (from, to) => {
        let query = db.from("purchase_orders").select(orderFields, { count: "exact" })
          .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
          .gte("document->>orderDate", lookback).lte("document->>orderDate", today);
        if (!intervention) query = query.in("document->>status", id === "winningPlaybook" ? [...confirmedStates, "cancelled"] : [...confirmedStates]);
        return query.order("id").range(from, to).abortSignal(deadline);
      }),
      scan<Member>(owners, (from, to) => db.from("workspace_members").select("user_id,display_name,role", { count: "exact" })
        .not("activated_at", "is", null).neq("role", "viewer").order("user_id").range(from, to).abortSignal(deadline), 500),
      scan<Quote>(billing && products && (intervention || demand), (from, to) => db.from("catalogs").select(quoteFields, { count: "exact" })
        .eq("user_id", viewer.id).neq("quote_status", "superseded")
        .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
        .gte("created_at", fromTimestamp).lte("created_at", now.toISOString()).order("id").range(from, to).abortSignal(deadline)),
    ]);
    signal?.throwIfAborted();
    const quotes = { ...scannedQuotes, rows: scannedQuotes.rows.filter(quote => day(quote.created_at) >= lookback) };
    const sources: Record<string, Coverage> = {
      ...(readCompanies ? { companies: companies.coverage } : {}),
      orders: orders.coverage,
      ...(teamReport || intervention ? { members: members.coverage } : {}),
      ...(intervention || demand ? { ownQuotations: quotes.coverage } : {}),
      ...(intervention || id === "teamPerformance" ? { savedFollowups: followups ? companies.coverage : absent("disabled").coverage } : {}),
    };
    const currentOrders = sales(orders.rows, period);
    const previousOrders = comparison ? sales(orders.rows, comparison) : [];
    const current = totals(currentOrders, orders.coverage);
    const previous = comparison ? totals(previousOrders, orders.coverage) : null;
    const companyById = new Map(companies.rows.map(company => [company.id, company]));
    const nameById = new Map(members.rows.map(member => [member.user_id, clip(member.display_name) || "Workspace member"]));
    const ownerId = (companyId: string) => first(companyById.get(companyId)?.pipeline)?.owner_id;
    const scope = {
      asOf: now.toISOString(), timezone: settings.timezone, period, comparison, sources,
      definition: "Confirmed sales are saved purchase orders dated in the period and currently confirmed, in production, shipped or completed. Amounts are in minor units and currencies remain separate. Sample records are excluded.",
    };

    if (id === "salesForecast") {
      const firstNextMonth = shiftDay(period.from, 32).slice(0, 7) + "-01";
      const elapsedDays = dayCount(period.from, today);
      const monthEnd = shiftDay(firstNextMonth, -1);
      const remainingDays = dayCount(today, monthEnd) - 1;
      const completedDays = elapsedDays - 1;
      const sameDays = Math.min(completedDays, comparison ? dayCount(comparison.from, comparison.to) : completedDays);
      const comparableTo = sameDays > 0 ? shiftDay(period.from, sameDays - 1) : null;
      const previousComparableTo = sameDays > 0 && comparison ? shiftDay(comparison.from, sameDays - 1) : null;
      const comparableCurrent = orderMoney(currentOrders.filter(row => comparableTo && row.order_date <= comparableTo));
      const comparablePreviousOrders = previousOrders.filter(row => previousComparableTo && row.order_date <= previousComparableTo);
      const comparablePrevious = orderMoney(comparablePreviousOrders);
      const completedCurrent = orderMoney(currentOrders.filter(row => row.order_date < today));
      const currencies = [...new Set([...(current?.valueByCurrency ?? []), ...(previous?.valueByCurrency ?? [])].map(row => row.currency))].sort();
      const complete = orders.coverage.status === "complete";
      const byCurrency = currencies.map(currency => {
        const amount = (rows: Money[]) => rows.find(row => row.currency === currency)?.minor ?? (complete ? 0 : null);
        const currentMinor = amount(current?.valueByCurrency ?? []);
        const comparableMinor = comparableTo ? amount(comparableCurrent) : null;
        const priorComparableMinor = previousComparableTo ? amount(comparablePrevious) : null;
        const completedMinor = amount(completedCurrent);
        const perCompletedDayMinor = complete && completedDays > 0 && completedMinor !== null ? Math.round(completedMinor / completedDays) : null;
        const monthEndScenarioMinor = complete && completedDays >= 7 && remainingDays > 0 && completedMinor !== null && currentMinor !== null
          ? currentMinor + Math.round(completedMinor * remainingDays / completedDays) : null;
        return { currency, currentMinor, comparableMinor, priorComparableMinor,
          changeMinor: complete && comparableMinor !== null && priorComparableMinor !== null ? comparableMinor - priorComparableMinor : null,
          perCompletedDayMinor, monthEndScenarioMinor };
      });
      const projections = byCurrency.flatMap(row => row.monthEndScenarioMinor === null ? [] : [{ currency: row.currency, minor: row.monthEndScenarioMinor }]);
      return { ...scope, comparison: comparison && previousComparableTo ? { from: comparison.from, to: previousComparableTo } : null,
        report: { kind: "salesForecast" as const, monthToDate: current, previousMonthComparableDays: previousComparableTo ? totals(comparablePreviousOrders, orders.coverage) : null,
        elapsedDays, completedDays, remainingDays, monthEnd, comparableTo, previousComparableTo, target: null,
        targetStatus: "not_configured", forecastByCurrency: byCurrency, simpleMonthEndPace: projections.length ? projections : null,
        limits: "A month-specific target amount and currency are needed to assess attainment. Confirmed sales through today can include an incomplete day. Comparisons use equal completed calendar days. After seven completed days, a pace scenario adds the finished-day average for each remaining day to confirmed sales through today." } };
    }

    if (teamReport) {
      const portfolio = group(companies.rows, row => first(row.pipeline)?.owner_id ?? "");
      const currentByOwner = group(currentOrders, row => ownerId(row.company_id) ?? "");
      const priorByOwner = group(previousOrders, row => ownerId(row.company_id) ?? "");
      const comparable = orders.coverage.status === "complete" && companies.coverage.status === "complete" && members.coverage.status === "complete";
      const team = ready(companies.coverage) ? members.rows.map(member => {
        const assigned = portfolio.get(member.user_id) ?? [];
        const currentRecords = currentByOwner.get(member.user_id) ?? [];
        const priorRecords = priorByOwner.get(member.user_id) ?? [];
        const currentSales = totals(currentRecords, orders.coverage);
        const previousSales = totals(priorRecords, orders.coverage);
        const currentByCurrency = new Map(currentSales?.valueByCurrency.map(row => [row.currency, row.minor]));
        const priorByCurrency = new Map(previousSales?.valueByCurrency.map(row => [row.currency, row.minor]));
        const newAccounts = assigned.filter(row => between(day(row.created_at), period)).length;
        const priorNewAccounts = comparison ? assigned.filter(row => between(day(row.created_at), comparison)).length : null;
        const overdue = assigned.flatMap(row => {
          const account = first(row.pipeline);
          const dueAt = account?.next_followup_at;
          return dueAt && Date.parse(dueAt) < now.getTime() && !["won", "lost"].includes(account.stage ?? "") ? [{ dueAt, href: customerLink(row.id) }] : [];
        }).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
        const orderDelta = comparable ? currentRecords.length - priorRecords.length : null;
        const salesChangeByCurrency = comparable ? [...new Set([...currentByCurrency.keys(), ...priorByCurrency.keys()])].sort().map(currency => {
          const currentMinor = currentByCurrency.get(currency) ?? 0;
          const previousMinor = priorByCurrency.get(currency) ?? 0;
          return { currency, currentMinor, previousMinor, changeMinor: currentMinor - previousMinor };
        }) : null;
        return {
          name: nameById.get(member.user_id), memberId: member.user_id, role: member.role,
          assignedAccounts: assigned.length, newAssignedAccounts: newAccounts, priorNewAssignedAccounts: priorNewAccounts,
          current: currentSales, previous: previousSales, orderDelta,
          salesChangeByCurrency,
          overdueFollowups: followups ? { count: overdue.length, oldest: overdue.slice(0, 2) } : null,
          coachingSignal: orderDelta !== null && orderDelta < 0
            ? overdue.length ? "decline_with_overdue_followups"
              : priorNewAccounts !== null && newAccounts < priorNewAccounts ? "decline_with_fewer_new_accounts" : "order_decline_needs_review"
            : orderDelta === 0 && salesChangeByCurrency?.some(row => row.changeMinor < 0) ? "review_order_value_mix" : null,
        };
      }) : [];
      const teamRows = team.filter(row => row.assignedAccounts > 0 || row.role === "bd_manager");
      teamRows.sort((a, b) => id === "winningPlaybook"
        ? (b.current?.confirmedOrders ?? 0) - (a.current?.confirmedOrders ?? 0)
        : (a.orderDelta ?? 0) - (b.orderDelta ?? 0) || Number(Boolean(b.coachingSignal)) - Number(Boolean(a.coachingSignal)));
      const common = { current, previous, team: teamRows.slice(0, 24), comparableMembers: comparable ? teamRows.length : null,
        unassignedOrUnmappedCurrentOrders: owners ? currentOrders.filter(row => !nameById.has(ownerId(row.company_id) ?? "")).length : null,
        attributionComplete: comparable,
        assignmentBasis: "Both periods are attributed to today's account owner. New accounts means the current portfolio's accounts created in that period. Historical assignment and individual quotas are unavailable. Follow-up backlog and account volume are coaching leads, not established causes." };
      if (id === "teamPerformance") return { ...scope, report: { kind: "teamPerformance" as const, ...common } };

      const selection = new Map<string, Order>();
      const cancelled = group(orders.rows.filter(row => row.status === "cancelled" && between(row.order_date, period)), row => ownerId(row.company_id) ?? "");
      for (const member of teamRows.filter(row => (row.current?.confirmedOrders ?? 0) > 0).slice(0, 4)) {
        for (const cohort of [currentByOwner, cancelled]) {
          const candidates = [...(cohort.get(member.memberId) ?? [])].sort((a, b) => b.order_date.localeCompare(a.order_date));
          let selected = 0;
          for (const order of candidates) {
            if (selection.has(order.company_id)) continue;
            selection.set(order.company_id, order);
            if (++selected === 2) break;
          }
        }
      }
      const conversations = selection.size ? await scan<AccountEmail>(customers && allowed("emails"), (from, to) => db.from("emails")
        .select("owner_id,sent_at,created_at,direction,thread_id,message_id,contact:contacts!inner(company_id)", { count: "exact" })
        .in("contact.company_id", [...selection.keys()]).or("direction.eq.received,and(direction.eq.sent,status.eq.sent)")
        .gte("created_at", fromTimestamp).lte("created_at", now.toISOString()).order("id").range(from, to).abortSignal(deadline), 500)
        : absent<AccountEmail>(allowed("emails") ? "unavailable" : "disabled");
      signal?.throwIfAborted();
      sources.savedConversationMetadata = conversations.coverage;
      const byCompany = group(conversations.rows, row => first(row.contact)?.company_id ?? "");
      const examples = [...selection.values()].map(order => {
        const owner = ownerId(order.company_id);
        const seen = new Set<string>();
        const messages = (byCompany.get(order.company_id) ?? []).flatMap(email => {
          const at = email.sent_at || email.created_at;
          if (!Number.isFinite(Date.parse(at)) || !between(day(at), { from: shiftDay(order.order_date, -14), to: shiftDay(order.order_date, -1) }) || (email.message_id && seen.has(email.message_id))) return [];
          if (email.message_id) seen.add(email.message_id);
          return [{ ...email, at }];
        }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        const touches = messages.filter(email => email.direction === "sent" && email.owner_id === owner);
        const waiting = new Map<string, string>();
        const observedReplyHours: number[] = [];
        for (const message of messages) {
          if (!message.thread_id) continue;
          if (message.direction === "received") {
            if (!waiting.has(message.thread_id)) waiting.set(message.thread_id, message.at);
          } else {
            const inbound = waiting.get(message.thread_id);
            if (inbound && message.owner_id === owner) observedReplyHours.push(Math.round((Date.parse(message.at) - Date.parse(inbound)) / 3_600_000 * 10) / 10);
            waiting.delete(message.thread_id);
          }
        }
        return { ...orderEvidence(order), outcome: order.status === "cancelled" ? "cancelled" : "confirmed",
          currentOwner: owner ? nameById.get(owner) : null,
          documentedActivity: messages.length > 0,
          precedingSentDatesByOwner: touches.map(email => day(email.at)).slice(-5), precedingSentCountByOwner: messages.length ? touches.length : null,
          observedReplyHours: observedReplyHours.slice(0, 5), matchedReplyCount: observedReplyHours.length,
          emailHref: customerLink(order.company_id) + "?tab=email" };
      });
      const cohorts = ["confirmed", "cancelled"].map(outcome => {
        const sample = examples.filter(row => row.outcome === outcome);
        const documented = sample.filter(row => row.documentedActivity);
        return { outcome, sampledAccounts: sample.length, accountsWithDocumentedActivity: ready(conversations.coverage) ? documented.length : null,
          accountsWithOwnerOutreach: documented.length ? documented.filter(row => (row.precedingSentCountByOwner ?? 0) > 0).length : null,
          observedMatchedReplies: documented.length ? documented.reduce((count, row) => count + row.matchedReplyCount, 0) : null };
      });
      return { ...scope, report: { kind: "winningPlaybook" as const, ...common, cohorts, examples, limits: "This is a small sample of distinct accounts under the same set of current owners. The 14 days before the saved order date use only linked CRM email metadata. Same-day, external mailbox-only and unlinked exchanges are omitted. A missing CRM email is not proof of no outreach. Pair timings use the first received message and next saved staff reply in a linked thread. No message contents were read. Observed behaviors support a limited coaching test rather than a causal conclusion." } };
    }

    if (geography) {
      // Joins for exact recent order customers preserve coverage even when those customers were created years ago.
      const missing = [...new Set(orders.rows.map(row => row.company_id).filter(companyId => !companyById.has(companyId)))];
      let covered = 0, lookupFailed = false;
      for (let index = 0; index < missing.length; index += 100) {
        const { data, error } = await db.from("companies").select("id,country,source,created_at")
          .in("id", missing.slice(index, index + 100)).or("source.is.null,source.neq.sample_seed").abortSignal(deadline);
        if (error || !data) { lookupFailed = true; break; }
        covered += data.length;
        for (const row of data as Company[]) companyById.set(row.id, row);
      }
      signal?.throwIfAborted();
      const geographyStatus = !ready(orders.coverage) ? orders.coverage.status
        : lookupFailed && !covered ? "unavailable"
          : covered < missing.length || orders.coverage.status === "partial" ? "partial" : "complete";
      sources.orderCustomerGeography = { status: geographyStatus, scanned: covered, matching: ready(orders.coverage) ? missing.length : null };
      const countries = makeLeadCountryOptions([...companyById.values()].flatMap(row => row.country?.trim() ? [row.country.trim()] : []), "en");
      const byCountry = new Map(countries.map(country => [country.value, country]));
      const country = (company?: Company) => byCountry.get(company?.country?.trim() ?? "");
      const newCustomers = companies.rows.filter(row => between(day(row.created_at), period));
      const previousCustomers = comparison ? companies.rows.filter(row => between(day(row.created_at), comparison)) : [];
      function breakdown(ordersInPeriod: Order[], customersInPeriod: Company[]) {
        const europeanOrders = ordersInPeriod.filter(row => country(companyById.get(row.company_id))?.region === "europe");
        const europeanCustomers = customersInPeriod.filter(row => country(row)?.region === "europe");
        const byMarket = group(europeanOrders, row => country(companyById.get(row.company_id))!.label);
        const byNewCountry = group(europeanCustomers, row => country(row)!.label);
        const unassignedOrders = ordersInPeriod.filter(row => !country(companyById.get(row.company_id))?.region);
        return {
          confirmedSales: totals(europeanOrders, orders.coverage),
          newCustomers: ready(companies.coverage) ? europeanCustomers.length : null,
          unattributedOrders: ready(orders.coverage) ? unassignedOrders.length : null,
          unattributedValue: ready(orders.coverage) ? orderMoney(unassignedOrders) : null,
          unknownCountryNewCustomers: ready(companies.coverage) ? customersInPeriod.filter(row => !country(row)?.region).length : null,
          byMarket, byNewCountry,
        };
      }
      const { byMarket: currentMarkets, byNewCountry: currentLeads, ...currentSummary } = breakdown(currentOrders, newCustomers);
      const { byMarket: priorMarkets, byNewCountry: previousLeads, ...previousSummary } = breakdown(previousOrders, previousCustomers);
      const marketNames = [...new Set([...currentMarkets.keys(), ...priorMarkets.keys()])];
      const currencies = [...new Set([...orderMoney(currentOrders), ...orderMoney(previousOrders)].map(row => row.currency))].sort();
      const comparable = orders.coverage.status === "complete" && geographyStatus === "complete";
      const marketChanges = currencies.flatMap(currency => {
        const markets = marketNames.flatMap(name => {
          const currentRows = (currentMarkets.get(name) ?? []).filter(row => row.currency === currency);
          const previousRows = (priorMarkets.get(name) ?? []).filter(row => row.currency === currency);
          if (!currentRows.length && !previousRows.length) return [];
          const currentMinor = orderMoney(currentRows)[0]?.minor ?? (comparable ? 0 : null);
          const previousMinor = orderMoney(previousRows)[0]?.minor ?? (comparable ? 0 : null);
          const changeMinor = comparable && currentMinor !== null && previousMinor !== null ? currentMinor - previousMinor : null;
          const orderExamples = [...currentRows, ...previousRows].sort((a, b) => Number(b.total_minor) - Number(a.total_minor)).slice(0, 2)
            .map(row => ({ href: orderLink(row.id), date: row.order_date, minor: Number(row.total_minor), currency }));
          return [{ country: name, currentMinor, previousMinor, changeMinor, currentOrders: currentRows.length, previousOrders: previousRows.length, orderExamples }];
        }).sort((a, b) => Math.abs(b.changeMinor ?? b.currentMinor ?? b.previousMinor ?? 0) - Math.abs(a.changeMinor ?? a.currentMinor ?? a.previousMinor ?? 0) || a.country.localeCompare(b.country));
        if (!markets.length) return [];
        const currentMinor = currentSummary.confirmedSales?.valueByCurrency.find(row => row.currency === currency)?.minor ?? (comparable ? 0 : null);
        const previousMinor = previousSummary.confirmedSales?.valueByCurrency.find(row => row.currency === currency)?.minor ?? (comparable ? 0 : null);
        const changeMinor = comparable && currentMinor !== null && previousMinor !== null ? currentMinor - previousMinor : null;
        return [{ currency, currentMinor, previousMinor, changeMinor,
          changePercent: changeMinor !== null && previousMinor !== null && previousMinor > 0 ? Math.round(changeMinor * 1_000 / previousMinor) / 10 : null,
          markets: markets.slice(0, 4), otherMarketCount: Math.max(0, markets.length - 4),
          otherMarketsChangeMinor: comparable ? markets.slice(4).reduce((sum, row) => sum + (row.changeMinor ?? 0), 0) : null }];
      });
      const leadChanges = [...new Set([...currentLeads.keys(), ...previousLeads.keys()])].map(name => {
        const currentRows = currentLeads.get(name) ?? [], previousRows = previousLeads.get(name) ?? [];
        const channelCounts = (rows: Company[]) => Object.fromEntries([...group(rows, row => analyticsChannelForSource(row.source))].map(([key, members]) => [key, members.length]));
        return { country: name, current: currentRows.length, previous: previousRows.length,
          change: companies.coverage.status === "complete" ? currentRows.length - previousRows.length : null,
          currentChannels: channelCounts(currentRows), previousChannels: channelCounts(previousRows) };
      }).sort((a, b) => Math.abs(b.change ?? b.current) - Math.abs(a.change ?? a.current) || a.country.localeCompare(b.country)).slice(0, 5);
      return { ...scope, report: { kind: "europeGrowth" as const, current: currentSummary, previous: previousSummary, marketChanges, leadChanges,
        limits: "Country contributions reconcile to sales in each currency for customers classified as European. Unmapped order value is separate. New CRM customer counts and saved acquisition labels describe lead creation, not sales attribution or causation." } };
    }

    if (demand) {
      type CatalogProduct = { sku: string; name: string; active: boolean; lead_time: string | null };
      type ManualStock = { sku: string; quantity: number | null; updated_at: string };
      const demandKey = (row: { currency: string; productSku: string; sku: string }) => JSON.stringify([row.currency, row.productSku, row.sku]);
      const prior = new Map(productDemand(previousOrders, true).map(row => [demandKey(row), row]));
      const demandByCurrency = group(productDemand(currentOrders, true), row => row.currency);
      const candidates = [...demandByCurrency.values()].flatMap(rows => rows.sort((a, b) => b.customers - a.customers || b.units - a.units || b.minor - a.minor).slice(0, 5));
      const skus = [...new Set(candidates.map(row => row.sku))];
      const productSkus = [...new Set(candidates.map(row => row.productSku))];
      async function readErpStock() {
        let stock = absent<Stock>(products ? "unavailable" : "disabled");
        let skuMap: Record<string, string> = {};
        if (!skus.length) return { stock, skuMap };
        try {
          const erp = await configuredErp();
          if (erp) {
            skuMap = erp.skuMap;
            const mapped = [...new Set(skus.map(sku => skuMap[sku] ?? sku))];
            stock = await scan(true, (from, to) => db.from("erp_inventory").select("sku,available,synced_at", { count: "exact" })
              .eq("scope", erp.scope).in("sku", mapped).order("sku").range(from, to).abortSignal(deadline), mapped.length);
          }
        } catch { /* Supply remains explicitly unavailable. */ }
        return { stock, skuMap };
      }
      const [catalog, manual, { stock: inventory, skuMap }] = await Promise.all([
        scan<CatalogProduct>(products && productSkus.length > 0, (from, to) => db.from("products")
          .select("sku,name,active,lead_time", { count: "exact" }).in("sku", productSkus).order("sku").range(from, to).abortSignal(deadline), productSkus.length),
        scan<ManualStock>(products && skus.length > 0, (from, to) => db.from("product_manual_stock")
          .select("sku,quantity,updated_at", { count: "exact" }).eq("workspace_id", viewer.workspaceId).in("sku", skus)
          .order("sku").order("location").range(from, to).abortSignal(deadline)),
        readErpStock(),
      ]);
      signal?.throwIfAborted();
      sources.inventory = inventory.coverage;
      sources.manualStock = manual.coverage;
      sources.productCatalog = catalog.coverage;
      const inventoryBySku = new Map(inventory.rows.map(row => [row.sku, row]));
      const manualBySku = group(manual.rows, row => row.sku);
      const catalogBySku = new Map(catalog.rows.map(row => [row.sku, row]));
      return { ...scope, report: { kind: "productBudget" as const, candidates: candidates.map(row => {
        const past = prior.get(demandKey(row));
        const product = catalogBySku.get(row.productSku);
        const stock = inventoryBySku.get(skuMap[row.sku] ?? row.sku);
        const locations = manualBySku.get(row.sku) ?? [];
        const manualQuantity = locations.reduce((sum, location) => sum + (location.quantity ?? 0), 0);
        const quantityKnown = manual.coverage.status === "complete" && locations.length > 0
          && locations.every(location => Number.isSafeInteger(location.quantity) && location.quantity! >= 0) && Number.isSafeInteger(manualQuantity);
        const stockDate = stock ? Date.parse(stock.synced_at) : NaN;
        const supply = stock && Number.isSafeInteger(stock.available) && stock.available >= 0
          ? { source: "erp" as const, available: stock.available, recordedAt: stock.synced_at, fresh: Number.isFinite(stockDate) && now.getTime() - stockDate <= 30 * 60_000 }
          : quantityKnown ? { source: "manual" as const, available: manualQuantity, recordedAt: locations.map(location => location.updated_at).sort()[0], fresh: null } : null;
        const comparable = orders.coverage.status === "complete";
        const unitChange = comparable ? row.units - (past?.units ?? 0) : null;
        const hasBroadDemand = comparable && row.minor > 0 && row.customers >= 2 && unitChange !== null && unitChange > 0;
        const review = product?.active === false || supply?.available === 0 ? "hold"
          : !product || !supply?.fresh ? "verify_supply"
          : hasBroadDemand ? "test_limited_budget" : "monitor_demand";
        const quoteMatches = quotes.rows.filter(quote => quote.currency === row.currency && quote.product_skus?.includes(row.productSku)
          && between(day(quote.created_at), period) && ["shared", "accepted"].includes(quoteState(quote, today)));
        return {
          ...row, name: product ? clip(product.name) : null, href: product ? `/products/${encodeURIComponent(product.sku)}` : null,
          leadTime: clip(product?.lead_time) || null, active: product?.active ?? null,
          previous: past ? { orders: past.orders, customers: past.customers, units: past.units, minor: past.minor }
            : comparable ? { orders: 0, customers: 0, units: 0, minor: 0 } : null,
          unitChange, review, ownQuotations: ready(quotes.coverage) ? quoteMatches.length : null,
          supply,
        };
      }), targetBudget: null, limits: "Order-line demand is grouped by ordered variant when available and ranked within a currency. Quotation counts indicate interest in the parent product. ERP and manual stock are separate sources for the exact ordered SKU. Historical line costs, advertising spend and product-level attribution are needed for margin, return or a budget amount." } };
    }

    const overdueAccounts = companies.rows.filter(company => {
      const account = first(company.pipeline);
      return Boolean(account?.next_followup_at && Date.parse(account.next_followup_at) <= now.getTime() && !["won", "lost"].includes(account.stage ?? ""));
    }).sort((a, b) => (first(a.pipeline)?.next_followup_at ?? "").localeCompare(first(b.pipeline)?.next_followup_at ?? ""));
    const overdueIds = new Set(overdueAccounts.map(company => company.id));
    const lateOrders = orders.rows.filter(order => activeStates.has(order.status) && Boolean(order.delivery_date && order.delivery_date < today));
    const activeRiskQuotes = quotes.rows.filter(quote => {
      const state = quoteState(quote, today);
      return state === "expired" || (state === "shared" && (overdueIds.has(quote.company_id) || Boolean(quote.valid_until && quote.valid_until <= shiftDay(today, 7))));
    });
    const canceledOrders = orders.rows.filter(order => order.status === "cancelled" && between(order.order_date, period));
    const named = (companyId: string) => {
      const company = companyById.get(companyId);
      const account = first(company?.pipeline);
      return { companyId, name: clip(company?.name) || null, href: customerLink(companyId),
        currentOwner: account?.owner_id ? nameById.get(account.owner_id) ?? null : null,
        stage: account?.stage ?? null, followupAt: account?.next_followup_at ?? null };
    };
    const alerts = {
      overdueFollowups: ready(sources.savedFollowups) ? { count: overdueAccounts.length, examples: overdueAccounts.slice(0, 6).map(company => named(company.id)) } : null,
      lateActiveOrders: ready(orders.coverage) ? { count: lateOrders.length, examples: lateOrders.slice(0, 6).map(order => ({ account: named(order.company_id), order: orderEvidence(order) })) } : null,
      quotationRisks: ready(quotes.coverage) ? { count: activeRiskQuotes.length, examples: activeRiskQuotes.slice(0, 6).map(quote => ({ account: named(quote.company_id), quotation: quoteEvidence(quote, today) })) } : null,
    };
    const limits = "Status is current; dates refer to saved order dates or quotation creation dates, not when an order was canceled or a quotation declined. Quotations are the owner's private records only. Follow-up dates do not prove customer inactivity. Orders and quotation values are not added together.";
    if (id === "weeklyPriorities") {
      const candidates = [
        ...[...lateOrders].sort((a, b) => (a.delivery_date ?? "").localeCompare(b.delivery_date ?? "")).map(order => ({
          kind: "overdue_delivery" as const, account: named(order.company_id), evidence: orderEvidence(order),
          recordDate: order.delivery_date ?? null, suggestedDueOn: today, accountableRole: "order operations", measure: "Recorded delivery status and next update date",
        })),
        ...activeRiskQuotes.filter(quote => quoteState(quote, today) === "shared" && quote.valid_until && quote.valid_until <= shiftDay(period.from, 6))
          .sort((a, b) => a.valid_until!.localeCompare(b.valid_until!)).map(quote => ({
            kind: "expiring_quote" as const, account: named(quote.company_id), evidence: quoteEvidence(quote, today),
            recordDate: quote.valid_until, suggestedDueOn: quote.valid_until, accountableRole: "quotation owner", measure: "Recorded buyer decision, agreed next step, or updated quotation",
          })),
        ...overdueAccounts.map(company => {
          const account = named(company.id);
          return { kind: "overdue_followup" as const, account, evidence: { href: account.href, followupAt: account.followupAt },
            recordDate: account.followupAt, suggestedDueOn: today, accountableRole: "account owner", measure: "Follow-up outcome and next dated step recorded" };
        }),
      ];
      const priorities = [...group(candidates, candidate => candidate.account.companyId).values()].slice(0, 3).map(([primary, ...related]) => ({
        ...primary, relatedSignals: [...new Set(related.map(item => item.kind))].slice(0, 2),
      }));
      return { ...scope, report: { kind: "weeklyPriorities" as const, current, previous, priorities, ...alerts,
        newAccounts: ready(companies.coverage) ? { current: companies.rows.filter(row => between(day(row.created_at), period)).length,
          previous: comparison ? companies.rows.filter(row => between(day(row.created_at), comparison)).length : null } : null,
        canceledOrders: ready(orders.coverage) ? { count: canceledOrders.length, valueByCurrency: orderMoney(canceledOrders) } : null,
        orderLookbackFrom: lookback, limits: limits + " Priorities put a documented fulfillment delay first, then quotes approaching expiry, then overdue follow-ups. One priority is shown per account." } };
    }

    if (id === "orderLoss") {
      const [quoteHistory, sharedExpiries] = await Promise.all([
        scan<QuoteOutcomeEvent>(billing && products, (from, to) => db.from("events")
          .select("company_id,created_at,type,catalog_id:data->>catalogId,company:companies!inner(source)", { count: "exact" })
          .eq("actor_id", viewer.id).in("type", ["catalog_quotation_decline", "catalog_quotation_cancel"])
          .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
          .gte("created_at", fromTimestamp).lte("created_at", now.toISOString()).order("created_at", { ascending: false }).order("id").range(from, to).abortSignal(deadline), 500),
        scan<Quote>(billing && products, (from, to) => db.from("catalogs").select(quoteFields, { count: "exact" })
          .eq("user_id", viewer.id).eq("quote_status", "shared").is("quote_order_id", null)
          .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
          .gte("quote_document->>validUntil", shiftDay(period.from, -1)).lt("quote_document->>validUntil", today)
          .order("id").range(from, to).abortSignal(deadline), 500),
      ]);
      const quoteById = new Map(quotes.rows.map(quote => [quote.id, quote]));
      const missingIds = [...new Set(quoteHistory.rows.flatMap(event => event.catalog_id && !quoteById.has(event.catalog_id) ? [event.catalog_id] : []))];
      let unresolved = 0;
      for (let index = 0; index < missingIds.length; index += 100) {
        const ids = missingIds.slice(index, index + 100);
        const { data, error } = await db.from("catalogs").select(quoteFields).eq("user_id", viewer.id).in("id", ids).abortSignal(deadline);
        if (error || !data) { unresolved += ids.length; continue; }
        for (const row of data as unknown as Quote[]) quoteById.set(row.id, row);
        unresolved += ids.filter(quoteId => !quoteById.has(quoteId)).length;
      }
      signal?.throwIfAborted();
      sources.quotationOutcomeEvents = unresolved === 0 ? quoteHistory.coverage : { ...quoteHistory.coverage, status: "partial" };
      sources.sharedQuoteExpiries = sharedExpiries.coverage;
      const revised = new Set(quotes.rows.flatMap(quote => quote.quote_previous_id ? [quote.quote_previous_id] : []));
      const verifiedOutcomes = new Map<string, { quote: Quote; outcome: string; recordedAt: string }>();
      for (const event of quoteHistory.rows) {
        const quote = event.catalog_id && quoteById.get(event.catalog_id);
        const outcome = event.type === "catalog_quotation_decline" ? "declined" : "cancelled";
        if (!quote || quote.company_id !== event.company_id || quoteState(quote, today) !== outcome || revised.has(quote.id)) continue;
        const existing = verifiedOutcomes.get(quote.id);
        if (!existing || event.created_at > existing.recordedAt) verifiedOutcomes.set(quote.id, { quote, outcome, recordedAt: event.created_at });
      }
      const stoppedQuotes = [...verifiedOutcomes.values()].filter(row => between(day(row.recordedAt), period));
      const priorStops = comparison ? [...verifiedOutcomes.values()].filter(row => between(day(row.recordedAt), comparison)) : [];
      const expiredQuotes = sharedExpiries.rows.filter(row => quoteState(row, today) === "expired" && row.valid_until && between(shiftDay(row.valid_until, 1), period) && !revised.has(row.id));
      const lost = companies.rows.filter(row => first(row.pipeline)?.stage === "lost");
      const previousCanceledOrders = comparison ? orders.rows.filter(order => order.status === "cancelled" && between(order.order_date, comparison)) : [];
      return { ...scope, report: { kind: "orderLoss" as const, current, previous, ...alerts,
        currentlyLostAccounts: ready(companies.coverage) ? { count: lost.length, examples: lost.slice(0, 6).map(row => named(row.id)) } : null,
        canceledOrders: ready(orders.coverage) ? { count: canceledOrders.length, valueByCurrency: orderMoney(canceledOrders),
          comparableOrderCount: currentOrders.length + canceledOrders.length,
          previous: comparison ? { count: previousCanceledOrders.length, comparableOrderCount: previousOrders.length + previousCanceledOrders.length, valueByCurrency: orderMoney(previousCanceledOrders) } : null,
          productsByCurrency: products ? [...group(productDemand(canceledOrders), row => row.currency).values()].flatMap(rows => rows.sort((a, b) => b.orders - a.orders).slice(0, 4)) : null,
          examples: [...canceledOrders].sort((a, b) => b.order_date.localeCompare(a.order_date)).slice(0, 8).map(order => ({ account: named(order.company_id), order: orderEvidence(order), recordedReason: null })) } : null,
        quotationOutcomes: ready(sources.quotationOutcomeEvents) ? Object.fromEntries(["declined", "cancelled"].map(state => {
          const rows = stoppedQuotes.filter(row => row.outcome === state);
          return [state, { count: rows.length, previousCount: comparison ? priorStops.filter(row => row.outcome === state).length : null,
            valueByCurrency: money(rows.flatMap(({ quote }) => quote.total_minor === null ? [] : [{ currency: quote.currency, minor: Number(quote.total_minor) }])),
            examples: rows.slice(0, 6).map(({ quote, recordedAt }) => ({ account: named(quote.company_id), quotation: quoteEvidence(quote, today), recordedAt, recordedReason: null })) }];
        })) : null,
        expiredQuotesStillShared: ready(sharedExpiries.coverage) ? { count: expiredQuotes.length, examples: expiredQuotes.slice(0, 5).map(quote => ({ account: named(quote.company_id), quotation: quoteEvidence(quote, today) })) } : null,
        limits: "Declines and quote cancellations use dated staff events verified against the owner's accessible quote records. Expired-but-shared quotes are open risks. Confirmed and cancelled purchase orders are a snapshot grouped by saved order date; the cancellation timestamp is unavailable. Loss reasons and historical pipeline transitions are unavailable. Do not add the different stages' counts or values; the same account may appear at multiple stages." } };
    }

    const riskIds = new Set([...overdueIds, ...lateOrders.map(row => row.company_id), ...canceledOrders.map(row => row.company_id), ...activeRiskQuotes.map(row => row.company_id)]);
    const ordersByAccount = group(currentOrders, row => row.company_id);
    const lateByAccount = group(lateOrders, row => row.company_id);
    const canceledByAccount = group(canceledOrders, row => row.company_id);
    const quotesByAccount = group(activeRiskQuotes, row => row.company_id);
    const atRisk = [...riskIds].map(companyId => {
      const account = first(companyById.get(companyId)?.pipeline);
      const estimated = Number(account?.estimated_value);
      const estimate = account?.currency && Number.isFinite(estimated) && estimated > 0 ? { currency: account.currency, minor: Math.round(estimated * 100) } : null;
      const atRiskQuotes = quotesByAccount.get(companyId) ?? [];
      const quoted = new Map<string, number>();
      for (const row of atRiskQuotes) {
        const minor = Number(row.total_minor);
        if (row.quote_status === "shared" && Number.isSafeInteger(minor) && minor > 0) quoted.set(row.currency, Math.max(quoted.get(row.currency) ?? 0, minor));
      }
      const followupAt = account?.next_followup_at;
      const oldestDelivery = (lateByAccount.get(companyId) ?? []).map(row => row.delivery_date!).sort()[0];
      const nextQuoteExpiry = atRiskQuotes.flatMap(row => quoteState(row, today) === "shared" && row.valid_until ? [row.valid_until] : []).sort()[0];
      const datedReasons = [overdueIds.has(companyId) && followupAt ? day(followupAt) : null, oldestDelivery, nextQuoteExpiry].filter((value): value is string => Boolean(value)).sort();
      return { account: named(companyId), confirmedValue: ready(orders.coverage) ? orderMoney(ordersByAccount.get(companyId) ?? []) : null,
        savedPipelineEstimate: estimate, highestSharedQuoteByCurrency: [...quoted].map(([currency, minor]) => ({ currency, minor })),
        overdueFollowup: overdueIds.has(companyId), closestInterventionDate: datedReasons[0] ?? null,
        followupDaysOverdue: overdueIds.has(companyId) && followupAt ? dayCount(day(followupAt), today) - 1 : null,
        deliveryDaysOverdue: oldestDelivery ? dayCount(oldestDelivery, today) - 1 : null,
        nextQuoteExpiry: nextQuoteExpiry ?? null,
        lateOrders: (lateByAccount.get(companyId) ?? []).slice(0, 2).map(orderEvidence),
        recentCanceledOrders: (canceledByAccount.get(companyId) ?? []).slice(0, 2).map(orderEvidence),
        quotationRisks: atRiskQuotes.slice(0, 2).map(row => quoteEvidence(row, today)) };
    });
    // Rank each monetary basis independently and never sort across currencies.
    const currencies = [...new Set(atRisk.flatMap(row => [
      ...(row.confirmedValue ?? []).map(amount => amount.currency), ...row.highestSharedQuoteByCurrency.map(amount => amount.currency),
      ...(row.savedPipelineEstimate ? [row.savedPipelineEstimate.currency] : []),
    ]))].sort();
    const shortlist = new Set(currencies.flatMap(currency => {
      const confirmedAmount = (row: typeof atRisk[number]) => row.confirmedValue?.find(amount => amount.currency === currency)?.minor ?? 0;
      const quoteAmount = (row: typeof atRisk[number]) => row.highestSharedQuoteByCurrency.find(amount => amount.currency === currency)?.minor ?? 0;
      const confirmed = atRisk.filter(row => confirmedAmount(row) > 0).sort((a, b) => confirmedAmount(b) - confirmedAmount(a)).slice(0, 4);
      const estimated = atRisk.filter(row => row.savedPipelineEstimate?.currency === currency)
        .sort((a, b) => b.savedPipelineEstimate!.minor - a.savedPipelineEstimate!.minor).slice(0, 3);
      const quoted = atRisk.filter(row => quoteAmount(row) > 0).sort((a, b) => quoteAmount(b) - quoteAmount(a)).slice(0, 3);
      return [...confirmed, ...estimated, ...quoted].map(row => row.account.companyId);
    }));
    const riskByAccount = new Map(atRisk.map(row => [row.account.companyId, row]));
    const unpriced = atRisk.filter(row => !row.confirmedValue?.some(amount => amount.minor > 0) && !row.savedPipelineEstimate && !row.highestSharedQuoteByCurrency.length);
    return { ...scope, report: { kind: "keyAccounts" as const, accountsWithRiskSignals: ready(companies.coverage) || ready(orders.coverage) || ready(quotes.coverage) ? riskIds.size : null,
      candidates: [...shortlist].slice(0, 24).map(companyId => riskByAccount.get(companyId)!),
      signalsWithoutMonetaryBasis: unpriced.length,
      unpricedInterventions: unpriced.filter(row => row.closestInterventionDate !== null)
        .sort((a, b) => a.closestInterventionDate!.localeCompare(b.closestInterventionDate!)).slice(0, 4),
      ...alerts, limits: limits + " Confirmed sales, current pipeline estimates and shared quotation values have separate rankings. Estimates and unconverted quotes are potential value only. An unpriced intervention is a dated workload signal, not proof of a key account's value." } };
  });
}
