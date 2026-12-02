/** Shared by the homepage suggestions, quick-prompt menu and assistant response guidance. */
export const homePrompts = [
  {
    id: "campaign", label: "Plan a campaign", icon: "megaphone",
    description: "Get an audience, email draft, and suggested timing.",
    prompt: "Help me plan an email campaign using our saved products and customer segments. Suggest a suitable audience, three subject lines, a short email draft, and timing. Ask one focused question if the campaign goal is missing. Keep this as a proposal for review; do not send or schedule anything.",
  },
  {
    id: "followups", label: "Prioritize follow-ups", icon: "calendar",
    description: "See which customers need your attention next.",
    prompt: "Review my accessible customer follow-up dates and assigned tasks. Identify overdue and upcoming follow-ups, explain why each needs attention, and suggest the next action with a link to the saved record. Use Asia/Shanghai for dates and state any limits in the records checked. Do not change anything.",
  },
  {
    id: "orders", label: "Review open orders", icon: "package",
    description: "Check order status and spot the next steps.",
    prompt: "Review my accessible purchase orders and highlight open orders that need attention. Show the saved order reference, customer, status, value with currency, and next action where available. Separate drafts and cancelled orders from confirmed orders. State any limits in the records checked and do not change anything.",
  },
  {
    id: "invoices", label: "Find overdue invoices", icon: "receipt",
    description: "Find unpaid balances that may need a reminder.",
    prompt: "Review my accessible invoices for overdue unpaid balances as of today in Asia/Shanghai. Show each invoice, customer, due date, days overdue, remaining balance with currency, and a suggested next step. Exclude draft, void, and fully paid invoices; distinguish missing due dates from overdue invoices. Do not send reminders or change anything.",
  },
  {
    id: "reply", label: "Draft a customer reply", icon: "mail",
    description: "Write a reply using the customer's actual conversation.",
    prompt: "Help me draft a customer email reply using their latest accessible message and relevant conversation history. First ask which customer or conversation to use if none is selected. Use saved facts and product details, avoid unverified prices or delivery promises, and prepare the reply for review without sending it.",
  },
  {
    id: "quotations", label: "Follow up on quotations", icon: "file",
    description: "Review quotations that may need a customer follow-up.",
    prompt: "Review my saved quotations and identify shared quotations that may need a follow-up. Show the customer, quotation date and status, value with currency where available, and a suggested next action. Separate drafts, accepted, expired, and declined quotations. Do not assume a customer has gone silent without checking their messages, and do not send or change anything.",
  },
  {
    id: "day", label: "Plan my day", icon: "list",
    description: "Turn your due tasks into a practical daily plan.",
    prompt: "Review my assigned tasks and make a practical plan for today in Asia/Shanghai. Prioritize overdue and due-today work using saved priority and due dates, exclude completed or cancelled tasks, and link to each task. Separate tasks with no due date and explain any coverage limits. Suggest the order of work without creating or completing tasks.",
  },
  {
    id: "stock", label: "Check product stock", icon: "boxes",
    description: "Check saved availability and inventory freshness.",
    prompt: "Review my accessible active products and saved inventory snapshots. Highlight low or unavailable stock only where supported by saved quantities or status, show the product SKU and variant where available, and report snapshot freshness. Distinguish saved product stock labels from verified inventory quantities. Do not start an inventory sync or promise availability, and state any coverage limits.",
  },
] as const;

export type HomePrompt = typeof homePrompts[number];

/** Workspace owners see these read-only questions on Home. */
export const ownerHomePrompts = [
  {
    id: "teamPerformance", label: "Who is falling behind?", labelZh: "谁的业绩正在落后？", icon: "list",
    description: "Compare the team's sales results over the last 30 days.", descriptionZh: "对比团队过去 30 天的销售业绩。",
    prompt: "Who is falling behind? Compare active sales teammates over the last 30 days with the preceding 30 days. Use confirmed sales and orders and account coverage where available. Show meaningful changes in a short table with the evidence and suggested coaching actions. Distinguish low activity from missing data and keep this read-only.",
  },
  {
    id: "keyAccounts", label: "Which key accounts need my help?", labelZh: "哪些大客户需要我介入？", icon: "calendar",
    description: "Find high-value accounts with a specific reason to intervene.", descriptionZh: "查找有明确介入理由的高价值客户。",
    prompt: "Which key accounts need my help? Review accessible customer, order, quotation and follow-up records. Identify high-value accounts with a documented risk or a meaningful opportunity that requires intervention. For each priority account, show its value and currency where verified, the reason and evidence, the current owner and a suggested next step. Keep this read-only.",
  },
  {
    id: "winningPlaybook", label: "Whose approach should we replicate?", labelZh: "谁的打法值得推广？", icon: "file",
    description: "Find sales practices we can test with the rest of the team.", descriptionZh: "寻找可在团队内试行的销售做法。",
    prompt: "Whose approach should we replicate? Compare recent confirmed outcomes across the team, then look for repeatable practices supported by accessible customer activity. Separate observed behavior from possible explanations and account for differences in sample size and account mix. Distill the supported practices into a small trial, with success measures. Keep this read-only.",
  },
  {
    id: "salesForecast", label: "Can we still hit this month’s target?", labelZh: "本月目标还能完成吗？", icon: "receipt",
    description: "Check confirmed sales against the target and remaining pace.", descriptionZh: "查看已确认销售额、目标差距和剩余所需进度。",
    prompt: "Can we still hit this month’s target? Compare month-to-date confirmed sales with a verified month-specific target in the same currency. Show actual sales, the gap, days remaining, required pace and a qualified outlook. If the target is missing, show verified actuals if available and ask me for the target amount and currency. Do not invent a target or probability. Keep this read-only.",
  },
  {
    id: "weeklyPriorities", label: "What should we change this week?", labelZh: "本周最该调整什么？", icon: "megaphone",
    description: "Turn the strongest CRM findings into three priorities.", descriptionZh: "将最重要的 CRM 发现转化为三项工作重点。",
    prompt: "What should we change this week? Review current sales trends, quotation or order bottlenecks and overdue customer follow-ups. Recommend up to three changes ranked by business impact and urgency. For each, show the strongest evidence, an accountable role, a timing suggestion and a measure of success. Keep this read-only.",
  },
  {
    id: "orderLoss", label: "Where are we losing orders?", labelZh: "哪里正在流失订单？", icon: "package",
    description: "Check where opportunities are lost or stalled.", descriptionZh: "查看商机在哪些环节流失或停滞。",
    prompt: "Where are we losing orders? Review accessible quotation, order and customer follow-up records. Separate documented losses or declines from cancellations, expired quotations and active opportunities that may be at risk. Show which stages, customers or products recur in the verified evidence, with supported amounts, record links and specific next steps. Keep this read-only.",
  },
  {
    id: "productBudget", label: "Which products deserve more budget?", labelZh: "哪些产品值得加预算？", icon: "boxes",
    description: "Compare demand and inventory evidence before recommending spend.", descriptionZh: "结合需求和库存证据提出预算建议。",
    prompt: "Which products deserve more budget? Compare products using confirmed order-line demand, accessible quotation or catalog activity, and inventory freshness where available. Use actual margin or campaign cost only when saved and verified. Rank credible candidates, identify supply or evidence gaps, and propose a limited test and success measure. Keep this read-only.",
  },
  {
    id: "europeGrowth", label: "Where is European growth coming from?", labelZh: "欧洲增长来自哪里？", icon: "mail",
    description: "Compare European markets using the CRM records available.", descriptionZh: "根据可用的 CRM 记录对比欧洲市场。",
    prompt: "Where is European growth coming from? Compare the last 30 days with the preceding 30 days using verified CRM customer countries, confirmed orders and new customers. Break down European changes by country and report channel or product only where supported. Keep currencies separate, flag incomplete geography, and give evidence-based next steps. Keep this read-only.",
  },
] as const;

export type OwnerHomePrompt = typeof ownerHomePrompts[number];

/** BD managers see these read-only questions about their assigned customers on Home. */
export const bdHomePrompts = [
  {
    id: "todayFollowups", role: "bd_manager", label: "Who should I follow up with today?", labelZh: "今天先跟进谁？", icon: "list",
    description: "Rank overdue and due-today follow-ups for your customers.", descriptionZh: "安排您负责客户的逾期和今日跟进优先级。",
    prompt: "Who should I follow up with today? Rank up to five of my currently assigned customers using overdue and due-today saved follow-ups and open tasks. Use recorded due dates and task priorities in the workspace time zone. Show the reason, due date, next action, and relevant CRM link. Keep this read-only.",
  },
  {
    id: "repeatQuoteViews", role: "bd_manager", label: "Who keeps viewing their quote?", labelZh: "谁正在反复查看报价？", icon: "file",
    description: "Check quote views and recent sharing activity.", descriptionZh: "查看报价访问与近期分享记录。",
    prompt: "Who keeps viewing their quote? Check verified repeat-view activity on quotes shared with my currently assigned customers in the last 30 days. Show the quote, latest view, and count if tracked. If view tracking is unavailable, say so and show recent verified shares, their saved statuses and an appropriate check-in for open quotes. Distinguish a share from a view. Keep this read-only.",
  },
  {
    id: "urgentReplies", role: "bd_manager", label: "Which messages need a reply now?", labelZh: "哪些消息必须马上回复？", icon: "mail",
    description: "Surface unanswered customer messages with a clear reason to reply.", descriptionZh: "找出仍待回复且有明确紧急原因的客户消息。",
    prompt: "Which messages need a reply now? Review the last 14 days of accessible conversations for my currently assigned customers. Find verified unanswered inbound messages and rank the strongest signals first, such as a time-sensitive subject, a starred message, or a long wait. Show when the message arrived, the subject, why it is a priority, a suggested reply point, and a CRM link. Keep this read-only. Do not send anything.",
  },
  {
    id: "dormantReturns", role: "bd_manager", label: "Which quiet customers came back?", labelZh: "哪些沉睡客户回来了？", icon: "calendar",
    description: "Find new customer activity after a quiet period.", descriptionZh: "发现沉寂一段时间后重新产生互动的客户。",
    prompt: "Which quiet customers came back? Look for a verified inbound message in the last 14 days after at least 60 days with no recorded email activity among my currently assigned customers. Show the last known activity before the gap, the return date and signal, and one relevant follow-up. Flag insufficient history. Keep this read-only.",
  },
  {
    id: "deliveryRisk", role: "bd_manager", label: "Which deliveries might be late?", labelZh: "哪些交付可能延期？", icon: "package",
    description: "Check delivery commitments against open-order status.", descriptionZh: "根据未完成订单的状态核对交付承诺。",
    prompt: "Which deliveries might be late? Review open confirmed orders for my currently assigned customers. Highlight overdue delivery commitments and deliveries due within seven days with a documented risk. Show the order, promised date, verified risk signal, and next checkpoint. Separate missing dates from verified risks and keep this read-only.",
  },
  {
    id: "nextMeeting", role: "bd_manager", label: "How should I prep for my next meeting?", labelZh: "下个会议要准备什么？", icon: "calendar",
    description: "Prepare a concise brief for your next recorded customer meeting.", descriptionZh: "为下一场已记录的客户会议准备简报。",
    prompt: "How should I prep for my next meeting? Find the next scheduled customer meeting in my tasks for the next seven days, linked to a currently assigned customer. Outline the recorded time, recent context when available, questions to ask, and an outcome to agree. If no meeting can be verified, ask which assigned customer or meeting to use. Keep this read-only.",
  },
  {
    id: "dealWin", role: "bd_manager", label: "How can I improve my chances on this deal?", labelZh: "怎样提高这单的胜率？", icon: "receipt",
    description: "Use deal evidence to plan the next move.", descriptionZh: "根据商机记录制定下一步行动。",
    prompt: "How can I improve my chances on this deal? Use a verified active opportunity for one of my currently assigned customers. Show evidence of buyer intent, the main blocker, the best next action, and questions that clarify the decision. If multiple deals could fit, ask me to select one and show a short list with links. Keep this read-only and give probability only if it is verified.",
  },
  {
    id: "germanyInterest", role: "bd_manager", label: "What are German customers interested in?", labelZh: "德国客户在关注什么？", icon: "boxes",
    description: "Identify product and buying signals in your German accounts.", descriptionZh: "查看您负责的德国客户关注的产品与采购信号。",
    prompt: "What are German customers interested in? Review the last 30 days of shared quotes and confirmed orders, plus saved profile interest tags, for my currently assigned customers in Germany. Show recurring products or topics, the evidence type and account count, and one practical next step. Distinguish recorded interests from order demand and state what the records cover. Keep this read-only.",
  },
] as const;

export type BdHomePrompt = typeof bdHomePrompts[number];
export type HomeReportPrompt = OwnerHomePrompt | BdHomePrompt;
export type PromptIconName = HomePrompt["icon"] | "repair";
