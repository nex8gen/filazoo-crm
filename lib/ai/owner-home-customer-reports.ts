import { shiftDay } from "../analytics-dashboard.ts";
import type { AppLanguage } from "../app-language.ts";
import type { OwnerCoverage, OwnerSource } from "./owner-home-data.ts";
import type { OwnerHomeReport, OwnerHomeReportSection } from "./owner-home-report.ts";

export type OwnerHomeCustomerPromptId = "stuckDeals" | "overduePayments" | "decliningAccounts" | "reorderTiming";

type Link = { text: string; href: string };
type Table = Extract<OwnerHomeReportSection, { kind: "table" }>;
type Translate = (english: string, chinese: string) => string;
type Context = { today: string; timezone: string; language: AppLanguage; ownerNames: Map<string, string> | null };
export type CustomerAccount = { id: string; name: string; ownerId: string | null; followupDay: string | null };
export type CustomerOrder = { account: CustomerAccount; link: Link; date: string; status: string; currency: string | null; minor: number | null; deliveryDay: string | null; items: string[] };
export type CustomerQuote = { account: CustomerAccount; link: Link; status: "shared" | "accepted"; currency: string | null; minor: number | null; validUntil: string | null; statusDay: string | null };
export type CustomerInvoice = { account: CustomerAccount | null; billingName: string; link: Link; currency: string | null; dueDay: string | null; total: number | null; paid: number | null };

function format(context: Context) {
  const t: Translate = (en, zh) => context.language === "zh-CN" ? zh : en;
  const numbers = new Intl.NumberFormat(context.language);
  const decimals = new Intl.NumberFormat(context.language, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  const integer = (value: number) => numbers.format(value);
  const money = (currency: string | null, minor: number | null) => currency && minor !== null ? `${currency} ${decimals.format(minor / 100)}` : "—";
  const link = (account: CustomerAccount): Link => ({ text: account.name, href: `/companies/${encodeURIComponent(account.id)}` });
  const owner = (account: CustomerAccount | null) => context.ownerNames && account
    ? account.ownerId ? context.ownerNames.get(account.ownerId) || t("Name unavailable", "姓名不可用") : t("Unassigned", "未分配")
    : "—";
  const asOf = `${context.today} (${context.timezone})`;
  return { t, integer, money, link, owner, asOf };
}

function table(sections: OwnerHomeReportSection[], title: string, columns: Table["columns"], rows: Table["rows"]) {
  if (rows.length) sections.push({ kind: "table", title, columns, rows: rows.slice(0, 10) });
}

function coverage(t: Translate, name: string, { status, scanned, matching }: OwnerCoverage) {
  if (status === "disabled") return t(`${name} disabled by AI data settings.`, `AI 数据设置已关闭${name}权限。`);
  if (status === "unavailable") return t(`${name} unavailable.`, `${name}不可用。`);
  if (status === "complete") return t(`${name} checked (${scanned} records).`, `已核查${name}（${scanned} 条记录）。`);
  return t(`${name} incomplete (${scanned}${matching === null ? "" : ` of ${matching}`} records read).`, `${name}不完整（已读取 ${scanned}${matching === null ? "" : ` / ${matching}`} 条记录）。`);
}

const gap = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const state = (status: string, t: Translate) => {
  const labels: Record<string, string> = { shared: t("Shared", "已分享"), accepted: t("Accepted", "已接受"), confirmed: t("Confirmed", "已确认"), in_production: t("In production", "生产中") };
  return labels[status] ?? "—";
};

export function buildStuckDealsReport(context: Context, quotes: OwnerSource<CustomerQuote>, events: OwnerCoverage, lateOrders: OwnerSource<CustomerOrder>, followupsEnabled: boolean): OwnerHomeReport {
  const { t, integer, money, link, owner, asOf } = format(context);
  const sections: OwnerHomeReportSection[] = [];
  const candidates = quotes.rows.flatMap(quote => {
    const age = quote.statusDay ? gap(quote.statusDay, context.today) : null;
    const expired = quote.status === "shared" && quote.validUntil && quote.validUntil < context.today;
    const stale = age !== null && age >= (quote.status === "accepted" ? 7 : 14);
    const followup = quote.account.followupDay;
    const missedFollowup = followup && followup < context.today;
    if (!expired && !stale && !missedFollowup) return [];
    const reasons = [
      expired ? t(`Validity ended ${quote.validUntil}.`, `有效期于 ${quote.validUntil} 结束。`) : "",
      stale && age !== null ? t(`Recorded ${quote.status === "accepted" ? "acceptance" : "sharing"} on ${quote.statusDay} (${integer(age)} days ago).`, `${quote.statusDay} 记录${quote.status === "accepted" ? "接受" : "分享"}，距今 ${integer(age)} 天。`) : "",
      missedFollowup ? t(`Account follow-up due ${followup}.`, `客户跟进应于 ${followup} 完成。`) : "",
    ].filter(Boolean);
    const action = quote.status === "accepted" ? t("Check what is needed to create or link the order.", "核查创建或关联订单还需哪些信息。")
      : expired ? t("Verify buyer intent and whether the quote needs renewal.", "核实买方意向及是否需要更新报价。")
        : t("Ask the owner to verify the buyer’s decision and agree on a follow-up date.", "请负责人核实买方决定并确定下次跟进日期。");
    return [{ quote, reasons, action, rank: quote.status === "accepted" ? 0 : expired ? 1 : 2, date: [quote.statusDay, expired ? quote.validUntil : null, missedFollowup ? followup : null].filter(Boolean).sort()[0] ?? "9999" }];
  }).sort((a, b) => a.rank - b.rank || a.date.localeCompare(b.date) || a.quote.link.href.localeCompare(b.quote.link.href));
  const deliveries = [...lateOrders.rows].sort((a, b) => (a.deliveryDay ?? "").localeCompare(b.deliveryDay ?? "") || a.link.href.localeCompare(b.link.href));
  const complete = quotes.coverage.status === "complete" && events.status === "complete" && lateOrders.coverage.status === "complete" && followupsEnabled;
  const hasSignals = candidates.length > 0 || deliveries.length > 0;
  const first = candidates[0]?.quote.account ?? deliveries[0]?.account;
  const summary = first && complete ? t(`Start with ${first.name}. The reviewed records show ${integer(candidates.length)} quotations that warrant intervention and ${integer(deliveries.length)} late active orders.`, `建议先核查 ${first.name}。已核查记录中有 ${integer(candidates.length)} 条报价需要介入，以及 ${integer(deliveries.length)} 笔逾期履约的进行中订单。`)
    : hasSignals ? t("The reviewed records show deals worth checking. Coverage limits a workspace-wide ranking.", "已核查记录中有值得跟进的商机。数据覆盖范围有限，无法进行全工作区排序。")
      : complete ? t("No accessible quotes or active orders meet these intervention criteria today.", "今天可访问的报价及进行中订单均未达到本报告的介入条件。")
        : t("The records available today cannot establish which key deals are stuck.", "今天可用的记录不足以确认哪些重点商机卡住了。");

  table(sections, t("Quotations needing review", "需要核查的报价"), [t("Customer", "客户"), t("Quotation", "报价"), t("Stage", "阶段"), t("Value", "金额"), t("Owner", "负责人"), t("Evidence", "依据"), t("Next step", "下一步")],
    candidates.map(({ quote, reasons, action }) => [link(quote.account), quote.link, state(quote.status, t), money(quote.currency, quote.minor), owner(quote.account), reasons.join(" "), action]));
  table(sections, t("Late active orders", "逾期履约的进行中订单"), [t("Customer", "客户"), t("Order", "订单"), t("Stage", "阶段"), t("Value", "金额"), t("Promised delivery", "计划交付"), t("Owner", "负责人"), t("Next step", "下一步")],
    deliveries.map(order => [link(order.account), order.link, state(order.status, t), money(order.currency, order.minor), order.deliveryDay ?? "—", owner(order.account), t("Verify the current fulfillment status and confirm a recovery date.", "核实当前履约状态并确定补救日期。") ]));
  return { summary, period: asOf, sections, coverage: [
    coverage(t, t("Private quotations accessible to you", "你可访问的私有报价"), quotes.coverage), coverage(t, t("Quote share and acceptance events", "报价分享及接受记录"), events),
    coverage(t, t("Active orders past their saved delivery date", "已超过计划交付日期的进行中订单"), lateOrders.coverage),
    !followupsEnabled ? t("Account follow-ups disabled by AI data settings.", "AI 数据设置已关闭客户跟进权限。") : "",
    t("Quote signals use validity, an overdue account follow-up, or at least 14 days since recorded sharing or 7 days since recorded acceptance. Accepted quotes with a linked order are excluded. Buyer reasons and replies require confirmation from the account owner. Active order exceptions use saved delivery dates. Up to 10 records are shown per table.", "报价信号依据有效期、逾期客户跟进、距记录分享至少 14 天或距记录接受至少 7 天。已关联订单的报价不计入。买方原因及回复需由客户负责人核实。履约异常依据已保存的交付日期。每表最多显示 10 条记录。"),
  ].filter(Boolean).join(" ") };
}

export function buildOverduePaymentsReport(context: Context, invoices: OwnerSource<CustomerInvoice>): OwnerHomeReport {
  const { t, integer, money, link, owner, asOf } = format(context);
  const sections: OwnerHomeReportSection[] = [];
  let incomplete = 0;
  const overdue = invoices.rows.flatMap(invoice => {
    if (invoice.total !== null && invoice.paid !== null && invoice.total === invoice.paid) return [];
    if (invoice.dueDay && invoice.dueDay >= context.today) return [];
    if (invoice.total === null || invoice.paid === null || invoice.paid > invoice.total || !invoice.dueDay || !invoice.currency) {
      incomplete++;
      return [];
    }
    return [{ ...invoice, paid: invoice.paid, balance: invoice.total - invoice.paid, dueDay: invoice.dueDay, currency: invoice.currency, age: gap(invoice.dueDay, context.today) }];
  }).sort((a, b) => b.age - a.age || a.currency.localeCompare(b.currency) || b.balance - a.balance || a.link.href.localeCompare(b.link.href));
  const accounts = new Set(overdue.flatMap(invoice => invoice.account ? [invoice.account.id] : []));
  const unlinkedCount = overdue.filter(invoice => !invoice.account).length;
  const complete = invoices.coverage.status === "complete" && incomplete === 0;
  const first = overdue[0];
  const firstName = first?.account?.name ?? first?.billingName;
  const summary = first && complete ? t(`Follow up first with ${firstName}. ${integer(overdue.length)} issued invoices are overdue, including ${integer(accounts.size)} linked customers and ${integer(unlinkedCount)} invoices with only a billing snapshot.`, `优先跟进 ${firstName}。共有 ${integer(overdue.length)} 张已签发发票逾期，涉及 ${integer(accounts.size)} 个已关联客户和 ${integer(unlinkedCount)} 张仅有开票快照的发票。`)
    : first ? t(`The reviewed invoices include ${integer(overdue.length)} verified overdue balances. The oldest verified item is ${firstName}.`, `已核查发票中有 ${integer(overdue.length)} 笔已核实逾期款项，最早逾期的一笔属于 ${firstName}。`)
      : complete ? t("No issued invoice in these records has a positive balance past its due date.", "已核查记录中没有逾期且仍有欠款的已签发发票。")
        : t("Available invoice records are insufficient to establish today’s overdue-payment priorities.", "可用发票记录不足以排定今天的逾期款项跟进优先级。");
  const totals = new Map<string, number>();
  const byCustomer = new Map<string, { first: (typeof overdue)[number]; count: number; balances: Map<string, number> }>();
  for (const invoice of overdue) {
    totals.set(invoice.currency, (totals.get(invoice.currency) ?? 0) + invoice.balance);
    const id = invoice.account?.id ?? invoice.link.href;
    const customer = byCustomer.get(id) ?? { first: invoice, count: 0, balances: new Map<string, number>() };
    customer.count++;
    customer.balances.set(invoice.currency, (customer.balances.get(invoice.currency) ?? 0) + invoice.balance);
    byCustomer.set(id, customer);
  }
  if (totals.size) sections.push({ kind: "metrics", title: complete ? t("Overdue by currency", "按币种统计的逾期款项") : t("Verified overdue balances reviewed", "已核查的逾期余额"), items: [...totals]
    .sort(([a], [b]) => a.localeCompare(b)).slice(0, 8).map(([currency, amount]) => ({ label: currency, value: money(currency, amount) })) });
  const customerLabel = (invoice: CustomerInvoice) => invoice.account ? link(invoice.account) : `${invoice.billingName} (${t("billing snapshot", "开票快照")})`;
  table(sections, t("Customer follow-up priority", "客户催款优先顺序"), [t("Customer", "客户"), t("Oldest invoice", "最早逾期发票"), t("Days overdue", "逾期天数"), t("Invoices overdue", "逾期发票数"), t("Overdue balance", "逾期余额"), t("Owner", "负责人")],
    [...byCustomer.values()].map(customer => [customerLabel(customer.first), customer.first.link, integer(customer.first.age), integer(customer.count),
      [...customer.balances].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => money(currency, minor)).join(" · "), owner(customer.first.account)]));
  table(sections, t("Overdue invoice details", "逾期发票明细"), [t("Customer", "客户"), t("Invoice", "发票"), t("Due date", "到期日"), t("Days overdue", "逾期天数"), t("Paid", "已付"), t("Outstanding", "未付"), t("Next step", "下一步")],
    overdue.map(invoice => [customerLabel(invoice), invoice.link, invoice.dueDay, integer(invoice.age),
      money(invoice.currency, invoice.paid), money(invoice.currency, invoice.balance), invoice.paid > 0
        ? t("Confirm receipt of the partial payment and request a date for the remainder.", "确认已收到部分款项，并请客户给出余款付款日期。")
        : t("Confirm the invoice reached the payer and request a payment date.", "确认付款方已收到发票，并请其给出付款日期。") ]));
  return { summary, period: asOf, sections, coverage: [
    coverage(t, t("Issued invoices", "已签发发票"), invoices.coverage),
    incomplete ? t(`The due date, balance, or currency could not be verified on ${integer(incomplete)} issued ${incomplete === 1 ? "invoice" : "invoices"}.`, `${integer(incomplete)} 条已签发记录的到期日、余额或币种无法核实。`) : "",
    t("Priority uses oldest due date first, then balance within the same currency for ties. Invoices due today, drafts, void invoices and fully paid invoices are excluded. Unlinked billing snapshots are listed individually. Up to 10 records are shown per table.", "按到期日从早到晚排序，同一天且同币种时按欠款金额排序。今天到期、草稿、作废及结清的发票不计入。未关联客户的开票快照逐张列出。每表最多显示 10 条记录。"),
  ].filter(Boolean).join(" ") };
}

type Spend = { count: number; minor: number; latest: CustomerOrder | null };
const newSpend = (): Spend => ({ count: 0, minor: 0, latest: null });
export function declineWindows(today: string) {
  return { current: { from: shiftDay(today, -90), to: shiftDay(today, -1) }, previous: { from: shiftDay(today, -180), to: shiftDay(today, -91) } };
}

export function buildDecliningAccountsReport(context: Context, orders: OwnerSource<CustomerOrder>): OwnerHomeReport {
  const { t, integer, money, link, owner } = format(context);
  const { current, previous } = declineWindows(context.today);
  const period = `${current.from} – ${current.to} / ${previous.from} – ${previous.to} (${context.timezone})`;
  const sections: OwnerHomeReportSection[] = [];
  const byCurrency = new Map<string, Map<string, { account: CustomerAccount; current: Spend; previous: Spend }>>();
  // A missing currency cannot be placed into either of the account's currency totals.
  const missingCurrency = new Set(orders.rows.filter(row => !row.currency).map(row => row.account.id));
  const gapsByCurrency = new Map<string, Set<string>>();
  for (const order of orders.rows) {
    if (!order.currency || missingCurrency.has(order.account.id)) continue;
    if (order.minor === null) {
      const gaps = gapsByCurrency.get(order.currency) ?? new Set<string>();
      gaps.add(order.account.id);
      gapsByCurrency.set(order.currency, gaps);
      continue;
    }
    const accounts = byCurrency.get(order.currency) ?? new Map();
    const account = accounts.get(order.account.id) ?? { account: order.account, current: newSpend(), previous: newSpend() };
    const spend = order.date >= current.from ? account.current : account.previous;
    spend.count++;
    spend.minor += order.minor;
    if (!spend.latest || order.date > spend.latest.date) spend.latest = order;
    accounts.set(order.account.id, account);
    byCurrency.set(order.currency, accounts);
  }

  const candidates = [...byCurrency].flatMap(([currency, accounts]) => {
    const gaps = gapsByCurrency.get(currency);
    const keyAccounts = [...accounts.values()].filter(account => account.previous.minor > 0 && !gaps?.has(account.account.id))
      .sort((a, b) => b.previous.minor - a.previous.minor || a.account.id.localeCompare(b.account.id)).slice(0, 10);
    return keyAccounts.filter(row => row.current.minor < row.previous.minor)
      .sort((a, b) => (b.previous.minor - b.current.minor) - (a.previous.minor - a.current.minor) || a.account.id.localeCompare(b.account.id))
      .map((row, index) => ({ ...row, currency, priority: index + 1 }));
  }).sort((a, b) => a.priority - b.priority || a.currency.localeCompare(b.currency));
  const complete = orders.coverage.status === "complete";
  const gapAccounts = new Set([...missingCurrency, ...[...gapsByCurrency.values()].flatMap(ids => [...ids])]);
  const comparable = [...byCurrency].some(([currency, accounts]) => [...accounts.values()].some(row => row.previous.minor > 0 && !gapsByCurrency.get(currency)?.has(row.account.id)));
  const summary = !complete ? t("Complete order history for both windows is needed to rank declining key accounts.", "需要两个期间的完整订单历史，才能排序采购减少的重点客户。")
    : candidates.length ? t(`Confirmed purchasing declined for ${integer(candidates.length)} of the key account and currency comparisons. The largest verified drop in each currency appears first.`, `共有 ${integer(candidates.length)} 个重点客户与币种组合的已确认采购金额下降。各币种中经核实降幅最大的客户优先显示。`)
      : comparable ? t("The comparable key accounts show no confirmed purchase value decline in these windows.", "在这两个期间，可比较的重点客户未出现已确认采购金额下降。")
        : t("The prior period has no comparable positive order value to establish which key accounts are buying less.", "上期没有可比较的正向订单金额，无法判断哪些重点客户采购减少。");

  if (complete) table(sections, t("Key accounts to review", "需要核查的重点客户"), [t("Customer", "客户"), t("Owner", "负责人"), t("Prior sales / orders", "上期销售额 / 订单"), t("Current sales / orders", "本期销售额 / 订单"), t("Decline", "减少"), t("Latest supporting order", "最近支持订单"), t("Next step", "下一步")],
    candidates.map(row => {
      const loss = row.previous.minor - row.current.minor;
      const percent = new Intl.NumberFormat(context.language, { style: "percent", maximumFractionDigits: 1 }).format(loss / row.previous.minor);
      const action = row.current.count === 0 ? t("Check whether the normal order was delayed and agree a follow-up date.", "核实常规订单是否延迟，并约定跟进日期。")
        : t("Review recent orders with the account owner and confirm what changed.", "与客户负责人复盘近期订单，确认变化原因。");
      return [link(row.account), owner(row.account), `${money(row.currency, row.previous.minor)} / ${integer(row.previous.count)}`, `${money(row.currency, row.current.minor)} / ${integer(row.current.count)}`,
        `${money(row.currency, loss)} (${percent})`, (row.current.latest ?? row.previous.latest)?.link ?? "—", action];
    }));
  return { summary, period, sections, coverage: [
    coverage(t, t("Confirmed purchase orders", "已确认采购订单"), orders.coverage),
    gapAccounts.size ? t(`${integer(gapAccounts.size)} accounts have missing order values or currencies and are excluded from affected comparisons.`, `${integer(gapAccounts.size)} 个客户有订单金额或币种缺失，未纳入相应对比。`) : "",
    t("Key accounts are the top 10 by verified prior spend within each currency. Confirmed, in-production, shipped and completed orders use saved order dates. Today is excluded from the 90-day windows. The data establishes a purchasing change, with the reason to be verified. Up to 10 results shown.", "重点客户指各币种上期已核实采购金额排名前 10 的客户。按已保存的订单日期统计确认、生产中、已发货及已完成订单。两个 90 天期间均不包含今天。数据可确认采购变化，原因需另行核实。最多显示 10 条结果。"),
  ].filter(Boolean).join(" ") };
}

const reorderHistoryDays = 365;
export const reorderHistoryStart = (today: string) => shiftDay(today, 1 - reorderHistoryDays);

export function buildReorderTimingReport(context: Context, orders: OwnerSource<CustomerOrder>, productsEnabled: boolean): OwnerHomeReport {
  const { t, integer, link, owner, asOf } = format(context);
  const sections: OwnerHomeReportSection[] = [];
  const lookback = reorderHistoryStart(context.today);
  const accounts = new Map<string, CustomerOrder[]>();
  for (const order of orders.rows) {
    const prior = accounts.get(order.account.id);
    if (prior) prior.push(order);
    else accounts.set(order.account.id, [order]);
  }
  let sparse = 0;
  let irregular = 0;
  let beyondCycle = 0;
  const candidates = [...accounts.values()].flatMap(rows => {
    const dates = [...new Set(rows.map(row => row.date))].sort();
    if (dates.length < 4) { sparse++; return []; }
    const intervals = dates.slice(1).map((day, index) => gap(dates[index], day)).sort((a, b) => a - b);
    const center = (intervals.length - 1) / 2;
    const median = (intervals[Math.floor(center)] + intervals[Math.ceil(center)]) / 2;
    if (intervals.some(days => days < median * 0.5 || days > median * 1.5)) { irregular++; return []; }
    const cadence = Math.round(median);
    const lastDay = dates[dates.length - 1];
    const expected = shiftDay(lastDay, cadence);
    if (expected > shiftDay(context.today, 14)) return [];
    if (gap(expected, context.today) > cadence) { beyondCycle++; return []; }
    const latest = rows.filter(order => order.date === lastDay).sort((a, b) => a.link.href.localeCompare(b.link.href));
    return [{ account: latest[0].account, lastDay, latest: latest[0].link, cadence, expected, sample: intervals.length, items: [...new Set(latest.flatMap(order => order.items))].slice(0, 3) }];
  }).sort((a, b) => a.expected.localeCompare(b.expected) || b.sample - a.sample || a.account.id.localeCompare(b.account.id));
  const complete = orders.coverage.status === "complete";
  const summary = !complete ? t("Reorder timing needs a complete order history so the latest purchase can be verified.", "需要完整订单历史来核实最近采购，才能估算复购时间。")
    : candidates.length ? t(`${integer(candidates.length)} customers are near or past their usual reorder timing. Start with ${candidates[0].account.name}.`, `有 ${integer(candidates.length)} 个客户接近或已超过惯常复购时间，建议先跟进 ${candidates[0].account.name}。`)
      : accounts.size === 0 ? t("No confirmed customer orders were found in the reorder history window.", "在复购分析期间内未发现已确认的客户订单。")
        : t("No customers with a sufficiently regular order history are in the current outreach window.", "目前没有订单历史足够规律且处于本次跟进时间范围内的客户。" );

  if (complete) table(sections, t("Reorder outreach", "复购跟进"), [t("Customer", "客户"), t("Owner", "负责人"), t("Last order", "最近订单"), t("Typical interval", "典型间隔"), t("Estimated reorder", "预计复购"),
    ...(productsEnabled ? [t("Recent items", "近期商品")] : []), t("Next step", "下一步")], candidates.map(row => [link(row.account), owner(row.account), { ...row.latest, text: `${row.latest.text} · ${row.lastDay}` },
    t(`${integer(row.cadence)} days (${integer(row.sample)} gaps)`, `${integer(row.cadence)} 天（${integer(row.sample)} 个间隔）`), row.expected < context.today
      ? t(`${row.expected} · ${integer(gap(row.expected, context.today))} days past estimate`, `${row.expected} · 已超过估算日期 ${integer(gap(row.expected, context.today))} 天`) : row.expected,
    ...(productsEnabled ? [row.items.join(" · ") || "—"] : []), t("Confirm upcoming needs and the customer’s purchasing timetable.", "确认客户近期需求及采购时间表。") ]));
  return { summary, period: asOf, sections, coverage: [
    coverage(t, t("Confirmed purchase orders", "已确认采购订单"), orders.coverage),
    t(`History ${lookback} to ${context.today}. An estimate uses the median of at least three distinct order-date gaps. Every gap must fall within 50–150% of the median. The shortlist includes dates up to 14 days ahead or no more than one normal interval late. Dates are estimates, with customer plans to be confirmed. Up to 10 customers shown.`, `历史范围为 ${lookback} 至 ${context.today}。估算使用至少三个不同下单日期间隔的中位数，各间隔须在中位数的 50% 至 150% 范围内。名单包含未来 14 天内或逾期不超过一个常规周期的客户。日期为估算，客户计划仍需确认。最多显示 10 个客户。`),
    complete ? t(`${integer(sparse)} customers had too few distinct order dates, ${integer(irregular)} had irregular timing, and ${integer(beyondCycle)} were more than one normal interval late.`, `${integer(sparse)} 个客户的下单日期样本不足，${integer(irregular)} 个周期波动过大，${integer(beyondCycle)} 个已超过一个常规周期。`) : "",
  ].filter(Boolean).join(" ") };
}
