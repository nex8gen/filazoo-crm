import "server-only";
import { shiftDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { AppLanguage } from "../app-language.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { homePreviousRange, type HomeRange } from "../home.ts";
import { quotationLabel } from "../quotations.ts";
import { confirmedOrderStates, scanOwnerRows, withOwnerHomeData, type OwnerCoverage, type OwnerHomeData } from "./owner-home-data.ts";
import type { OwnerHomeReport, OwnerHomeReportSection } from "./owner-home-report.ts";

export type OwnerHomePerformancePromptId = "teamPerformance" | "repConversion" | "salesForecast";

type Relation<T> = T | T[] | null;
type Account = { id: string; name: string; pipeline?: Relation<{ owner_id: string | null }> };
type Order = { id: string; company_id: string; company: Relation<Account>; reference: string; order_date: string; status: string; currency: string; total_minor: number | string | null };
type Quote = { id: string; version: number; company: Relation<Account>; currency: string; total_minor: string | null; issue_date: string | null; valid_until: string | null };
type Member = { user_id: string; display_name: string | null };
type QuoteEvent = { id: string; company_id: string; company: Relation<Account>; type: string; created_at: string; catalog_id: string | null; new_catalog_id: string | null; purchase_order_id: string | null };
type OrderEvent = { company_id: string; created_at: string; order_id: string; summary: string | null };
type Label = ReturnType<typeof labels>;
type Table = Extract<OwnerHomeReportSection, { kind: "table" }>;

const sampleFilter = "source.is.null,source.neq.sample_seed";
const orderFields = "id,company_id,reference,order_date:document->>orderDate,status:document->>status,currency:document->>currency,total_minor";
const quoteEvents = ["share", "accept", "decline", "cancel", "convert", "revise"].map(type => `catalog_quotation_${type}`);
const first = <T,>(relation?: Relation<T>) => Array.isArray(relation) ? relation[0] : relation ?? undefined;
const ownerId = (account?: Account) => first(account?.pipeline)?.owner_id ?? "";
const inRange = (value: string, { from, to }: HomeRange) => value >= from && value <= to;
const calendarDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const recordLink = (path: string, id: string) => `/${path}/${encodeURIComponent(id)}`;
const comparisonPeriod = (today: string, lag: number) => {
  const to = shiftDay(today, -lag);
  return { from: shiftDay(to, -29), to };
};

function labels(language: AppLanguage) {
  const t = (en: string, zh: string) => language === "zh-CN" ? zh : en;
  const locale = t("en-GB", "zh-CN");
  const number = new Intl.NumberFormat(locale);
  const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero", maximumFractionDigits: 1 });
  const decimalRate = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const decimals = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    t,
    count: (value: number) => number.format(value),
    change: (value: number) => signed.format(value),
    minorAmount: (minor: number) => decimals.format(minor / 100),
    money: (currency: string, minor: number) => `${currency} ${decimals.format(minor / 100)}`,
    rate: (numerator: number, denominator: number) => denominator ? `${number.format(numerator)}/${number.format(denominator)} (${decimalRate.format(numerator / denominator * 100)}%)` : "—",
    range: (period: HomeRange) => `${period.from} – ${period.to}`,
    rep: (member?: Member) => member?.display_name?.trim().slice(0, 160) || t("Workspace member", "工作区成员"),
    account: (account?: Account) => account?.name?.trim().slice(0, 160) || t("Customer record", "客户记录"),
  };
}

function amount(row: { currency: string; total_minor: number | string | null }) {
  const currency = row.currency?.trim();
  if (!/^[A-Z]{3}$/.test(currency) || row.total_minor == null || row.total_minor === "") return null;
  const minor = Number(row.total_minor);
  return Number.isSafeInteger(minor) && minor >= 0 ? { currency, minor } : null;
}

function salesByCurrency(rows: Order[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const value = amount(row);
    if (value) totals.set(value.currency, (totals.get(value.currency) ?? 0) + value.minor);
  }
  return totals;
}

function sourceNote(l: Label, name: string, source: OwnerCoverage) {
  const { t, count } = l;
  if (source.status === "disabled") return t(`${name} access is disabled.`, `${name}访问已关闭。`);
  if (source.status === "unavailable") return t(`${name} could not be read.`, `无法读取${name}。`);
  if (source.status === "partial") return t(`${name} is incomplete (${count(source.scanned)} records read).`, `${name}不完整（已读取 ${count(source.scanned)} 条）。`);
  return t(`${name} reviewed ${count(source.scanned)} records.`, `已核查${name} ${count(source.scanned)} 条。`);
}

function addTable(sections: OwnerHomeReportSection[], title: string, columns: Table["columns"], rows: Table["rows"]) {
  if (rows.length) sections.push({ kind: "table", title, columns, rows: rows.slice(0, 8) });
}

async function readSalesMembers({ allowed, db, deadline }: OwnerHomeData) {
  return scanOwnerRows<Member>(allowed("customers") && allowed("team"), (from, to) => db.from("workspace_members")
    .select("user_id,display_name", { count: "exact" }).not("activated_at", "is", null)
    .in("role", ["admin", "operator", "bd_manager"]).order("user_id").range(from, to).abortSignal(deadline), 500);
}

async function teamPerformance(data: OwnerHomeData, l: Label): Promise<OwnerHomeReport> {
  const { allowed, db, today, timezone, deadline } = data;
  const { t, count, minorAmount, change, range } = l;
  const current = comparisonPeriod(today, 1);
  const prior = homePreviousRange(current);
  const compare = allowed("customers") && allowed("team");
  const [members, accounts, orders] = await Promise.all([
    readSalesMembers(data),
    scanOwnerRows<Account>(compare, (from, to) => db.from("companies").select("id,pipeline!inner(owner_id)", { count: "exact" })
      .or(sampleFilter).not("pipeline.owner_id", "is", null).order("id").range(from, to).abortSignal(deadline)),
    scanOwnerRows<Order>(compare && allowed("billing"), (from, to) => db.from("purchase_orders")
      .select(`${orderFields},company:companies!inner(id,source,pipeline(owner_id))`, { count: "exact" })
      .or(sampleFilter, { referencedTable: "company" }).in("document->>status", confirmedOrderStates)
      .gte("document->>orderDate", prior.from).lte("document->>orderDate", current.to).order("id").range(from, to).abortSignal(deadline)),
  ]);
  const byMember = new Map(members.rows.map(member => [member.user_id, { member, accounts: 0, current: [] as Order[], prior: [] as Order[] }]));
  for (const account of accounts.rows) {
    const row = byMember.get(ownerId(account));
    if (row) row.accounts++;
  }
  let unattributed = 0;
  const complete = [members, accounts, orders].every(source => source.coverage.status === "complete");
  for (const order of orders.rows) {
    const account = first(order.company);
    const row = account?.id === order.company_id && byMember.get(ownerId(account));
    if (!row) unattributed++;
    else if (inRange(order.order_date, current)) row.current.push(order);
    else if (inRange(order.order_date, prior)) row.prior.push(order);
  }
  const rows = [...byMember.values()].filter(row => row.accounts > 0 || row.current.length || row.prior.length)
    .map(row => ({ ...row, delta: row.current.length - row.prior.length }))
    .sort((a, b) => b.delta - a.delta || l.rep(a.member).localeCompare(l.rep(b.member)));
  const gained = rows.filter(row => row.delta > 0);
  const declined = rows.filter(row => row.delta < 0).reverse();
  const steady = rows.filter(row => !row.delta);
  const sections: OwnerHomeReportSection[] = [];
  const columns = [t("Rep", "业务员"), t("Assigned accounts", "负责客户"), t("Prior orders", "上期订单"), t("Recent orders", "近期订单"), t("Change", "变化"), t("Sales by currency (prior → recent)", "分币种销售额（上期 → 近期）"), t("Recent order", "近期订单记录")];
  const tableRows = (members: typeof rows): Table["rows"] => members.map(row => {
    const currentSales = salesByCurrency(row.current);
    const priorSales = salesByCurrency(row.prior);
    const value = (totals: Map<string, number>, records: Order[], currency: string) => {
      const saved = totals.get(currency);
      return saved != null ? minorAmount(saved) : complete && records.every(record => amount(record)) ? minorAmount(0) : "—";
    };
    const currencies = [...new Set([...currentSales.keys(), ...priorSales.keys()])].sort();
    const reference = [...row.current].sort((a, b) => b.order_date.localeCompare(a.order_date))[0];
    return [l.rep(row.member), count(row.accounts), count(row.prior.length), count(row.current.length), complete ? change(row.delta) : "—",
      currencies.map(code => `${code} ${value(priorSales, row.prior, code)} → ${value(currentSales, row.current, code)}`).join(" · ") || "—",
      reference ? { text: reference.reference?.trim().slice(0, 100) || t("View order", "查看订单"), href: recordLink("purchase-orders", reference.id) } : "—"];
  });
  if (complete) {
    addTable(sections, t("More confirmed orders", "已确认订单增加"), columns, tableRows(gained));
    addTable(sections, t("Fewer confirmed orders", "已确认订单减少"), columns, tableRows(declined));
    addTable(sections, t("Same order count", "订单量持平"), columns, tableRows(steady));
  } else if (orders.coverage.status === "partial" || orders.coverage.status === "complete") {
    addTable(sections, t("Recorded sales reviewed so far", "目前已核查的销售记录"), columns, tableRows(rows));
  }
  const summary = !complete ? t("The records are incomplete, so changes by rep cannot be ranked reliably.", "记录不完整，暂无法可靠地按业务员对变化排名。")
    : !rows.length ? t("No active sales reps with verified assigned accounts or attributed confirmed orders were found.", "未发现具有已核实负责客户或归属订单的在职业务员。")
      : t(`Confirmed order counts rose for ${count(gained.length)}, fell for ${count(declined.length)}, and held steady for ${count(steady.length)} of the sales reps reviewed.`, `${count(gained.length)} 位业务员的已确认订单增加，${count(declined.length)} 位减少，${count(steady.length)} 位持平。`);
  return {
    summary, period: `${range(current)} ${t("vs", "对比")} ${range(prior)} · ${timezone}`, sections,
    coverage: [t("Confirmed purchase orders use the saved order date and the customer’s current owner in both periods. Order-count changes on small portfolios need context. Each section shows up to eight reps.", "已确认采购订单按保存的订单日期统计，两个期间均按客户当前负责人归属。小客户组合的订单变化需要结合背景核查。每部分最多显示八位业务员。"),
      ...(unattributed ? [t(`${count(unattributed)} reviewed orders could not be attributed to an active sales rep.`, `${count(unattributed)} 笔已核查订单无法归属在职业务员。`)] : []),
      sourceNote(l, t("Team directory", "团队目录"), members.coverage), sourceNote(l, t("Customer accounts", "客户账户"), accounts.coverage), sourceNote(l, t("Confirmed orders", "已确认订单"), orders.coverage)].join(" "),
  };
}

function quotationCohorts(events: QuoteEvent[], members: Map<string, Member>, day: OwnerHomeData["day"], start: string, today: string) {
  const key = (accountId: string, quoteId: string) => `${accountId}/${quoteId}`;
  const included = events.flatMap(event => {
    const account = first(event.company);
    const date = day(event.created_at);
    return account?.id === event.company_id && event.catalog_id && date >= start && date < today
      ? [{ ...event, idKey: key(event.company_id, event.catalog_id), account, date }] : [];
  });
  const parents = new Map(included.flatMap(event => event.type === "catalog_quotation_revise" && event.new_catalog_id
    ? [[key(event.company_id, event.new_catalog_id), event.idKey] as const] : []));
  const families = new Map<string, typeof included>();
  for (const event of included) {
    let root = event.idKey;
    const seen = new Set<string>();
    while (parents.has(root) && !seen.has(root)) {
      seen.add(root);
      root = parents.get(root)!;
    }
    const family = families.get(root) ?? [];
    family.push(event);
    families.set(root, family);
  }
  return [...families.values()].flatMap(events => {
    const shared = [...events].filter(event => event.type === "catalog_quotation_share").sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
    if (!shared) return [];
    const sharedAt = Date.parse(shared.created_at);
    const cutoff = sharedAt + 14 * 86_400_000;
    const window = events.filter(event => {
      const at = Date.parse(event.created_at);
      return at >= sharedAt && at <= cutoff;
    });
    const created = window.find(event => event.type === "catalog_quotation_convert" && event.purchase_order_id);
    // Quote conversion requires acceptance in the same transaction-controlled CRM lifecycle.
    const accepted = Boolean(created || window.some(event => event.type === "catalog_quotation_accept"));
    const outcome = accepted ? (created ? "orderCreated" : "acceptedWaiting")
      : window.some(event => event.type === "catalog_quotation_decline") ? "declined"
        : window.some(event => event.type === "catalog_quotation_cancel") ? "cancelled" : "awaitingDecision";
    return [{ shared, member: members.get(ownerId(shared.account)), accepted, outcome, orderId: created?.purchase_order_id ?? null, sharedAt, cutoff }];
  });
}

async function repConversion(data: OwnerHomeData, l: Label, now: Date): Promise<OwnerHomeReport> {
  const { allowed, db, today, day, timezone, deadline } = data;
  const { t, count, range, rate, change } = l;
  const recent = comparisonPeriod(today, 15);
  const prior = homePreviousRange(recent);
  const [members, events] = await Promise.all([
    readSalesMembers(data),
    scanOwnerRows<QuoteEvent>(allowed("customers") && allowed("team") && allowed("billing") && allowed("products"), (from, to) => db.from("events")
      .select("id,company_id,created_at,type,catalog_id:data->>catalogId,new_catalog_id:data->>newCatalogId,purchase_order_id:data->>purchaseOrderId,company:companies!inner(id,name,source,pipeline(owner_id))", { count: "exact" })
      .in("type", quoteEvents).or(sampleFilter, { referencedTable: "company" }).gte("created_at", `${shiftDay(prior.from, -1)}T00:00:00Z`)
      .lte("created_at", now.toISOString()).order("id").range(from, to).abortSignal(deadline)),
  ]);
  const comparison = quotationCohorts(events.rows, new Map(members.rows.map(member => [member.user_id, member])), day, prior.from, today)
    .filter(row => inRange(row.shared.date, prior) || inRange(row.shared.date, recent));
  const unattributed = comparison.filter(row => !row.member).length;
  const byMember = new Map<string, { member: Member; recent: typeof comparison; prior: typeof comparison }>();
  for (const row of comparison) {
    if (!row.member) continue;
    const { user_id } = row.member;
    const group = byMember.get(user_id) ?? { member: row.member, recent: [], prior: [] };
    (inRange(row.shared.date, recent) ? group.recent : group.prior).push(row);
    byMember.set(user_id, group);
  }
  const complete = [members, events].every(source => source.coverage.status === "complete");
  const validUuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
  const orderIds = [...new Set(comparison.flatMap(row => row.member && row.orderId && validUuid.test(row.orderId) ? [row.orderId] : []))];
  const orderReads = await Promise.all(Array.from({ length: Math.ceil(orderIds.length / 100) }, (_, offset) => {
    const ids = orderIds.slice(offset * 100, (offset + 1) * 100);
    const canRead = allowed("customers") && allowed("billing");
    return Promise.all([
      scanOwnerRows<Pick<Order, "id" | "company_id" | "status">>(canRead, (from, to) => db.from("purchase_orders")
        .select("id,company_id,status:document->>status", { count: "exact" }).in("id", ids).order("id").range(from, to).abortSignal(deadline), ids.length),
      scanOwnerRows<OrderEvent>(canRead, (from, to) => db.from("events").select("company_id,created_at,order_id:data->>purchaseOrderId,summary:data->>summary", { count: "exact" })
        .in("type", ["purchase_order_created", "purchase_order_updated"]).in("data->>purchaseOrderId", ids)
        .gte("created_at", `${shiftDay(prior.from, -1)}T00:00:00Z`).lte("created_at", now.toISOString())
        .order("id").range(from, to).abortSignal(deadline)),
    ]);
  }));
  const linkedOrders = new Map(orderReads.flatMap(([source]) => source.rows).map(order => [order.id, order]));
  const history = new Map<string, { companyId: string; at: number; status: string }[]>();
  for (const event of orderReads.flatMap(([, source]) => source.rows)) {
    // The purchase_order_crm_activity trigger appends the saved status and amount to the reference.
    const status = event.summary?.match(/ · (draft|confirmed|in production|shipped|completed|cancelled) · [A-Z]{3} \d+\.\d{2}$/u)?.[1]?.replaceAll(" ", "_");
    const at = Date.parse(event.created_at);
    if (!status || !Number.isFinite(at)) continue;
    const rows = history.get(event.order_id) ?? [];
    rows.push({ companyId: event.company_id, at, status });
    history.set(event.order_id, rows);
  }
  const orderHistoryComplete = orderReads.every(([orders, activity]) => orders.coverage.status === "complete" && activity.coverage.status === "complete");
  const verifiedOrder = (row: typeof comparison[number]) => {
    const order = row.orderId ? linkedOrders.get(row.orderId) : undefined;
    return order?.company_id === row.shared.company_id ? order : undefined;
  };
  const verifiedHistory = (row: typeof comparison[number]) => row.orderId && verifiedOrder(row)
    ? (history.get(row.orderId) ?? []).filter(event => event.companyId === row.shared.company_id && event.at >= row.sharedAt && event.at <= row.cutoff) : [];
  const rollup = (rows: typeof comparison) => ({ shared: rows.length, accepted: rows.filter(row => row.accepted).length,
    created: rows.filter(row => row.orderId).length, declined: rows.filter(row => row.outcome === "declined").length,
    cancelled: rows.filter(row => row.outcome === "cancelled").length, undecided: rows.filter(row => row.outcome === "awaitingDecision").length,
    acceptedWaiting: rows.filter(row => row.outcome === "acceptedWaiting").length,
    confirmed: rows.filter(row => verifiedHistory(row).some(event => confirmedOrderStates.includes(event.status))).length,
    confirmedNow: rows.filter(row => confirmedOrderStates.includes(verifiedOrder(row)?.status ?? "")).length,
    unverified: rows.filter(row => row.orderId && !verifiedHistory(row).length).length,
  });
  const results = [...byMember.values()].map(row => {
    const recent = rollup(row.recent);
    const prior = rollup(row.prior);
    const minimumSample = recent.shared >= 5 && prior.shared >= 5;
    const ratesVerified = complete && orderHistoryComplete && !recent.unverified && !prior.unverified;
    const delta = ratesVerified && minimumSample ? Math.round((recent.confirmed / recent.shared - prior.confirmed / prior.shared) * 1000) / 10 : null;
    return { member: row.member, recent, prior, delta, examples: row.recent, ratesVerified };
  }).sort((a, b) => (a.delta ?? Infinity) - (b.delta ?? Infinity) || b.recent.shared - a.recent.shared);
  const drops = results.filter(row => row.delta != null && row.delta < 0);
  const sections: OwnerHomeReportSection[] = [];
  addTable(sections, t("Quotation conversion by rep", "业务员报价转化"),
    [t("Rep", "业务员"), t("Prior accepted/shared", "上期接受/分享"), t("Recent accepted/shared", "近期接受/分享"), t("Prior confirmed/shared", "上期确认订单/分享"), t("Recent confirmed/shared", "近期确认订单/分享"), t("Order conversion change", "订单转化率变化")],
    results.map(row => [l.rep(row.member), rate(row.prior.accepted, row.prior.shared), rate(row.recent.accepted, row.recent.shared),
      row.ratesVerified ? rate(row.prior.confirmed, row.prior.shared) : "—", row.ratesVerified ? rate(row.recent.confirmed, row.recent.shared) : "—",
      row.delta != null ? `${change(row.delta)} ${t("pp", "个百分点")}` : row.ratesVerified ? t("Low sample", "样本少") : "—"]));
  addTable(sections, t("Where recent quotations stopped", "近期报价停留环节"),
    [t("Rep", "业务员"), t("Declined", "已拒绝"), t("Cancelled", "已取消"), t("No decision recorded", "未记录决定"), t("Accepted, no order created", "已接受，未创建订单"), t("Created, no confirmed outcome", "已创建，未确认"), t("Linked orders confirmed today", "当前已确认的关联订单")],
    results.filter(row => row.recent.shared).map(row => [l.rep(row.member), count(row.recent.declined), count(row.recent.cancelled), count(row.recent.undecided), count(row.recent.acceptedWaiting),
      row.ratesVerified ? count(row.recent.created - row.recent.confirmed) : "—",
      row.recent.unverified ? t(`${count(row.recent.confirmedNow)} verified`, `已核实 ${count(row.recent.confirmedNow)} 笔`) : count(row.recent.confirmedNow)]));
  const examples = drops.flatMap(row => {
    const example = row.examples.find(quote => quote.outcome === "declined") ?? row.examples.find(quote => quote.outcome === "acceptedWaiting")
      ?? row.examples.find(quote => quote.outcome === "orderCreated" && !verifiedHistory(quote).some(event => confirmedOrderStates.includes(event.status)))
      ?? row.examples.find(quote => quote.outcome === "cancelled") ?? row.examples.find(quote => quote.outcome === "awaitingDecision");
    if (!example) return [];
    const resolution = example.outcome === "declined" ? t("Buyer decline recorded. Review the stated reason with the account owner.", "已记录买家拒绝，请与客户负责人核查原因。")
      : example.outcome === "acceptedWaiting" ? t("Acceptance recorded. Check why the draft order was not created within the window.", "已记录接受，请核查为何观察期内未创建订单草稿。")
        : example.outcome === "orderCreated" ? t("A draft was created. Check whether the customer confirmed it after the review window.", "已创建草稿，请核查客户是否在观察期后确认。")
          : example.outcome === "cancelled" ? t("Cancellation recorded. Verify whether the account has another active quotation.", "已记录取消，请核查该客户是否还有其他有效报价。")
            : t("No decision recorded within the window. Confirm the buyer’s latest status.", "观察期内未记录决定，请确认买家最新进展。");
    return [{ title: l.account(example.shared.account), href: recordLink("companies", example.shared.company_id), detail: `${l.rep(row.member)} · ${example.shared.date} · ${resolution}` }];
  });
  if (examples.length) sections.push({ kind: "list", title: t("Customer records to review", "待复盘客户记录"), items: examples.slice(0, 5) });
  const lowest = drops[0];
  const summary = lowest ? t(`${l.rep(lowest.member)} had the largest measured drop in quotation-to-confirmed-order conversion: ${change(lowest.delta!)} percentage points.`, `${l.rep(lowest.member)} 的报价转确认订单率下降最多（${change(lowest.delta!)} 个百分点）。`)
    : !complete || !orderHistoryComplete || results.some(row => !row.ratesVerified) ? t("Some activity, team or linked order records are incomplete, so a full conversion ranking is unavailable.", "部分活动、团队或关联订单记录不完整，暂无法提供完整转化排名。")
      : results.some(row => row.delta != null) ? t("No rep with at least five recorded quotations in each period had a lower confirmed-order conversion rate.", "两个期间均至少有五条已记录报价的业务员，确认订单转化率均未下降。")
        : t("No rep had at least five verified shared quotations in both periods. The report shows activity where available.", "没有业务员在两个期间均达到五条已核实的已分享报价。本报告展示可查阅的活动。" );
  return {
    summary, period: `${range(recent)} ${t("vs", "对比")} ${range(prior)} · ${timezone}`, sections,
    coverage: [t("Sources are quotation and linked purchase-order activity. The first recorded share starts a 14-day outcome window. Linked revisions are grouped and both cohorts use current account ownership. Historical confirmation requires a recorded status change in the window. The last column shows current order status. Direct orders and quotes without a logged share are outside this measure.", "来源为报价及关联采购订单活动，从首次已记录分享开始观察 14 天。关联报价修订合并统计，两个群组均按客户当前负责人归属。历史确认需有观察期内的状态记录。末列显示当前订单状态。直接订单及未记录分享的报价不纳入。"),
      ...(unattributed ? [t(`${count(unattributed)} quotation groups lacked a verified active account owner.`, `${count(unattributed)} 组报价未能核实在职客户负责人。`)] : []),
      ...(!orderHistoryComplete || results.some(row => row.recent.unverified || row.prior.unverified)
        ? [t("Some linked order records or their dated statuses could not be verified.", "部分关联订单记录或有日期的状态无法核实。 ")] : []),
      sourceNote(l, t("Quotation activity", "报价活动"), events.coverage), sourceNote(l, t("Team directory", "团队目录"), members.coverage)].join(" "),
  };
}

async function salesForecast(data: OwnerHomeData, l: Label, viewer: WorkspaceViewer): Promise<OwnerHomeReport> {
  const { allowed, db, today, timezone, deadline } = data;
  const { t, count, money, range } = l;
  const month = { from: `${today.slice(0, 7)}-01`, to: today };
  const finalDay = shiftDay(`${shiftDay(month.from, 32).slice(0, 7)}-01`, -1);
  const elapsed = calendarDays(month.from, today);
  const remaining = calendarDays(today, finalDay);
  const financials = allowed("customers") && allowed("billing");
  const [orders, drafts, quotes] = await Promise.all([
    scanOwnerRows<Order>(financials, (from, to) => db.from("purchase_orders").select(`${orderFields},company:companies!inner(id,source)`, { count: "exact" })
      .or(sampleFilter, { referencedTable: "company" }).in("document->>status", confirmedOrderStates)
      .gte("document->>orderDate", month.from).lte("document->>orderDate", today).order("id").range(from, to).abortSignal(deadline)),
    scanOwnerRows<Order>(financials, (from, to) => db.from("purchase_orders").select(`${orderFields},company:companies!inner(id,name,source)`, { count: "exact" })
      .or(sampleFilter, { referencedTable: "company" }).eq("document->>status", "draft")
      .gte("document->>orderDate", month.from).lte("document->>orderDate", finalDay).order("id").range(from, to).abortSignal(deadline)),
    scanOwnerRows<Quote>(financials && allowed("products"), (from, to) => db.from("catalogs")
      .select("id,version,currency,total_minor:quote_document->>totalMinor,issue_date:quote_document->>issueDate,valid_until:quote_document->>validUntil,company:companies!inner(id,name,source)", { count: "exact" })
      .eq("user_id", viewer.id).eq("quote_status", "accepted").is("quote_order_id", null)
      .or(sampleFilter, { referencedTable: "company" }).gte("quote_document->>issueDate", shiftDay(today, -89)).lte("quote_document->>issueDate", today)
      .order("id").range(from, to).abortSignal(deadline)),
  ]);
  const actual = salesByCurrency(orders.rows);
  const complete = orders.coverage.status === "complete";
  const closedDaysSales = salesByCurrency(orders.rows.filter(row => row.order_date < today));
  const allPriced = orders.rows.every(row => amount(row));
  const sections: OwnerHomeReportSection[] = [{ kind: "metrics", title: t("Monthly scorecard", "本月进度"), items: [
    { label: t("Confirmed orders to date", "本月累计确认订单"), value: complete ? count(orders.rows.length) : orders.rows.length ? t(`${count(orders.rows.length)} reviewed`, `已核查 ${count(orders.rows.length)} 笔`) : "—" },
    { label: t("Monthly target", "月度目标"), value: t("Unavailable", "不可用") },
    { label: t("Gap and required daily sales", "差额及所需日均销售额"), value: "—" },
    { label: t("Full calendar days left after today", "今天之后剩余完整日历天数"), value: count(remaining) },
  ] }];
  addTable(sections, t("Confirmed sales and observed pace", "已确认销售额及实际节奏"),
    [t("Currency", "币种"), t("Month to date", "本月累计"), t("Per completed day", "已结束日的日均销售额"), t("Month-end if pace holds", "按当前节奏推算月末")],
    [...actual].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => {
      const daily = complete && allPriced && elapsed ? (closedDaysSales.get(currency) ?? 0) / elapsed : null;
      return [currency, money(currency, total), daily == null ? "—" : money(currency, daily),
        elapsed >= 7 && daily != null && remaining > 0 ? money(currency, total + daily * remaining) : "—"];
    }));
  const amountLabel = (row: { currency: string; total_minor: number | string | null }) => {
    const value = amount(row);
    return value ? money(value.currency, value.minor) : "—";
  };
  const currencyThenValue = (a: { currency: string; total_minor: number | string | null }, b: typeof a) =>
    (a.currency ?? "").localeCompare(b.currency ?? "") || (amount(b)?.minor ?? -1) - (amount(a)?.minor ?? -1);
  addTable(sections, t("Accepted quotations awaiting order creation", "已接受但待创建订单的报价"),
    [t("Quotation", "报价"), t("Customer", "客户"), t("Quoted value", "报价金额"), t("Issued", "出具日期"), t("Recorded validity date", "记录有效期"), t("Next step", "下一步")],
    [...quotes.rows].sort(currencyThenValue).map(quote => [{ text: quotationLabel(quote), href: recordLink("company-quotations", quote.id) }, l.account(first(quote.company)),
      amountLabel(quote), quote.issue_date || "—", quote.valid_until || "—", t("Verify terms and prepare the order.", "核对条款并准备订单。") ]));
  addTable(sections, t("Draft orders dated this month", "本月订单草稿"),
    [t("Order", "订单"), t("Customer", "客户"), t("Draft value", "草稿金额"), t("Saved order date", "保存的订单日期"), t("Next step", "下一步")],
    [...drafts.rows].sort(currencyThenValue).map(order => [{ text: order.reference?.trim().slice(0, 100) || t("View order", "查看订单"), href: recordLink("purchase-orders", order.id) }, l.account(first(order.company)),
      amountLabel(order), order.order_date || "—", t("Verify buyer commitment and the confirmation date.", "核实买家承诺及确认日期。") ]));
  sections.push({ kind: "text", title: t("Next step", "下一步"), text: t("Provide the approved monthly target amount and currency to calculate the gap. Verify closing timing with the owners of the listed records before counting them toward the target.", "请提供已批准的月度目标金额和币种以计算差额。将表中记录计入目标前，请与负责人确认成交时间。") });
  return {
    summary: t("The CRM has no verifiable monthly sales target. The scorecard shows the available confirmed sales and identifies records to review for this month.", "CRM 暂无可核实的月度销售目标。本报告列出可查的已确认销售额及本月值得核查的记录。"),
    period: `${range(month)} · ${timezone}`, sections,
    coverage: [t("Confirmed sales use saved purchase-order dates and current confirmed, in-production, shipped or completed statuses. Currency totals are independent. The pace scenario uses at least seven completed days and excludes today from the daily average. The shortlist shows your own accepted quotations issued in the last 90 days and workspace draft orders. A saved order date or quote validity date does not establish a closing date.", "已确认销售额按保存的采购订单日期及当前已确认、生产中、已发货或已完成状态统计。各币种独立计算。推算至少使用七个已结束日，今日不纳入日均值。候选表显示您最近 90 天出具的已接受报价及工作区订单草稿。保存的订单日期或报价有效期不能确定成交日期。"),
      ...(!allPriced ? [t("Some confirmed orders have no valid saved currency or amount. Sales amounts are incomplete.", "部分已确认订单没有有效的币种或金额，销售额不完整。" )] : []),
      sourceNote(l, t("Confirmed orders", "已确认订单"), orders.coverage), sourceNote(l, t("Draft orders", "订单草稿"), drafts.coverage), sourceNote(l, t("Accepted quotations", "已接受报价"), quotes.coverage)].join(" "),
  };
}

export async function readOwnerHomePerformanceReport(viewer: WorkspaceViewer, dataPolicy: AiPolicy["data"], id: OwnerHomePerformancePromptId, language: AppLanguage, now = new Date(), signal?: AbortSignal): Promise<OwnerHomeReport> {
  const l = labels(language);
  return withOwnerHomeData(viewer, dataPolicy, now, signal, data => {
    switch (id) {
      case "teamPerformance": return teamPerformance(data, l);
      case "repConversion": return repConversion(data, l, now);
      case "salesForecast": return salesForecast(data, l, viewer);
    }
  });
}
