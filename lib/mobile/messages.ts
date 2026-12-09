import "server-only";
import { createHash } from "node:crypto";
import type { WorkspaceViewer } from "../auth";
import { PortalError } from "../data/customer-portal";
import { getInvoice } from "../data/invoices";
import { getMessengerInboxData, sendWebsiteGuestReply } from "../data/messenger";
import { env } from "../env";
import { sendMetaTextMessage } from "../meta-messenger";
import type { MessengerInboxData, MessengerThread } from "../messenger";
import { createSupabaseAdmin } from "../supabase/admin";
import { mobileMessageStatus } from "./message-summary";

const missing = (code?: string) => code === "42P01" || code === "PGRST205";
const chunkSize = 40;
type Connection = MessengerInboxData["connection"];

function senderMatchesThread(thread: MessengerThread, connection: Connection) {
  switch (thread.channel) {
    case "web": return thread.guestThreadId ? connection.webGuestConfigured : Boolean(thread.invoiceId && connection.webConfigured);
    case "facebook": return connection.facebookConfigured && thread.pageId === (env.TWILIO_FACEBOOK_FROM?.replace(/^messenger:/, "") || connection.pageId);
    case "whatsapp": return connection.whatsappConfigured && thread.pageId === connection.whatsappSender;
    case "instagram": return connection.instagramConfigured && thread.pageId === connection.instagramAccountId;
  }
}

export async function getMobileMessages(viewer: WorkspaceViewer, id?: string) {
  const data = await getMessengerInboxData(viewer);
  // Keep channel or account data private to the same scope as the source CRM.
  const threads = id ? data.threads.filter(thread => thread.id === id) : data.threads;
  const db = createSupabaseAdmin();
  const accounts = new Map<string, string>();
  const state = new Map<string, string | null>();
  const accountIds = [...new Set(threads.flatMap(thread => thread.companyId ? [thread.companyId] : []))];
  const ids = threads.map(thread => thread.id);
  let stateReady = true;
  await Promise.all([
    (async () => {
      for (let offset = 0; offset < accountIds.length; offset += chunkSize) {
        const query = viewer.role === "bd_manager"
          ? db.from("companies").select("id,name,pipeline!inner(owner_id)").eq("pipeline.owner_id", viewer.id)
          : db.from("companies").select("id,name");
        const result = await query.in("id", accountIds.slice(offset, offset + chunkSize)).throwOnError();
        for (const account of result.data ?? []) accounts.set(account.id, account.name);
      }
    })(),
    (async () => {
      for (let offset = 0; offset < ids.length; offset += chunkSize) {
        const { data: rows, error } = await db.from("mobile_message_thread_state").select("thread_id,resolved_through")
          .eq("workspace_id", viewer.workspaceId).in("thread_id", ids.slice(offset, offset + chunkSize));
        if (error) {
          if (!missing(error.code)) throw error;
          stateReady = false;
          return;
        }
        for (const row of rows ?? []) state.set(row.thread_id, row.resolved_through);
      }
    })(),
  ]);

  const { connection } = data;
  const conversations = threads.flatMap(thread => {
    const accountId = thread.companyId && accounts.has(thread.companyId) ? thread.companyId : null;
    if (thread.companyId && !accountId && viewer.role === "bd_manager") return [];
    const status = mobileMessageStatus(thread, state.get(thread.id));
    const canResolve = data.canReply && stateReady;
    const canReply = data.canReply && thread.replyWindowOpen && !status.resolved && senderMatchesThread(thread, connection)
      && (thread.channel === "web" || stateReady);
    return [{ thread, conversation: { id: thread.id, channel: thread.channel, contact: thread.customer, accountId,
      accountName: accountId ? accounts.get(accountId) ?? null : null, preview: thread.lastMessage.slice(0, 500), timestamp: thread.updatedAt,
      ...status, canResolve, canReply } }];
  });
  const channels = { web: connection.webConfigured || connection.webGuestConfigured, facebook: connection.facebookConfigured,
    instagram: connection.instagramConfigured, whatsapp: connection.whatsappConfigured };
  return { conversations, channels, sources: { web: !data.websiteError, social: !data.dataError } };
}

export async function resolveMobileMessage(viewer: WorkspaceViewer, thread: MessengerThread, resolved: boolean) {
  await createSupabaseAdmin().from("mobile_message_thread_state").upsert({ workspace_id: viewer.workspaceId, thread_id: thread.id,
    resolved_through: resolved ? thread.updatedAt : null, updated_by: viewer.id, updated_at: new Date().toISOString() },
  { onConflict: "workspace_id,thread_id" }).throwOnError();
}

export async function sendMobileMessage(viewer: WorkspaceViewer, thread: MessengerThread, requestId: string, body: string) {
  if (thread.guestThreadId) {
    await sendWebsiteGuestReply(viewer, { threadId: thread.guestThreadId, id: requestId, body });
    return { ok: true };
  }
  if (thread.invoiceId) {
    const invoice = await getInvoice(thread.invoiceId);
    if (!invoice || invoice.status === "draft" || invoice.company_id !== (thread.companyId ?? null)) throw new PortalError("This conversation is unavailable.", 404);
    const db = createSupabaseAdmin();
    const { data: saved } = await db.from("customer_portal_messages").upsert({ id: requestId, invoice_id: invoice.id,
      sender: "staff", staff_id: viewer.id, body }, { onConflict: "id", ignoreDuplicates: true }).select("id").maybeSingle().throwOnError();
    if (!saved) {
      const { data: existing } = await db.from("customer_portal_messages").select("sender,staff_id,body").eq("id", requestId)
        .eq("invoice_id", invoice.id).maybeSingle().throwOnError();
      if (existing?.sender !== "staff" || existing.staff_id !== viewer.id || existing.body !== body) {
        throw new PortalError("This reply could not be confirmed. Edit the message and try again.", 409);
      }
    }
    return { ok: true };
  }
  if (thread.channel === "web") throw new PortalError("This conversation is unavailable.", 404);

  // Reserve the provider operation first. A timeout after provider submission must not send twice.
  const db = createSupabaseAdmin();
  const fingerprint = createHash("sha256").update(JSON.stringify([thread.id, body])).digest("hex");
  const record = () => db.from("mobile_message_send_requests").select("fingerprint,sent").eq("workspace_id", viewer.workspaceId)
    .eq("actor_id", viewer.id).eq("request_id", requestId);
  const { data: reserved } = await db.from("mobile_message_send_requests").upsert({ workspace_id: viewer.workspaceId,
    actor_id: viewer.id, request_id: requestId, fingerprint }, { onConflict: "workspace_id,actor_id,request_id", ignoreDuplicates: true })
    .select("request_id").maybeSingle().throwOnError();
  if (!reserved) {
    const { data: request } = await record().maybeSingle().throwOnError();
    if (request?.fingerprint === fingerprint && request.sent) return { ok: true };
    throw new PortalError("This reply was already submitted. Refresh the conversation to confirm delivery.", 409);
  }
  const result = await sendMetaTextMessage({ to: thread.customerId, text: body, channel: thread.channel });
  if (!result.ok) throw new PortalError("Delivery could not be confirmed. Refresh the conversation before sending again.", 503);
  const { error } = await db.from("mobile_message_send_requests").update({ sent: true })
    .eq("workspace_id", viewer.workspaceId).eq("actor_id", viewer.id).eq("request_id", requestId);
  if (error || !result.saved) return { ok: true, warning: "The provider accepted the reply, but its CRM copy could not be confirmed." };
  return { ok: true };
}
