import type { AppLanguage } from "../app-language.ts";
import type { readBdHomeEvidence } from "./bd-home-evidence.ts";
import type { OwnerHomeReport, OwnerHomeReportSection } from "./owner-home-report.ts";
import { assistantHref } from "./response-markdown.ts";

type Evidence = Awaited<ReturnType<typeof readBdHomeEvidence>>;
type Table = Extract<OwnerHomeReportSection, { kind: "table" }>;
type List = Extract<OwnerHomeReportSection, { kind: "list" }>;
type Metric = Extract<OwnerHomeReportSection, { kind: "metrics" }>["items"][number];

export function presentBdHomeReport(evidence: Evidence, language: AppLanguage): OwnerHomeReport {
  const t = (en: string, zh: string) => language === "zh-CN" ? zh : en;
  const locale = t("en-GB", "zh-CN");
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: evidence.timezone });
  const time = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: evidence.timezone });
  const dayOnly = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  const fmtNumber = new Intl.NumberFormat(locale);
  const fmtMoney = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const blank = "—";
  const label = (value?: string | null) => value?.replace(/\s+/gu, " ").trim().slice(0, 180) || blank;
  const date = (value?: string | null, clock = false) => value && Number.isFinite(Date.parse(value)) ? (value.includes("T") ? (clock ? time : day) : dayOnly).format(new Date(value)) : blank;
  const number = (value?: number | null) => value != null ? fmtNumber.format(value) : blank;
  const money = (value: { currency: string; minor: number } | null) => value && Number.isFinite(value.minor) ? `${value.currency} ${fmtMoney.format(value.minor / 100)}` : blank;
  const verifiedHref = (href?: string) => href?.startsWith("/") && assistantHref(href) === href ? href : undefined;
  const link = (name: string, href?: string) => {
    const dest = verifiedHref(href);
    return dest ? { text: label(name), href: dest } : label(name);
  };

  const sections: OwnerHomeReportSection[] = [];
  const table = (title: string, columns: Table["columns"], rows: Table["rows"]) => {
    if (rows.length) sections.push({ kind: "table", title, columns, rows: rows.slice(0, 6) });
  };
  const list = (title: string, items: List["items"], ordered = false) => {
    if (items.length) sections.push({ kind: "list", title, items: items.slice(0, 6).map(item => ({ title: label(item.title), detail: item.detail, href: verifiedHref(item.href) })), ordered });
  };
  const note = (title: string, text: string) => { sections.push({ kind: "text", title, text }); };
  const metrics = (title: string, items: Array<{ label: string; value: number | null }>) => {
    const available: Metric[] = items.flatMap(item => item.value == null ? [] : [{ label: item.label, value: number(item.value) }]);
    if (available.length) sections.push({ kind: "metrics", title, items: available });
  };
  const customer = t("Customer", "客户");
  const next = t("Next step", "下一步");
  const status = t("Saved status", "已保存状态");
  const subject = t("Subject", "主题");
  const quotation = t("Quotation", "报价");
  const coverage: string[] = [t("This report covers customers currently assigned to you.", "本报告仅涵盖当前分配给您的客户。")];
  const q = "kind" in evidence ? evidence : evidence.report;
  const empty = t("The available records did not verify an answer.", "可用记录尚无法确认答案。");
  let summary = empty;

  switch (q.kind) {
    case "todayFollowups": {
      const first = q.items[0];
      summary = first ? t(`Start with ${label(first.companyName)}. The next saved follow-up is due ${date(first.dueAt)}.`, `优先跟进 ${label(first.companyName)}，其记录中的跟进截止日期为 ${date(first.dueAt)}。`)
        : q.overdue === 0 && q.dueToday === 0 ? t("No overdue or due-today follow-ups surfaced in the records checked.", "核查的记录中没有逾期或今日到期的跟进。") : empty;
      metrics(t("Customers with follow-ups due", "待跟进客户"), [{ label: t("Overdue", "已逾期"), value: q.overdue }, { label: t("Due today", "今日到期"), value: q.dueToday }]);
      list(t("Follow-up order", "跟进顺序"), q.items.map(item => ({ title: item.companyName, href: item.taskHref ?? item.href,
        detail: `${date(item.dueAt)} · ${item.source === "task" ? label(item.title) : t("Saved pipeline reminder", "销售流程提醒")}. ${item.taskHref
          ? t("Review the task and confirm the next agreed step.", "查看任务，确认双方约定的下一步。")
          : t("Open the customer record and confirm the next agreed step.", "打开客户记录，确认双方约定的下一步。")}`,
      })), true);
      coverage.push(t("Based on due dates in customer reminders and open assigned tasks.", "依据客户跟进提醒及未完成的已分配任务的截止日期。"));
      break;
    }
    case "repeatQuoteViews":
      summary = t("Buyer quote views aren’t tracked. Recent shares can help you choose which quotes to check in on.", "系统未记录买家查看报价的次数。可参考近期分享记录，决定跟进哪些报价。");
      metrics(t("Recorded sharing", "已记录的分享"), [{ label: t("Recently shared quotations", "近期分享的报价"), value: q.recentlySharedCount }]);
      table(t("Recent shares", "近期分享记录"), [customer, quotation, t("Marked shared", "标记分享日期"), status, t("Valid until", "有效期至"), t("Quoted value", "报价金额")],
        q.recentlyShared.map(row => [link(row.account.name, row.account.href), link(row.reference, row.href), date(row.sharedAt), quoteStatus(row.status), date(row.validUntil), money(row.value)]));
      if (q.recentlyShared.length) note(next, t("For an open quote, confirm receipt and ask when the buyer plans to make a decision.", "对于仍有效的报价，可确认买家是否收到，并询问预计决策时间。"));
      coverage.push(t("Share dates come from staff marking a quote as shared.", "分享日期来自员工将报价标记为已分享的记录。"));
      break;
    case "urgentReplies": {
      const first = q.items[0];
      summary = first?.urgency === "subject" ? t(`${label(first.companyName)} is first in the queue because the subject signals urgency. Open the thread to verify the deadline.`, `${label(first.companyName)} 的邮件主题含有紧急信号，建议优先查看并核实截止时间。`)
        : first ? t(`Check the unanswered message from ${label(first.companyName)} first. It was flagged for attention.`, `建议优先查看 ${label(first.companyName)} 的待回复邮件。`)
          : q.waiting === 0 ? t("No unanswered inbound messages surfaced in the threads checked.", "核查的会话中未发现待回复的客户来信。")
            : q.waiting ? t("Some replies are pending. None met the urgency signals in the reviewed threads.", "部分邮件尚待回复，核查的会话中未发现符合紧急信号的邮件。") : empty;
      metrics(t("Reply queue", "待回复队列"), [{ label: t("Waiting for a reply", "等待回复"), value: q.waiting }, { label: t("Waiting 24 hours or more", "已等待至少 24 小时"), value: q.over24Hours }]);
      table(t("Check these threads first", "优先核查的会话"), [customer, subject, t("Received", "接收时间"), t("Why flagged", "提醒原因")], q.items.map(row => [link(row.companyName, row.href), label(row.subject), date(row.receivedAt, true),
        row.urgency === "subject" ? t("Urgency in subject", "主题含紧急信号") : row.urgency === "starred" ? t("Starred in mailbox", "邮箱已加星标") : t(`${number(row.waitingHours)} hours waiting`, `已等待 ${number(row.waitingHours)} 小时`)]));
      if (first) note(next, first.urgency === "subject" ? t("Confirm the deadline in the thread. If you need time to resolve the request, acknowledge it and give a time for the next update.", "先在会话中确认截止时间。如果需要更多时间处理，先确认已收到，并告知下次更新时间。")
        : t("Open the thread and address the buyer’s latest request first. If it’s still pending, tell them when you’ll have an update.", "打开会话，先处理买家最新的需求。如果仍在处理，请告知预计更新时间。"));
      coverage.push(t("Urgency is screened from verified threads using the subject, mailbox flags and reply age.", "基于已核实会话的邮件主题、邮箱标记和等待时长筛查紧急程度。"));
      break;
    }
    case "dormantReturns":
      summary = q.returned ? t(`${number(q.returned)} customers sent a new message after a gap of at least 60 days in recorded email activity.`, `${number(q.returned)} 位客户在邮件活动间隔至少 60 天后再次来信。`)
        : q.returned === 0 ? t("No returns after a 60-day email gap were found in the threads checked.", "核查的会话中未发现间隔至少 60 天后再次来信的客户。") : empty;
      table(t("Customers who wrote again", "再次来信的客户"), [customer, t("Previous activity", "上次联系"), t("New inbound", "本次来信"), t("Days between", "间隔天数"), subject],
        q.items.map(row => [link(row.companyName, row.href), date(row.previousActivityAt), date(row.latestInboundAt), number(row.inactiveDays), label(row.subject)]));
      if (q.items.length) note(next, t("Read the new message and check whether the customer wants to restart an earlier discussion.", "阅读新来信，确认客户是否希望继续此前的沟通。"));
      break;
    case "deliveryRisk": {
      const high = q.orders.find(row => row.risk !== "dueSoon");
      summary = high ? t(`Check ${label(high.reference)} first. ${deliveryReason(high.risk)}.`, `优先核查 ${label(high.reference)}，${deliveryReason(high.risk)}。`)
        : q.orders.length ? t("Check the deliveries due soon. No delivery exception or missed promise surfaced in the orders reviewed.", "请核查即将到期的交付，已查订单中未发现交付异常或逾期承诺。")
          : q.counts ? t("No delivery exception or upcoming promise surfaced in the orders checked.", "核查的订单中未发现交付异常或即将到期的承诺。") : empty;
      if (q.counts) metrics(t("Delivery checks", "交付核查"), [
        { label: t("Shipment exceptions", "运输异常"), value: q.counts.shipmentException }, { label: t("ETA after promise", "预计晚于承诺"), value: q.counts.estimateAfterPromise },
        { label: t("Promise passed", "已过承诺日期"), value: q.counts.pastPromise }, { label: t("Due soon", "即将到期"), value: q.counts.dueSoon },
        { label: t("No promise date saved", "未记录承诺日期"), value: q.counts.missingPromise },
      ]);
      table(t("Deliveries to verify", "待核查的交付"), [t("Order", "订单"), customer, t("Promised", "承诺日期"), t("Shipment ETA", "预计送达"), t("Reason to check", "核查原因")],
        q.orders.map(row => [link(row.reference, row.href), link(row.account.name, row.account.href), date(row.promisedDate), date(row.expectedDelivery), [deliveryReason(row.risk),
          row.deliveryVerification === "partialDelivery" ? t("Partial delivery recorded", "已记录部分交付")
            : row.deliveryVerification === "unverified" ? t("Full delivery unverified", "尚未核实是否全部交付") : undefined,
        ].filter(Boolean).join(" · ")]));
      if (q.orders.length) note(next, t("Confirm the latest ETA with fulfillment before giving the customer a delivery date.", "先与履约团队确认最新预计送达时间，再向客户提供日期。"));
      break;
    }
    case "nextMeeting": {
      const first = q.items[0];
      summary = first ? t(`Prepare for ${label(first.companyName)}. The next meeting-related task is due ${date(first.dueAt, true)}.`, `建议为 ${label(first.companyName)} 做准备。下一项会议相关任务的截止时间为 ${date(first.dueAt, true)}。`)
        : t("No upcoming meeting task surfaced. Open the customer record for the meeting you want to prepare for.", "未找到即将到期的会议任务。请打开要准备会议的客户记录。");
      if (first) list(t("Meeting prep checklist", "会议准备清单"), [
        { title: t("Open the meeting task", "打开会议任务"), detail: `${label(first.title)} · ${date(first.dueAt, true)}`, href: first.taskHref },
        { title: t("Review the latest verified customer email", "查看最近核实的客户邮件"), detail: first.recentSubject ? `${label(first.recentSubject)} · ${date(first.recentMessageAt)}` : t("Check the customer record for the last discussion and any open requests.", "在客户记录中查看上次沟通及尚未处理的需求。"), href: first.recentSubject ? first.emailHref : first.href },
        { title: t("Agree on the next decision", "明确会议要达成的决定"), detail: t("Bring the most recent facts. Confirm the buyer’s priorities and end with a named owner and deadline.", "带上最新的已核实信息，确认买家优先事项，并在会后明确负责人和截止时间。") },
      ], true);
      coverage.push(t("Meeting-related task dates are available. Calendar appointments are unavailable here.", "可查看会议相关任务的截止日期。此处无法读取日历会议。"));
      break;
    }
    case "dealWin": {
      summary = q.focus ? t(`${label(q.focus.account.name)} is the open opportunity identified in your records.`, `在您的记录中找到 ${label(q.focus.account.name)} 的进行中商机。`)
        : q.candidates.length ? t("Choose the opportunity you mean from the reviewed records to focus your next step.", "请从已核查的记录中选择要推进的商机，以确定下一步。")
          : q.candidateCount === 0 ? t("No open opportunity surfaced in the saved records checked.", "核查的已保存记录中未找到进行中的商机。") : empty;
      table(q.focus ? t("Deal evidence", "商机依据") : t("Choose a deal", "选择商机"), [customer, t("Stage", "阶段"), quotation, status, t("Saved value", "已保存金额"), t("Follow-up date", "跟进日期")],
        (q.focus ? [q.focus] : q.candidates).map(row => [link(row.account.name, row.account.href), stageLabel(row.stage), row.quotation ? link(row.quotation.reference, row.quotation.href) : blank, row.quotation ? quoteStatus(row.quotation.status) : blank,
          row.value ? `${money(row.value)} · ${row.valueSource === "quote" ? t("Quote", "报价") : t("Pipeline", "销售流程")}` : blank, date(row.followupAt)]));
      if (q.focus && q.nextStep) {
        const advice = {
          confirmDecision: t("Confirm who makes the purchase decision and the target decision date. Ask what would still prevent approval.", "确认采购决策人和目标决策日期，并询问还有哪些因素可能阻碍审批。"),
          refreshQuotation: t("Check whether the buyer still needs the original scope and timing before preparing updated terms.", "更新报价条款前，先确认买家是否仍需要原来的范围和交付时间。"),
          createOrder: t("Review the accepted terms and confirm the purchase order and delivery details with the buyer.", "核对已接受的条款，并与买家确认采购单和交付细节。"),
          confirmRequirements: t("Confirm the buyer’s quantity, delivery deadline and approval criteria before you propose terms.", "拟定条款前，先确认买家的数量、交付期限和审批标准。"),
        };
        note(next, advice[q.nextStep]);
      }
      break;
    }
    case "germanyInterest": {
      const first = q.topics[0];
      summary = first ? t(`${label(first.label)} appears for ${number(first.accountCount)} of your German accounts in the records reviewed.`, `核查的记录中，有 ${number(first.accountCount)} 位您负责的德国客户涉及 ${label(first.label)}。`)
        : q.accountsWithSignals === 0 ? t("No recurring interest signals surfaced in the German customer records checked.", "核查的德国客户记录中未发现明确的关注信号。") : empty;
      metrics(t("German accounts reviewed", "德国客户核查概况"), [{ label: t("Accounts in scope", "范围内客户"), value: q.germanAccounts }, { label: t("Accounts with a signal", "有关注信号的客户"), value: q.accountsWithSignals }]);
      const signal = { profileTag: t("Profile tag", "客户标签"), sharedQuote: t("Shared quotation", "已分享报价"), confirmedOrder: t("Confirmed order", "已确认订单") };
      table(t("Recorded topics and products", "已记录的主题与产品"), [t("Topic or product", "主题或产品"), t("Accounts", "客户数"), t("Evidence", "依据"), t("Example account", "客户示例")],
        q.topics.map(row => [label(row.label), number(row.accountCount), row.signals.map(key => signal[key]).join(" · ") || blank, row.accounts[0] ? link(row.accounts[0].companyName, row.accounts[0].href) : blank]));
      if (first) note(next, first.signals.some(key => key !== "profileTag")
        ? t("Start with a customer listed for the product. Ask whether it is still a priority and what they need next.", "先联系该产品对应的客户，询问这一产品是否仍是重点，以及下一步需要什么。")
        : t("Ask a customer with this saved interest whether it is still a priority.", "向有此关注标签的客户确认这是否仍是重点。"));
      coverage.push(t("Quote creation and order dates use the shown period. Saved profile tags may be older. Shared quotes record offers, and confirmed orders record purchases.", "报价创建日期和订单日期均在所示期间。客户标签可能早于该期间。已分享报价记录所推荐的产品，已确认订单记录采购。"));
      break;
    }
  }

  const sources = "coverage" in evidence ? evidence.coverage : evidence.sources;
  const sourceNames: Record<string, string> = {
    savedFollowups: t("follow-up reminders", "跟进提醒"), tasks: t("tasks", "任务"), conversations: t("email threads", "邮件会话"),
    companies: t("customer records", "客户记录"), profileTags: t("profile tags", "客户标签"), quotations: t("quotations", "报价"),
    shares: t("share history", "分享记录"), orders: t("purchase orders", "采购单"), pipeline: t("pipeline", "销售流程"),
  };
  function withStatus(status: "partial" | "unavailable" | "disabled") {
    return Object.entries(sources).flatMap(([key, source]) => source?.status === status && sourceNames[key] ? [sourceNames[key]] : []).join(t(", ", "、"));
  }
  const partial = withStatus("partial");
  const disabled = withStatus("disabled");
  const unavailable = withStatus("unavailable");
  if (partial) coverage.push(t(`Partial coverage for ${partial}.`, `${partial}仅完成部分核查。`));
  if (disabled) coverage.push(t(`Workspace AI settings exclude ${disabled}.`, `工作区 AI 设置限制了${disabled}。`));
  if (unavailable) coverage.push(t(`Unable to verify ${unavailable}.`, `无法核实${unavailable}。`));
  const range = evidence.period;
  const start = date("from" in range ? range.from : range.start);
  const end = date("to" in range ? range.to : range.end);
  const period = q.kind === "dealWin" ? t(`As of ${end}`, `截至 ${end}`) : start === end ? start : `${start} – ${end}`;
  return { summary, period, sections, coverage: coverage.join(" ") };

  function deliveryReason(risk: "shipmentException" | "estimateAfterPromise" | "pastPromise" | "dueSoon") {
    return {
      shipmentException: t("A shipment exception is recorded", "已记录运输异常"),
      estimateAfterPromise: t("The shipment estimate is after the promise date", "预计送达时间晚于承诺日期"),
      pastPromise: t("The promise date passed and delivery still needs verification", "已过承诺日期，仍需核实交付情况"),
      dueSoon: t("Delivery is due soon", "即将到达交付期限"),
    }[risk];
  }

  function quoteStatus(value: string) {
    const status: Record<string, string> = {
      draft: t("Draft", "草稿"), shared: t("Shared", "已分享"), accepted: t("Accepted", "已接受"), declined: t("Declined", "已拒绝"),
      expired: t("Expired", "已过期"), converted: t("Converted", "已转订单"), superseded: t("Superseded", "已被替代"),
    };
    return Object.hasOwn(status, value) ? status[value] : label(value);
  }

  function stageLabel(value: string | null) {
    if (value === "interested") return t("Interested", "有意向");
    if (value === "big_order") return t("Large order opportunity", "大额订单商机");
    return label(value);
  }
}
