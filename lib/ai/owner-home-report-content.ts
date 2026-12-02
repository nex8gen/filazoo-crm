import { z } from "zod";
import { channelLabels } from "../analytics-dashboard.ts";
import type { AppLanguage } from "../app-language.ts";
import type { readOwnerHomeEvidence } from "./owner-home-evidence.ts";
import type { OwnerHomeReport, OwnerHomeReportSection } from "./owner-home-report.ts";

type Evidence = Awaited<ReturnType<typeof readOwnerHomeEvidence>>;
type Money = { currency: string; minor: number };
type Table = Extract<OwnerHomeReportSection, { kind: "table" }>;
type List = Extract<OwnerHomeReportSection, { kind: "list" }>;

const advice = z.strictObject({ action: z.string().trim().min(1).max(280).nullable() });
export const ownerHomeAdviceJsonSchema = z.toJSONSchema(advice);

export function addOwnerHomeAdvice(report: OwnerHomeReport, json: string, language: AppLanguage) {
  try {
    const result = advice.safeParse(JSON.parse(json));
    if (result.success && result.data.action && !/[\d\[\]<>]|https?:|\/\w/i.test(result.data.action)) report.sections.push({
      kind: "text", title: language === "zh-CN" ? "建议核查" : "Suggested check", text: result.data.action,
    });
  } catch { /* The verified report is usable without a model suggestion. */ }
}

export function presentOwnerHomeReport(evidence: Evidence, language: AppLanguage): OwnerHomeReport {
  const chinese = language === "zh-CN";
  const t = (en: string, zh: string) => chinese ? zh : en;
  const locale = chinese ? "zh-CN" : "en-GB";
  const count = new Intl.NumberFormat(locale);
  const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero" });
  const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  const localDate = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: evidence.timezone });
  const dateLabel = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? (value.includes("T") ? localDate : date).format(new Date(value)) : "—";
  const number = (value?: number | null) => value == null ? "—" : count.format(value);
  const currency = (value: Money, sign = false) => `${value.currency} ${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: sign ? "exceptZero" : "auto" }).format(value.minor / 100)}`;
  const money = (code: string, minor?: number | null, sign = false) => minor == null ? "—" : currency({ currency: code, minor }, sign);
  const values = (amounts?: Money[] | null) => amounts?.length ? amounts.map(item => currency(item)).join(" · ") : "—";
  const linked = (text: string, href?: string) => href ? { text, href } : text;
  const rangeLabel = (range: Evidence["period"]) => `${dateLabel(range.from)} – ${dateLabel(range.to)}`;
  const sections: OwnerHomeReportSection[] = [];
  const coverage: string[] = [];
  let summary = t("The saved records do not establish an answer for this period.", "本期已保存的记录不足以得出结论。");
  const table = (title: string, columns: Table["columns"], rows: Table["rows"]) => {
    if (rows.length) sections.push({ kind: "table", title, columns, rows: rows.slice(0, 8) });
  };
  const list = (title: string, items: List["items"], ordered?: boolean) => {
    if (items.length) sections.push({ kind: "list", title, items: items.slice(0, 5), ...(ordered ? { ordered } : {}) });
  };
  const metrics = (title: string, items: Extract<OwnerHomeReportSection, { kind: "metrics" }>["items"]) => {
    if (items.length) sections.push({ kind: "metrics", title, items: items.slice(0, 8) });
  };
  const note = (title: string, text: string) => { sections.push({ kind: "text", title, text }); };
  const next = t("Next step", "下一步");
  const current = t("Current", "本期");
  const prior = t("Previous", "上期");
  const delta = t("Change", "变化");
  const orders = t("Confirmed orders", "已确认订单");
  const accountName = (name?: string | null) => name ?? t("Customer record", "客户记录");
  const report = evidence.report;

  if (report.kind === "teamPerformance") {
    const comparable = report.team.filter(row => row.orderDelta !== null);
    const declines = comparable.filter(row => (row.orderDelta ?? 0) < 0);
    const lead = declines[0];
    const person = lead?.name ?? t("The first member shown", "表中首位成员");
    summary = lead ? t(`${person}’s current accounts recorded ${number(Math.abs(lead.orderDelta!))} fewer confirmed orders. Start the coaching review there.`, `${person} 当前负责的客户已确认订单减少 ${number(Math.abs(lead.orderDelta!))} 笔，建议优先复盘。`)
      : comparable.length ? t("The team comparison shows no decline in confirmed order count among the members shown.", "表中成员的已确认订单数量未出现下降。")
        : t("A coaching ranking needs comparable order counts and account ownership in both periods.", "辅导排序需要两个期间可比的订单数量及客户归属。" );
    table(t("Team comparison", "团队对比"), [t("Current account owner", "当前客户负责人"), t("Accounts", "客户数"), `${orders} · ${current}`, prior, delta],
      report.team.map(row => [row.name ?? t("Workspace member", "工作区成员"), number(row.assignedAccounts), number(row.current?.confirmedOrders), number(row.previous?.confirmedOrders), row.orderDelta == null ? "—" : signed.format(row.orderDelta)]));
    list(t("Coaching focus", "辅导重点"), declines.slice(0, 3).map(row => {
      const detail = row.coachingSignal === "decline_with_overdue_followups"
        ? t(`Review overdue follow-ups first. ${number(row.overdueFollowups?.count)} are recorded for this portfolio.`, `先核查逾期跟进。该客户组合有 ${number(row.overdueFollowups?.count)} 项记录。`)
        : row.coachingSignal === "decline_with_fewer_new_accounts"
          ? t(`Check the difference in new accounts (${number(row.newAssignedAccounts)} vs ${number(row.priorNewAssignedAccounts)}).`, `核查新增客户差异（${number(row.newAssignedAccounts)} 对比 ${number(row.priorNewAssignedAccounts)}）。`)
          : t("Review which accounts contributed to the order decline and agree one recovery action.", "复盘哪些客户带来了订单减少，并商定一项恢复行动。" );
      const movement = row.salesChangeByCurrency?.map(item => money(item.currency, item.changeMinor, true)).join(" · ");
      const href = row.overdueFollowups?.oldest[0]?.href;
      return { title: row.name ?? t("Workspace member", "工作区成员"), detail: movement ? `${detail} ${t("Confirmed sales change", "已确认销售额变化")} ${movement}.` : detail, ...(href ? { href } : {}) };
    }));
    coverage.push(t("Orders are attributed to the current account owner. The CRM has no verified individual quota for this comparison.", "订单按当前客户负责人归属。此对比没有已核实的个人业绩目标。"));
  }

  if (report.kind === "keyAccounts") {
    const shortlist = [...report.candidates].sort((a, b) => (a.closestInterventionDate ?? "9999").localeCompare(b.closestInterventionDate ?? "9999"));
    const firstAccount = shortlist[0]?.account.name;
    summary = firstAccount ? t(`Start with ${firstAccount}. The shortlist is ordered by the timing of the recorded risk.`, `建议先核查 ${firstAccount}。候选客户按已记录风险的日期排序。`)
      : report.candidates.length ? t("These accounts have both a recorded risk and a commercial stake worth reviewing.", "以下客户有已记录的风险及值得核查的商业金额。")
      : report.accountsWithRiskSignals ? t("The CRM shows accounts needing follow-up. The available amounts do not establish which need owner intervention first.", "CRM 中有客户需要跟进。目前已记录的金额不足以排定介入优先级。")
        : report.accountsWithRiskSignals === 0 ? t("The reviewed records show no accounts with the risk signals covered here.", "已查阅的记录中未发现本报告所列的风险信号。")
          : t("Owner intervention cannot be ranked until the account and follow-up records are available.", "需要客户与跟进记录，才能排定所有者的介入优先级。" );
    const intervention = (row: typeof report.candidates[number]) => {
      const stake = [row.highestSharedQuoteByCurrency.length ? `${t("Shared quote", "已分享报价")} ${values(row.highestSharedQuoteByCurrency)}` : "",
        row.confirmedValue?.length ? `${t("Confirmed sales", "已确认销售额")} ${values(row.confirmedValue)}` : "",
        row.savedPipelineEstimate ? `${t("Pipeline estimate", "商机估值")} ${currency(row.savedPipelineEstimate)}` : ""].filter(Boolean);
      const quote = row.quotationRisks[0];
      const late = row.lateOrders[0];
      const risk = late ? t(`Delivery date ${dateLabel(late.deliveryDate)} has passed.`, `计划交付日期 ${dateLabel(late.deliveryDate)} 已过。`)
        : quote ? t(`Check the quote valid through ${dateLabel(quote.validUntil)}.`, `核查有效期至 ${dateLabel(quote.validUntil)} 的报价。`)
          : row.overdueFollowup ? t(`Follow-up due ${dateLabel(row.account.followupAt)}.`, `跟进应于 ${dateLabel(row.account.followupAt)} 完成。`)
            : t("An order was canceled. Check the reason with the account owner.", "有订单取消。向客户负责人确认原因。");
      const action = late ? t("Confirm the recovery date with fulfillment.", "与交付团队确认补救日期。")
        : quote ? t("Ask the account owner to confirm the buyer’s decision and the next step.", "请客户负责人确认买方决定及下一步。")
          : t("Agree the next customer contact with the account owner.", "与负责人商定下一次客户联系。" );
      return { title: accountName(row.account.name), href: row.account.href, detail: [row.account.currentOwner, ...stake, risk, action].filter(Boolean).join(" · ") };
    };
    list(t("Accounts to review", "待介入客户"), shortlist.slice(0, 3).map(intervention));
    list(t("Dated risks with value unrecorded", "有明确日期但金额未记录的风险"), (report.unpricedInterventions ?? []).slice(0, 2).map(intervention));
    coverage.push(t("Confirmed sales, quotation value, and estimated pipeline value are shown separately.", "已确认销售额、报价金额和商机估值分别展示。"));
  }

  if (report.kind === "salesForecast") {
    summary = report.monthToDate ? t("The CRM has no verified monthly target. Use confirmed sales and the current pace to assess the gap once the target is known.", "CRM 中没有已核实的月度目标。可在取得目标后，依据已确认销售额及当前节奏评估差额。")
      : t("Assessing this month’s target requires confirmed sales and an approved target in the same currency.", "评估本月目标需要已确认销售额及同币种已批准的目标。" );
    metrics(t("Monthly scorecard", "月度进度"), [
      { label: t("Confirmed sales to date", "本月累计确认销售额"), value: report.monthToDate?.confirmedOrders === 0 ? t("0 orders in reviewed records", "已查阅记录中有 0 笔订单") : values(report.monthToDate?.valueByCurrency) },
      { label: t("Monthly target", "月度目标"), value: t("Not recorded", "未记录") },
      { label: t("Calendar days remaining", "剩余日历天数"), value: number(report.remainingDays) },
    ]);
    table(t("Sales pace by currency", "分币种销售节奏"), [t("Currency", "币种"), t(`This month through ${dateLabel(report.comparableTo)}`, `本月至 ${dateLabel(report.comparableTo)}`), t(`Last month through ${dateLabel(report.previousComparableTo)}`, `上月至 ${dateLabel(report.previousComparableTo)}`), t("Daily pace", "日均销售额"), t("Month-end at this pace", "按当前节奏推算月末")], report.forecastByCurrency.map(row => [
      row.currency, money(row.currency, row.comparableMinor), money(row.currency, row.priorComparableMinor), money(row.currency, row.perCompletedDayMinor), money(row.currency, row.monthEndScenarioMinor),
    ]));
    note(next, t("Provide the approved monthly target and currency to calculate the remaining gap and required daily pace.", "提供已批准的月度目标金额及币种，即可计算剩余差额与所需日均销售额。"));
    coverage.push(t("Daily pace uses completed days. The month-end scenario requires at least seven completed days and complete order records.", "日均销售额使用已结束的日期。月末推算至少需要七个完整日期及完整的订单记录。"));
  }

  if (report.kind === "winningPlaybook") {
    const sample = report.cohorts.filter(row => (row.accountsWithDocumentedActivity ?? 0) > 0);
    summary = sample.length === 2 ? t("The sample supports a follow-up pilot. Compare outreach in confirmed and canceled cases before rolling it out.", "样本可用于设计跟进试点。推广前，先对比已确认与已取消案例中的联系记录。")
      : report.examples.length ? t("Start with a case review. The available email records do not yet support choosing a team-wide playbook.", "建议先复盘案例。目前邮件记录不足以确定全团队应推广的打法。")
        : t("Choosing a playbook to test requires comparable order outcomes and linked buyer conversations.", "选择待验证的打法需要可比的订单结果，以及关联的买方沟通记录。" );
    table(t("Observed outreach before the order date", "订单日期前的联系情况"), [t("Outcome", "结果"), t("Accounts sampled", "抽样客户"), t("With activity", "有活动记录"), t("With owner outreach", "有负责人联系"), t("Matched replies", "匹配到的回复")],
      report.cohorts.filter(row => row.sampledAccounts).map(row => [row.outcome === "confirmed" ? t("Confirmed", "已确认") : t("Canceled", "已取消"), number(row.sampledAccounts), number(row.accountsWithDocumentedActivity), row.accountsWithDocumentedActivity ? number(row.accountsWithOwnerOutreach) : "—", row.accountsWithDocumentedActivity ? number(row.observedMatchedReplies) : "—"]));
    list(t("Cases to review", "可复盘的案例"), report.examples.slice(0, 4).map(row => ({ title: row.reference || t("View order", "查看订单"), href: row.emailHref, detail: [row.currentOwner, dateLabel(row.date), row.outcome === "confirmed" ? t("Confirmed", "已确认") : t("Canceled", "已取消"), row.documentedActivity ? t(`${number(row.precedingSentCountByOwner)} recorded owner emails`, `记录到负责人发送 ${number(row.precedingSentCountByOwner)} 封邮件`) : t("Activity unavailable", "活动记录不可用")].filter(Boolean).join(" · ") })));
    if (report.examples.length) note(t("Small pilot", "小范围试点"), t("Review the linked cases with the account owners. Choose one repeatable follow-up behavior and compare buyer replies and confirmed orders across comparable accounts.", "与客户负责人复盘已关联案例。选择一个可重复的跟进行为，在可比客户组中对比买方回复与已确认订单。"));
    coverage.push(t("The sample uses linked CRM email metadata in the 14 days before each order date. Establishing effect requires a comparison.", "样本使用各订单日期前 14 天内的关联 CRM 邮件元数据。确定效果需要对照比较。"));
  }

  if (report.kind === "orderLoss") {
    const declines = report.quotationOutcomes?.declined;
    const quoteCancellations = report.quotationOutcomes?.cancelled;
    const orderCancellations = report.canceledOrders;
    const countInCohort = (outcome?: { count: number; comparableOrderCount: number } | null) => {
      if (!outcome) return "—";
      return evidence.sources.orders?.status === "complete" && outcome.comparableOrderCount > 0
        ? t(`${number(outcome.count)} of ${number(outcome.comparableOrderCount)}`, `${number(outcome.count)} / ${number(outcome.comparableOrderCount)}`) : number(outcome.count);
    };
    const stages = [[t("Declined quotations", "被拒绝的报价"), number(declines?.count), number(declines?.previousCount), values(declines?.valueByCurrency)],
      [t("Canceled quotations", "取消的报价"), number(quoteCancellations?.count), number(quoteCancellations?.previousCount), values(quoteCancellations?.valueByCurrency)],
      [t("Canceled purchase orders", "取消的采购订单"), countInCohort(orderCancellations), countInCohort(orderCancellations?.previous), values(orderCancellations?.valueByCurrency)]];
    summary = declines?.count || quoteCancellations?.count || orderCancellations?.count ? t("Recorded declines and cancellations identify where to investigate. Check the outcomes before assigning a cause.", "已记录的拒绝与取消可帮助定位核查环节。判断原因前，请核对具体结果。")
      : report.quotationOutcomes || report.canceledOrders ? t("The reviewed outcomes show no quote declines or order cancellations. Expiries and delivery risks are tracked below.", "已查阅结果中未发现报价拒绝或订单取消。下方列出报价过期及交付风险。")
        : t("Diagnosing order loss requires dated quotation outcomes or canceled-order records.", "诊断订单流失需要有日期的报价结果或已取消订单记录。" );
    table(t("Recorded outcomes", "已记录结果"), [t("Stage or status", "阶段或状态"), current, prior, t("Recorded value", "记录金额")], stages);
    metrics(t("Open risks", "待处理风险"), [
      { label: t("Expired and still shared", "已过期且仍处于分享状态"), value: number(report.expiredQuotesStillShared?.count) },
      { label: t("Past scheduled delivery", "超过计划交付日期"), value: number(report.lateActiveOrders?.count) },
    ]);
    list(t("Records to review", "待核查记录"), [
      ...(declines?.examples ?? []).slice(0, 2).map(row => ({ title: accountName(row.account.name), detail: t(`Quotation declined on ${dateLabel(row.recordedAt)}.`, `报价于 ${dateLabel(row.recordedAt)} 被拒绝。`), href: row.quotation.href })),
      ...(quoteCancellations?.examples ?? []).slice(0, 1).map(row => ({ title: accountName(row.account.name), detail: t(`Quotation canceled on ${dateLabel(row.recordedAt)}.`, `报价于 ${dateLabel(row.recordedAt)} 取消。`), href: row.quotation.href })),
      ...(orderCancellations?.examples ?? []).slice(0, 2).map(row => ({ title: accountName(row.account.name), detail: t(`Canceled order dated ${dateLabel(row.order.date)}.`, `订单日期为 ${dateLabel(row.order.date)}，目前状态为已取消。`), href: row.order.href })),
    ]);
    coverage.push(t("Quotation outcomes use recorded event dates. Order counts use saved order dates and current status. Order cohorts include confirmed and canceled orders. Loss reasons are unavailable.", "报价结果按已记录的事件日期统计。订单按订单日期及当前状态统计，分母包含已确认和已取消订单。流失原因暂无记录。"));
  }

  if (report.kind === "weeklyPriorities") {
    const priorities = report.priorities.map(item => {
      const name = accountName(item.account.name);
      const action = item.kind === "overdue_delivery" ? t("Confirm a recovery date with fulfillment", "与交付团队确认补救日期")
        : item.kind === "expiring_quote" ? t("Confirm the buyer’s next step", "确认买方的下一步") : t("Resolve the overdue follow-up", "处理逾期跟进");
      const due = dateLabel(item.suggestedDueOn);
      const checked = item.kind === "overdue_delivery" ? t("Record the delivery status and next update date.", "记录交付状态及下次更新时间。")
        : item.kind === "expiring_quote" ? t("Record the buyer’s decision or next contact.", "记录买方决定或下次联系时间。") : t("Record the follow-up outcome and next action.", "记录跟进结果及下一步。" );
      return { title: `${action} · ${name}`, href: item.evidence.href, detail: [
        item.account.currentOwner || (item.kind === "overdue_delivery" ? t("Order operations", "订单运营") : t("Account owner", "客户负责人")),
        t(`Record date ${dateLabel(item.recordDate)}`, `记录日期 ${dateLabel(item.recordDate)}`), t(`Suggested by ${due}`, `建议于 ${due} 前完成`), checked,
      ].join(" · ") };
    });
    const decline = evidence.sources.orders?.status === "complete" && report.current && report.previous && report.current.confirmedOrders < report.previous.confirmedOrders;
    if (!priorities.length && decline) priorities.push({
      title: t("Review the drop in confirmed orders", "复盘已确认订单下降"), href: "/purchase-orders",
      detail: t("Sales lead · Compare the closed orders from both weeks and identify one account to review with its owner.", "销售主管 · 对比两周已确认订单，选一位客户与其负责人复盘。"),
    });
    summary = priorities[0]?.title ?? (report.current ? t("The reviewed records show no urgent exception this week. Use the week-to-date comparison at your next review.", "已查阅记录中未发现本周紧急异常。下次复盘时可参考本周同期对比。")
      : t("A weekly action needs a dated exception or a comparable change in sales activity.", "确定本周行动需要有日期的异常，或可比的销售活动变化。"));
    list(t("Actions for this week", "本周行动"), priorities, true);
    if (report.current || report.previous || report.newAccounts) table(t("Week-to-date comparison", "本周同期对比"), [t("Measure", "指标"), current, prior], [
      [orders, number(report.current?.confirmedOrders), number(report.previous?.confirmedOrders)],
      [t("Confirmed sales", "已确认销售额"), values(report.current?.valueByCurrency), values(report.previous?.valueByCurrency)],
      ...(report.newAccounts ? [[t("New accounts", "新增客户"), number(report.newAccounts.current), number(report.newAccounts.previous)]] : []),
    ]);
  }

  if (report.kind === "productBudget") {
    const test = report.candidates.find(row => row.review === "test_limited_budget");
    summary = test ? t(`Start by checking the unit margin on ${test.sku}. Demand and recorded stock support considering a limited test.`, `优先核查 ${test.sku} 的单位利润。已记录的需求和库存支持考虑小范围试投。`)
      : report.candidates.length ? t("Review demand and supply for the shortlist before committing more budget.", "增加预算前，请先核查候选产品的需求与供应。")
        : t("A budget shortlist needs confirmed orders with product SKUs and a supply check for those SKUs.", "预算候选需要含产品编号的已确认订单，以及对应产品编号的供应核查。" );
    table(t("Product shortlist", "候选产品"), [t("SKU", "产品编号"), t("Units this period", "本期订购数量"), prior, t("Buying accounts", "购买客户数"), t("Supply check", "库存核查"), t("Decision", "建议")], report.candidates.map(row => {
      const supply = row.supply?.source === "manual" ? t(`${number(row.supply.available)} manual · ${dateLabel(row.supply.recordedAt)}`, `${number(row.supply.available)} 手工库存 · ${dateLabel(row.supply.recordedAt)}`)
        : row.supply?.fresh ? `${number(row.supply.available)} ERP`
          : row.supply ? t(`${number(row.supply.available)} · stale ERP snapshot`, `${number(row.supply.available)} · ERP 快照已过期`) : "—";
      const decision = { hold: t("Hold", "暂缓"), verify_supply: t("Verify supply", "核查供应"), test_limited_budget: t("Check margin, then test", "核查利润后试投"), monitor_demand: t("Watch demand", "观察需求") }[row.review] ?? t("Review", "核查");
      return [linked(row.name ? `${row.name} · ${row.sku}` : row.sku, row.href ?? undefined), number(row.units), number(row.previous?.units), number(row.customers), supply, decision];
    }));
    if (report.candidates.length) note(t("Test before increasing spend", "增加预算前先试投"), t("Confirm available stock and unit margin. Track incremental orders and contribution margin against a comparable group before expanding the test.", "核实可用库存与单位利润。扩大试投前，与可比组对照跟踪增量订单及贡献利润。"));
    coverage.push(t("Product demand comes from confirmed order lines. A spending decision also needs cost and campaign data.", "产品需求以已确认订单明细为依据。预算决策还需要成本与广告数据。"));
  }

  if (report.kind === "europeGrowth") {
    const main = report.marketChanges.length === 1 ? report.marketChanges[0] : undefined;
    const country = main?.markets[0];
    summary = main && main.changeMinor !== null && country?.changeMinor != null
      ? t(`European sales changed ${money(main.currency, main.changeMinor, true)}. ${country.country} recorded the largest movement at ${money(main.currency, country.changeMinor, true)}.`, `欧洲销售额变化 ${money(main.currency, main.changeMinor, true)}。${country.country} 的变化最大，为 ${money(main.currency, country.changeMinor, true)}。`)
      : report.marketChanges.length ? t("European sales movement is shown by currency. Use the country rows to see which markets contributed.", "欧洲销售额变化按币种展示。各国贡献见明细。")
        : report.leadChanges.length ? t("The CRM shows new-account activity in Europe. The table shows how it changed by country.", "CRM 中有欧洲新增客户记录。各国变化见下表。")
          : evidence.sources.orderCustomerGeography?.status === "complete" ? t("The reviewed records do not show a measurable European contribution for these dates.", "已查阅的记录中未显示这些日期内可衡量的欧洲市场贡献。")
            : t("Comparing European sales growth requires confirmed orders with recorded customer countries.", "对比欧洲销售增长需要已确认订单及记录完整的客户国家。" );
    metrics(t("European sales change", "欧洲销售额变化"), report.marketChanges.map(group => ({ label: group.currency, value: money(group.currency, group.changeMinor, true), detail: `${money(group.currency, group.currentMinor)} ${t("vs", "对比")} ${money(group.currency, group.previousMinor)}` })));
    for (const group of report.marketChanges.slice(0, 4)) table(`${t("Market contribution", "市场贡献")} · ${group.currency}`, [t("Country", "国家"), current, prior, delta, t("Example", "示例")], [
      ...group.markets.map(row => [row.country, money(group.currency, row.currentMinor), money(group.currency, row.previousMinor), money(group.currency, row.changeMinor, true),
        row.orderExamples[0] ? linked(t("Order", "订单"), row.orderExamples[0].href) : "—"]),
      ...(group.otherMarketCount ? [[t(`Other markets (${number(group.otherMarketCount)})`, `其他市场（${number(group.otherMarketCount)}）`), "—", "—", money(group.currency, group.otherMarketsChangeMinor, true), "—"]] : []),
    ]);
    const channels = chinese ? { meta: "Meta", store: "Shopify", partner: "合作伙伴 / 推荐", direct: "直接 / 邮件", mixed: "多个来源", other: "未归属" } : channelLabels;
    table(t("New European accounts", "欧洲新增客户"), [t("Country", "国家"), current, prior, delta, t("Largest recorded source", "最大已记录来源")], report.leadChanges.map(row => {
      const source = Object.entries(row.currentChannels).sort((a, b) => b[1] - a[1])[0];
      return [row.country, number(row.current), number(row.previous), row.change == null ? "—" : signed.format(row.change), source ? `${channels[source[0] as keyof typeof channels]} · ${number(source[1])}` : "—"];
    }));
    if (report.marketChanges.length > 4) coverage.push(t("Country tables show four currencies. Other currency totals are included in the scorecard where available.", "国家明细展示四个币种。其他可用币种总额列于概览。"));
    coverage.push(t(`Geography uses recorded customer country. Unmapped current orders ${number(report.current.unattributedOrders)} (${values(report.current.unattributedValue)}). Prior ${number(report.previous.unattributedOrders)} (${values(report.previous.unattributedValue)}).`, `市场归属以客户记录中的国家为准。未归属订单：本期 ${number(report.current.unattributedOrders)}（${values(report.current.unattributedValue)}），上期 ${number(report.previous.unattributedOrders)}（${values(report.previous.unattributedValue)}）。`));
  }

  const sourceNames: Record<string, string> = {
    companies: t("customer accounts", "客户档案"), orders: t("purchase orders", "采购订单"), members: t("team roster", "团队名单"),
    ownQuotations: t("owner’s quotations", "所有者的报价"), savedFollowups: t("follow-up dates", "跟进日期"),
    savedConversationMetadata: t("linked CRM email activity", "关联 CRM 邮件活动"), orderCustomerGeography: t("order customer country", "订单客户所在国家"),
    inventory: t("ERP inventory", "ERP 库存"), manualStock: t("manual stock", "手工库存"), productCatalog: t("product catalog", "产品目录"),
    quotationOutcomeEvents: t("quotation outcome events", "报价结果事件"), sharedQuoteExpiries: t("shared quote expiries", "已分享报价的过期记录"),
  };
  const affected = (status: "partial" | "disabled" | "unavailable") => [...new Set(Object.entries(evidence.sources)
    .filter(([, source]) => source.status === status).map(([name]) => sourceNames[name]).filter(Boolean))].join(chinese ? "、" : ", ");
  const incomplete = affected("partial");
  const inaccessible = [affected("disabled"), affected("unavailable")].filter(Boolean).join(chinese ? "、" : ", ");
  if (incomplete) coverage.push(t(`Partial records for ${incomplete}.`, `部分记录：${incomplete}。`));
  if (inaccessible) coverage.push(t(`Unavailable or restricted sources include ${inaccessible}.`, `不可用或受限的数据源包括 ${inaccessible}。`));
  return {
    summary,
    period: `${rangeLabel(evidence.period)}${evidence.comparison && report.kind !== "salesForecast" ? ` ${t("vs", "对比")} ${rangeLabel(evidence.comparison)}` : ""} · ${evidence.timezone}`,
    sections,
    ...(coverage.length ? { coverage: coverage.join(" ") } : {}),
  };
}

export function ownerHomeReportMarkdown(report: OwnerHomeReport, language: AppLanguage) {
  const escaped = (value: string) => value.replace(/[\\`*_{}\[\]<>|~]/g, "\\$&").replace(/\s*\n\s*/g, " ");
  const link = (text: string, href?: string) => href ? `[${escaped(text)}](<${href}>)` : escaped(text);
  const sections = report.sections.map(section => {
    const body = section.kind === "table" ? [
      `| ${section.columns.map(escaped).join(" | ")} |`, `| ${section.columns.map(() => "---").join(" | ")} |`,
      ...section.rows.map(row => `| ${row.map(cell => typeof cell === "string" ? escaped(cell) : link(cell.text, cell.href)).join(" | ")} |`),
    ].join("\n") : section.kind === "list" ? section.items.map((item, index) => `${section.ordered ? `${index + 1}.` : "-"} **${link(item.title, item.href)}** · ${escaped(item.detail)}`).join("\n")
      : section.kind === "metrics" ? section.items.map(item => `- **${escaped(item.label)}** · ${escaped(item.value)}${item.detail ? ` · ${escaped(item.detail)}` : ""}`).join("\n")
        : escaped(section.text);
    return `## ${escaped(section.title)}\n\n${body}`;
  });
  return [escaped(report.summary), report.period && escaped(report.period), ...sections,
    report.coverage && `**${language === "zh-CN" ? "数据范围" : "Data coverage"}** · ${escaped(report.coverage)}`].filter(Boolean).join("\n\n");
}
