import "server-only";
import { createHash } from "node:crypto";
import type { WorkspaceViewer } from "../auth";
import { createSupabaseAdmin } from "../supabase/admin";
import { getViewerMailboxes } from "../data/mailboxes";
import { getAssignedEmailContacts } from "../data/email-access";
import { conversationMemory, conversationScope, historyCutoff, historyProject, type ConversationInput, type HistoryReference, type HistoryMessage, type HistoryMessageAttachments } from "./chat-history";
import type { AiUsage } from "./chat-usage";
import type { AgentActionResult } from "./agent-actions";
import type { EmailInboxBackendData } from "../email-inbox";
import { assignedAiCustomerIds } from "./customer-access.ts";
import type { AppLanguage } from "../app-language";
import { conversationTitle } from "./conversation-title";

export class HistoryError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export type ConversationRow = {
  id: string; user_id: string; owner_role: string; access_key: string; mode: ConversationInput["mode"]; pathname: string;
  page_context: NonNullable<ConversationInput["pageContext"]>; scope: string; title: string;
  project_id?: string | null;
  pinned: boolean; archived: boolean; version: number; summary: string; created_at: string; updated_at: string; active_request: string | null;
};
export const presentConversation = (row: ConversationRow) => {
  const projectId = row.project_id ?? (row.scope && historyProject(row.scope));
  return { id: row.id, mode: row.mode, pathname: row.pathname, pageContext: row.page_context, ...(projectId ? { projectId } : {}), title: row.title, pinned: row.pinned, archived: row.archived, version: row.version, summary: row.summary, created_at: row.created_at, updated_at: row.updated_at, pending: Boolean(row.active_request), ...(row.active_request ? { pendingRequestId: row.active_request } : {}) };
};

// Histories can include emails discovered by an agent away from an open record.
// Changed mailbox grants or sales assignments invalidate the whole transcript.
export async function conversationAccessKey(viewer: WorkspaceViewer) {
  const [mailboxes, assigned, customerIds] = await Promise.all([getViewerMailboxes(viewer.id, true), getAssignedEmailContacts(viewer.role === "admin" ? viewer : { ...viewer, role: "bd_manager" }), viewer.role === "admin" ? null : assignedAiCustomerIds(viewer, createSupabaseAdmin())]);
  const mailboxScope = mailboxes.map((m) => ({ id: m.id, type: m.type, userId: m.userId, isActive: m.isActive, email: m.email })).sort((a, b) => a.id.localeCompare(b.id));
  const assignments = [...(assigned?.entries() ?? [])].sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(["assigned-customers-v2", viewer.id, viewer.role, mailboxScope, assignments, customerIds?.sort() ?? null])).digest("hex");
}

export type ConversationAccessContext = { emailInboxes: Map<string, Promise<EmailInboxBackendData>> };
export async function assertConversationAccess(input: ConversationInput, viewer: WorkspaceViewer, accessContext?: ConversationAccessContext) {
  const context = input.pageContext ?? {};
  const companyId = context.companyId || /^\/companies\/([a-f0-9-]{36})(?:\/|$)/i.exec(input.pathname)?.[1];
  const invoiceId = context.invoiceId || /^\/invoices\/([a-f0-9-]{36})(?:\/|$)/i.exec(input.pathname)?.[1];
  if (input.mode === "customer" && (!companyId || input.pathname !== `/companies/${companyId}`)) throw new HistoryError("Choose a customer for this conversation.", 400);
  // History needs an access check, not the customer's entire activity, invoice
  // payment history, product images and member avatars.
  const checks: Promise<unknown>[] = [];
  if (companyId) checks.push((async () => {
    const db = createSupabaseAdmin();
    const { data, error } = await db.from("companies").select("id").eq("id", companyId).maybeSingle();
    if (error) throw new HistoryError("Unable to verify customer access.", 503);
    if (!data) throw new HistoryError("This customer is no longer available.", 404);
    if (viewer.role !== "admin") {
      const assignment = await db.from("pipeline").select("company_id").eq("company_id", companyId).eq("owner_id", viewer.id).maybeSingle();
      if (assignment.error) throw new HistoryError("Unable to verify customer assignment.", 503);
      if (!assignment.data) throw new HistoryError("This customer is no longer available.", 404);
    }
  })());
  if (invoiceId) checks.push((async () => {
    const db = createSupabaseAdmin();
    const { data, error } = await db.from("invoices").select("id,company_id").eq("id", invoiceId).maybeSingle();
    if (error) throw new HistoryError("Unable to verify invoice access.", 503);
    if (!data) throw new HistoryError("This invoice is no longer available.", 404);
    if (viewer.role !== "admin") {
      const assignment = await db.from("pipeline").select("company_id").eq("company_id", data.company_id).eq("owner_id", viewer.id).maybeSingle();
      if (assignment.error) throw new HistoryError("Unable to verify customer assignment.", 503);
      if (!assignment.data) throw new HistoryError("This invoice is no longer available.", 404);
    }
  })());
  // Keep mailbox and messenger authorization identical to the agent's loaders,
  // but don't import their large dependency trees for ordinary chats.
  if (context.emailId) checks.push(import("./agent-records").then(({ loadAgentEmails }) => loadAgentEmails(viewer, context.emailId, undefined, context.mailboxId, true, accessContext?.emailInboxes)));
  if (context.conversationId) checks.push(import("./agent-page-records").then(({ loadAgentConversation }) => loadAgentConversation(context.conversationId!, viewer)));
  if (context.flowId) checks.push(import("./agent-page-records").then(({ loadAgentFlow }) => loadAgentFlow(context.flowId!, viewer)));
  await Promise.all(checks);
}

export async function conversationDetail(row: ConversationRow, viewer: WorkspaceViewer, before?: number) {
  const page = await conversationMessages(row.id, 40, before);
  const ids = page.messages.flatMap(message => message.actions?.map(action => action.id) ?? []);
  return { conversation: presentConversation(row), ...page, actionResults: await conversationActions(row.id, viewer, ids) };
}

export async function ownedConversation(id: string, viewer: WorkspaceViewer) {
  const accessKey = await conversationAccessKey(viewer);
  const db = createSupabaseAdmin();
  const read = () => db.from("ai_conversations").select("*").eq("id", id).eq("user_id", viewer.id).eq("owner_role", viewer.role).eq("access_key", accessKey).gt("created_at", historyCutoff()).maybeSingle();
  const { data, error } = await read();
  if (error) throw new HistoryError("Unable to load saved conversations. Check the AI history migration.", 503);
  if (!data) throw new HistoryError("Conversation unavailable for your current account and role.", 404);
  const row = data as ConversationRow;
  await assertConversationAccess({ mode: row.mode, pathname: row.pathname, pageContext: row.page_context }, viewer);
  // Both reply routes have a two-minute execution limit. Release a dead
  // invocation's exact lock after a grace period, never a newer request.
  const stale = Date.now() - 3 * 60_000;
  if (row.active_request && Date.parse(row.updated_at) <= stale) {
    const turn = await db.from("ai_chat_turns").select("request_id")
      .eq("request_id", row.active_request).eq("conversation_id", row.id).eq("status", "pending")
      .lt("created_at", new Date(stale).toISOString()).maybeSingle();
    if (!turn.error && turn.data) {
      const released = await db.rpc("fail_ai_chat_turn", { p_user_id: viewer.id, p_conversation_id: row.id, p_request_id: row.active_request });
      if (!released.error) {
        const latest = await read();
        if (!latest.error && latest.data) return latest.data as ConversationRow;
      }
    }
  }
  return row;
}

type MessageRow = { id: string; turn: number; role: "user" | "assistant"; content: string; metadata: Record<string, unknown> };
export async function conversationMessages(id: string, limit = 40, before?: number) {
  let query = createSupabaseAdmin().from("ai_chat_messages").select("id,turn,role,content,metadata").eq("conversation_id", id).order("turn", { ascending: false }).order("role", { ascending: true }).limit(limit + 2);
  if (before !== undefined) query = query.lt("turn", before);
  const { data, error } = await query;
  if (error) throw new HistoryError("Unable to read saved messages.", 503);
  const rows = (data ?? []) as MessageRow[];
  const visible = rows.slice(0, limit).reverse();
  const messages = visible.map(({ id: messageId, role, content, metadata }) => ({ ...metadata, id: messageId, role, content })) as HistoryMessage[];
  return { messages, hasMore: rows.length > limit, before: visible[0]?.turn };
}

function messageAttachments(messageId: string, value: unknown): HistoryMessageAttachments[] {
  if (!Array.isArray(value)) return [];
  const names = value.filter((name): name is string => typeof name === "string" && name.length > 0);
  return names.length ? [{ messageId, names }] : [];
}

export async function conversationAttachments(id: string, page: Awaited<ReturnType<typeof conversationMessages>>) {
  const recent = page.messages.flatMap(message => message.role === "user" ? messageAttachments(message.id, message.attachmentNames) : []);
  if (!page.hasMore || page.before === undefined) return recent;

  const db = createSupabaseAdmin();
  const older: HistoryMessageAttachments[] = [];
  let afterTurn = 0;
  let remaining = Infinity;
  do {
    const { data, error, count } = await db.from("ai_chat_messages")
      .select("id,turn,names:metadata->attachmentNames", afterTurn === 0 ? { count: "exact" } : undefined)
      .eq("conversation_id", id)
      .eq("role", "user")
      .not("metadata->attachmentNames->0", "is", null)
      .gt("turn", afterTurn)
      .lt("turn", page.before)
      .order("turn")
      .limit(200);
    if (error) throw new HistoryError("Unable to read conversation files.", 503);
    if (!data?.length) break;
    for (const message of data) older.push(...messageAttachments(message.id, message.names));
    afterTurn = data[data.length - 1].turn;
    remaining = (count ?? remaining) - data.length;
  } while (remaining > 0);

  return [...older, ...recent];
}

export async function conversationActions(id: string, viewer: WorkspaceViewer, messageIds?: string[]) {
  // Fetch only actions displayed on this transcript page. Results never come from
  // client state and reopening history cannot approve or execute an old proposal.
  const db = createSupabaseAdmin();
  let query = db.from("workspace_agent_actions").select("id,status,result,expires_at,approval,finished_at").eq("conversation_id", id).eq("user_id", viewer.id);
  if (messageIds) { if (!messageIds.length) return {}; query = query.in("id", messageIds); }
  const { data, error } = await query.limit(400);
  if (error) throw new HistoryError("Unable to read saved action results.", 503);
  return Object.fromEntries((data ?? []).filter((row) => row.status !== "pending" || Date.parse(row.expires_at) <= Date.now()).map((row) => [row.id, {
    ...row.result, status: row.status === "pending" ? "expired" : row.status, approval: row.approval, finishedAt: row.finished_at,
    ...(row.status === "declined" ? { success: "Action declined. Nothing was changed." } : {}),
    ...(row.status === "pending" ? { error: "This proposal expired. Ask the agent to prepare it again." } : {}),
  }])) as Record<string, AgentActionResult>;
}

export async function beginSavedTurn(reference: HistoryReference, input: ConversationInput, viewer: WorkspaceViewer) {
  const row = await ownedConversation(reference.conversationId, viewer);
  if ((row.project_id ?? undefined) !== reference.projectId || row.scope !== conversationScope({ ...input, projectId: reference.projectId })) {
    throw new HistoryError("This history belongs to another page, record or AI mode. Open its original page to continue.");
  }
  const db = createSupabaseAdmin();
  const { data, error } = await db.rpc("begin_ai_chat_turn", { p_user_id: viewer.id, p_conversation_id: row.id, p_request_id: reference.requestId, p_version: reference.version });
  if (error) throw new HistoryError(error.code === "P0001" ? error.message : "Unable to start a saved conversation.");
  if (data?.response) {
    const replay = data.response.history
      ? { ...data.response, history: { ...data.response.history, title: row.title } }
      : data.response;
    return { row, replay, messages: [] as HistoryMessage[], completedActionIds: [] as string[] };
  }
  try {
    const { messages } = await conversationMessages(row.id, 10);
    const { data: actions, error: actionError } = await db.from("workspace_agent_actions").select("id,status,action,expires_at").eq("user_id", viewer.id).eq("conversation_id", row.id).in("status", ["pending", "completed", "failed", "running"]).order("created_at", { ascending: false }).limit(20);
    if (actionError) throw new Error("Unable to load saved agent results.");
    return { row, replay: undefined, messages, completedActionIds: (actions ?? []).filter((a) => a.status !== "pending").map((a) => a.id as string), pendingInvoices: (actions ?? []).filter((a) => a.status === "pending" && Date.parse(a.expires_at) > Date.now()).slice(0, 5) };
  } catch (error) { await failSavedTurn(reference, viewer); throw error; }
}

export async function finishSavedTurn(reference: HistoryReference, viewer: WorkspaceViewer, prior: Awaited<ReturnType<typeof beginSavedTurn>>, userMessage: { content: string; images?: { name: string }[]; files?: { name: string }[] }, response: { output: string; [key: string]: unknown }, language?: AppLanguage, generatedTitle?: string) {
  const summary = conversationMemory([...prior.messages, { role: "user", content: userMessage.content }, { role: "assistant", content: response.output }], prior.row.summary).summary;
  const attachmentNames = [...(userMessage.images ?? []), ...(userMessage.files ?? [])].map(file => file.name);
  const title = prior.row.version === 0 && prior.row.title === "New conversation"
    ? generatedTitle ?? conversationTitle(userMessage.content, { language, hasAttachments: attachmentNames.length > 0, pathname: prior.row.pathname })
    : prior.row.title;
  const saved = { ...response, history: { conversationId: reference.conversationId, version: prior.row.version + 1, summary, title } };
  const args = { p_user_id: viewer.id, p_conversation_id: reference.conversationId, p_request_id: reference.requestId, p_user_message: { content: userMessage.content, attachmentNames }, p_response: saved, p_summary: summary };
  // Completion is idempotent. One retry handles a lost response after commit.
  let result = await createSupabaseAdmin().rpc("finish_ai_chat_turn", args);
  if (result.error) result = await createSupabaseAdmin().rpc("finish_ai_chat_turn", args);
  if (result.error) throw new HistoryError("The reply could not be saved. Reload history before retrying; agent actions may already be prepared.", 503);
  return saved;
}

export async function failSavedTurn(reference: HistoryReference, viewer: WorkspaceViewer) {
  const { error } = await createSupabaseAdmin().rpc("fail_ai_chat_turn", { p_user_id: viewer.id, p_conversation_id: reference.conversationId, p_request_id: reference.requestId });
  if (error) console.error("Unable to release saved conversation", error.code);
}

export async function saveChatUsage(reference: HistoryReference, viewer: WorkspaceViewer, usage: AiUsage[]) {
  if (!usage.length) return;
  const { error } = await createSupabaseAdmin().from("ai_usage_events").upsert(usage.map((call, index) => ({ user_id: viewer.id, conversation_id: reference.conversationId, request_id: reference.requestId, call_index: index, provider: call.provider, model: call.model, input_tokens: call.inputTokens, output_tokens: call.outputTokens, total_tokens: call.totalTokens, estimated_cost_usd: call.estimatedCostUsd, success: call.success })), { onConflict: "request_id,call_index", ignoreDuplicates: true });
  if (error) console.error("Unable to save AI usage", error.code);
}
