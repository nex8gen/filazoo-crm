import { createSupabaseAdmin } from "../supabase/admin.ts";
import type { WorkspaceViewer } from "../auth.ts";
import type { AutomationFlowStep, InboxEmailItem } from "../email-inbox.ts";
import { resolveEmailContentIds } from "../email-content.ts";
import { listSharedEmailTagAssignments, saveSharedEmailTag } from "./customer-tags.ts";
import { isCustomerTag, type CustomerTag } from "../customer-tags.ts";
import { companyEmailContact } from "../company-email.ts";

export type EmailCategory = CustomerTag;
export type EmailFolderState = "inbox" | "archive" | "trash";

export type EmailInboxState = {
  messageKey: string;
  category: EmailCategory | null;
  updatedAt?: string;
  starred: boolean;
  read: boolean;
  folder: EmailFolderState;
  followUpAt: string | null;
};

const defaultSteps: AutomationFlowStep[] = [
  { id: "wait-2d", title: "Wait 2 days", delay: "2 days", action: "Hold the conversation and watch for more buyer intent.", enabled: true },
  { id: "send-reminder", title: "Send helpful reminder", delay: "1 day after wait", action: "Share the relevant catalog or itemized quote.", enabled: true },
  { id: "create-task", title: "Create CRM task", delay: "same day", action: "Assign a follow-up task to the owner and log the intent.", enabled: true },
];

export async function listEmailInboxStates(userId: string, signal?: AbortSignal): Promise<Map<string, EmailInboxState>> {
  let query = createSupabaseAdmin()
    .from("email_inbox_state")
    .select("message_key,category,starred,is_read,folder,follow_up_at")
    .eq("user_id", userId);
  if (signal) query = query.abortSignal(signal);
  const [{ data, error }, sharedTags] = await Promise.all([query, listSharedEmailTagAssignments(signal)]);
  if (error) throw new Error(`Unable to load email state: ${error.message}`);
  const states = new Map<string, EmailInboxState>((data ?? []).map((row) => [row.message_key, {
    messageKey: row.message_key,
    category: sharedTags.get(row.message_key)?.category ?? null,
    updatedAt: sharedTags.get(row.message_key)?.updatedAt,
    starred: Boolean(row.starred),
    read: Boolean(row.is_read),
    folder: row.folder as EmailFolderState,
    followUpAt: row.follow_up_at,
  }]));
  for (const [key, assignment] of sharedTags) {
    if (!states.has(key)) states.set(key, { messageKey: key, ...assignment, starred: false, read: false, folder: "inbox", followUpAt: null });
  }
  return states;
}

export async function saveEmailInboxState(userId: string, state: Omit<EmailInboxState, "category"> & { category: string | null; categoryWrite?: boolean; tagMessageKey?: string; tagConversationKeys?: string[]; tagMessageKeys?: string[]; contactEmail?: string }) {
  const admin = createSupabaseAdmin();
  if (state.categoryWrite && state.category !== null && !isCustomerTag(state.category)) throw new Error("Choose one of the customer tags.");
  const { error } = await admin.from("email_inbox_state").upsert({
    user_id: userId,
    message_key: state.messageKey,
    starred: state.starred,
    is_read: state.read,
    folder: state.folder,
    follow_up_at: state.followUpAt,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,message_key" });
  if (error) throw new Error(`Unable to save email state: ${error.message}`);
  return state.categoryWrite ? saveSharedEmailTag({ messageKey: state.tagMessageKey ?? state.messageKey, tag: state.category as CustomerTag | null, contactEmail: state.contactEmail, conversationKeys: state.tagConversationKeys, messageKeys: state.tagMessageKeys })
    : { categoryChanged: false, previousCategory: null };
}

export async function patchEmailInboxState(userId: string, email: InboxEmailItem, change: { starred: boolean } | { is_read: boolean } | { folder: EmailFolderState }) {
  const admin = createSupabaseAdmin();
  // On the first change, seed flags from the visible message. For an existing
  // row, update only the chosen field so concurrent edits and reminders survive.
  await admin.from("email_inbox_state").upsert({
    user_id: userId, message_key: email.id, starred: email.starred ?? false,
    is_read: email.read ?? false, folder: email.folder ?? "inbox", follow_up_at: email.followUpAt ?? null,
  }, { onConflict: "user_id,message_key", ignoreDuplicates: true }).throwOnError();
  await admin.from("email_inbox_state").update({ ...change, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("message_key", email.id).throwOnError();
}

export async function getEmailAutomationSettings(viewer: Pick<WorkspaceViewer, "id" | "workspaceId">, queueCount: number, signal?: AbortSignal) {
  // A billing lookup failure must not stop the inbox from opening.
  const { workspaceHasFeature } = await import("../billing/feature-access.ts");
  const enabled = await workspaceHasFeature(viewer.workspaceId, "workflow").catch(() => false);
  if (!enabled) return { enabled: false, queueCount: 0, steps: [] };
  let query = createSupabaseAdmin()
    .from("email_automation_settings")
    .select("enabled,steps")
    .eq("user_id", viewer.id);
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`Unable to load email automation: ${error.message}`);
  return {
    enabled: Boolean(data?.enabled),
    queueCount,
    steps: Array.isArray(data?.steps) && data.steps.length ? data.steps as unknown as AutomationFlowStep[] : defaultSteps,
  };
}

export async function saveEmailAutomationSettings(userId: string, enabled: boolean, steps: AutomationFlowStep[]) {
  const { error } = await createSupabaseAdmin().from("email_automation_settings").upsert({
    user_id: userId,
    enabled,
    steps,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw new Error(`Unable to save email automation: ${error.message}`);
  return { enabled, steps };
}

export async function listSentMailboxMessages(userId: string, mailboxId?: string, companyContacts?: ReadonlySet<string>, signal?: AbortSignal): Promise<InboxEmailItem[]> {
  if (companyContacts && !companyContacts.size) return [];
  let query = createSupabaseAdmin()
    .from("mailbox_sent_messages")
    .select("id,mailbox_id,from_email,to_email,to_recipients,cc_recipients,bcc_recipients,subject,body,body_html,status,sent_at,message_id,thread_key,in_reply_to,reference_ids,attachments");
  query = companyContacts ? query.eq("status", "sent") : query.eq("user_id", userId);
  if (mailboxId !== undefined) query = query.eq("mailbox_id", mailboxId);
  if (signal) query = query.abortSignal(signal);
  const ordered = query.order("sent_at", { ascending: false }).order("id");
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await (companyContacts ? ordered.range(offset, offset + 499) : ordered.limit(1000));
    if (error) throw new Error(`Unable to load sent mailbox messages: ${error.message}`);
    rows.push(...data ?? []);
    if (!companyContacts || (data?.length ?? 0) < 500) break;
  }
  return rows.flatMap((row) => {
    const contact = companyContacts ? companyEmailContact({ contact: row.to_email, from: row.from_email,
      to: row.to_recipients, cc: row.cc_recipients, bcc: row.bcc_recipients }, companyContacts) : row.to_email;
    if (!contact) return [];
    const item: InboxEmailItem = {
      id: `sent-${row.id}`,
      from: row.from_email,
      to: row.to_recipients?.length ? row.to_recipients : [{ address: row.to_email }],
      cc: row.cc_recipients || [],
      bcc: row.bcc_recipients || [],
      mailboxId: row.mailbox_id,
      direction: "outbound" as const,
      status: row.status === "sent" ? "Sent" : "Failed",
      subject: row.subject,
      contact,
      company: "Direct email",
      preview: row.body.replace(/\s+/g, " ").slice(0, 160),
      body: row.body,
      html: row.body_html ? resolveEmailContentIds(row.body_html, Array.isArray(row.attachments) ? row.attachments.map((value, index) => ({ cid: value && typeof value === "object" && typeof value.cid === "string" ? value.cid : undefined, url: `/api/email/attachments/${row.id}/${index}` })) : []) : null,
      timestamp: row.sent_at,
      messageId: row.message_id,
      threadId: row.thread_key,
      inReplyTo: row.in_reply_to,
      references: Array.isArray(row.reference_ids) ? row.reference_ids : [],
      attachments: Array.isArray(row.attachments) ? row.attachments.flatMap((value, index) => {
        if (!value || typeof value !== "object" || typeof value.filename !== "string" || typeof value.contentType !== "string" || typeof value.size !== "number") return [];
        return [{ filename: value.filename, contentType: value.contentType, size: value.size, cid: typeof value.cid === "string" ? value.cid : undefined, url: `/api/email/attachments/${row.id}/${index}` }];
      }) : [],
    };
    return [item];
  });
}
