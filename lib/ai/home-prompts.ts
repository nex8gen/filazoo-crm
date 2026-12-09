import { bdHomePrompts, homePrompts, ownerHomePrompts, type HomePrompt } from "../home-prompts.ts";

const responseGuidance: Record<HomePrompt["id"], string> = {
  campaign: "Read products and segments before personalizing the proposal. If no goal or product focus is specified, ask one focused question rather than guessing. After that, provide an audience rationale, three subject lines, a short draft and suggested timing. Missing segments do not prevent suggesting clearly labeled audience criteria. Campaign creation and scheduling use the guided Campaigns page at /email/campaigns; provide that link when ready. Never claim a campaign was saved, scheduled or sent.",
  followups: "Read companies and tasks. Compare account.next_followup_at and task due_at with the current Asia/Shanghai date; prioritize overdue first and then upcoming. Respect current-user assignment and accessible-record scope. A due date is evidence of a planned follow-up, not proof of customer silence or a lost sale. Give up to five concrete record-based next actions with dates and links.",
  orders: "Read orders, including each saved document for status, dates and currency. Resolve company names from verified companies when needed. Clearly distinguish draft and cancelled orders from confirmed orders and report only supported outstanding work; an order alone does not prove an unpaid invoice or shipment delay. Use the saved total_minor in the document currency. Link to /purchase-orders/{id}.",
  invoices: "Read invoices and their document due dates and currency. Overdue requires status issued, a due date before today in Asia/Shanghai and positive remaining balance (total_minor minus paid_minor); exclude draft, void and fully paid records. An invoice due today is not overdue. Keep currencies separate, calculate calendar days overdue, and label absent due dates or balances as unknown. Link to /invoices/{id}. If none qualify, state that no overdue invoices were found in the reviewed records and summarize exclusions in one sentence; do not enumerate every excluded draft or test record. Otherwise show up to five overdue invoices with balances, due dates and next steps. Do not create invoices or send reminders.",
  reply: "Use the selected customer or email only if uniquely identified; on Home with no selected conversation, ask one short question: Which customer or email conversation should I use? Avoid an introductory explanation, a list of ways to provide the customer, or a generic placeholder draft. Once identified, read the actual accessible inbound email and relevant history before drafting. Do not choose a random recent customer. Write a short natural reply with no invented facts. Chat may show the draft text; Agent may prepare an email draft for review. Sending is not authorized.",
  quotations: "Read quotations, not invoices or legacy product catalogs. Use saved quote_status and quote_document; resolve company names as needed. Treat shared quotations as candidates for follow-up; separate drafts, accepted, expired and declined records. Check customer messages before claiming there has been no reply. Do not infer revenue loss, acceptance or expiry from age alone. Link to /company-quotations/{id}.",
  day: "Read tasks assigned to the signed-in user. Use saved status, priority and due_at to order overdue and due-today work in Asia/Shanghai. Exclude completed/cancelled work, list undated tasks separately, and never invent a duration or calendar availability. Link to /tasks. This request authorizes a suggested plan only, not task creation or completion.",
  stock: "Read products and inventory. Match actual parent/variant SKUs and check inventory status and snapshot timestamps. A product's stock_status is a saved label, not a verified quantity. Do not invent a low-stock threshold, treat a missing snapshot as zero stock, or promise current availability from stale data. Label missing or stale inventory honestly. Link to /products/{sku}; do not sync or modify products.",
};

function normalize(value: string) {
  return value.trim().toLowerCase().replace(/[‘’]/gu, "'").replace(/[?.!？。！]+$/u, "").replace(/\s+/g, " ");
}

/** Match only explicitly submitted owner starters. The caller must verify workspace ownership separately. */
export function matchOwnerHomePrompt(userText: string) {
  const request = normalize(userText);
  return ownerHomePrompts.find(({ prompt, label, labelZh }) => [prompt, label, labelZh].some(text => normalize(text) === request));
}

export function matchBdHomePrompt(userText: string) {
  const request = normalize(userText);
  return bdHomePrompts.find(({ prompt, label, labelZh }) => [prompt, label, labelZh].some(text => normalize(text) === request));
}

/** Only the latest explicit user request selects guidance, never page or record text. */
export function homePromptResponseInstruction(userText: string) {
  const request = normalize(userText);
  const starter = homePrompts.find(item => normalize(item.prompt) === request || normalize(item.label) === request);
  if (!starter) return "";
  return `\n\nHOME_PROMPT_RESPONSE_GUIDANCE (server-defined guidance for this request):\n${responseGuidance[starter.id]}\nUse permission-scoped CRM lookups, not homepage prompt cards or dashboard totals as evidence. Read query is a literal record name/reference, not a natural-language question; omit it for an initial list. Inspect coverage and nextOffset; paginate when useful within lookup limits. If coverage is incomplete, label findings as the records reviewed and never claim a workspace-wide total or an exhaustive top-priority list. Describe coverage in plain language without exposing technical field names. Say when access, missing records or unavailable data prevents an answer; empty results are not a provider failure. Do not fabricate example customers or amounts. Give concise findings and practical next steps. Use Markdown links such as [order reference](/purchase-orders/verified-id) with real saved IDs, not bare parenthesized paths. Keep currencies separate and use Asia/Shanghai dates. Honor the selected Chat/Agent mode and all existing action permissions; recommendations do not authorize changes or sending.`;
}
