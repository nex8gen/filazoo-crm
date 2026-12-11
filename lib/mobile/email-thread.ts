import { after } from "next/server";
import type { WorkspaceViewer } from "@/lib/auth";
import { readCrmReceivedEmail } from "@/lib/data/crm-email-content";
import { getAssignedEmailContacts } from "@/lib/data/email-access";
import { getEmailInboxPageData } from "@/lib/data/email-pagination";
import { loadMailboxMessageContent, mailboxSyncKey } from "@/lib/data/mailbox-sync";
import { mailboxHasImap, type WorkspaceMailboxRecord } from "@/lib/data/mailboxes";
import { canViewEmail, type AssignedEmailContacts } from "@/lib/email-access";
import { resolveEmailContentIds } from "@/lib/email-content";
import type { InboxEmailItem } from "@/lib/email-inbox";
import { validProviderFolder } from "@/lib/email-provider";
import { normalizeMessageId, threadKeyForEmail } from "@/lib/email-threading";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export type MobileEmailScope = { viewer: WorkspaceViewer; mailboxes: WorkspaceMailboxRecord[]; mailboxId: string };
export const mobileConversationKey = (email: InboxEmailItem) => email.listConversationKey || threadKeyForEmail(email);

export function isVisibleMobileEmail(item: InboxEmailItem) {
  return item.providerKind !== "drafts" && item.providerKind !== "spam" && item.folder !== "trash" &&
    !/^(draft|pending approval|approved|scheduled|failed)$/i.test(item.status ?? "");
}

export async function readMobileEmailThread(scope: MobileEmailScope, threadId: string) {
  const result = await getEmailInboxPageData({ ...scope, request: { folder: "all" }, thread: threadId, mobile: true });
  return result.emails.filter((item) => mobileConversationKey(item) === threadId && isVisibleMobileEmail(item))
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp) || left.id.localeCompare(right.id));
}

export async function readMobileMessageOriginal(
  viewer: WorkspaceViewer, mailbox: WorkspaceMailboxRecord, item: InboxEmailItem, assignedContacts?: AssignedEmailContacts,
): Promise<InboxEmailItem | null> {
  const options = { preferOriginalHtml: true, defer: (work: () => Promise<void>) => after(() => withWorkspaceViewer(viewer, work)) };
  if (item.direction === "outbound" && item.id.startsWith("sent-")) {
    // Read the authoritative sent copy when the list projection contains just text.
    // Its owner and mailbox must still match the authenticated reader.
    const stored = item.html ? null : (await createSupabaseAdmin().from("mailbox_sent_messages").select("body,body_html")
      .eq("id", item.id.slice(5)).eq("mailbox_id", mailbox.id).eq("user_id", viewer.id).maybeSingle().throwOnError()).data;
    const html = item.html || stored?.body_html;
    if (html || stored) return { ...item, body: stored?.body ?? item.body, bodyLoaded: true,
      html: html && item.attachments?.length ? resolveEmailContentIds(html, item.attachments) : html || null };
    if (!item.providerFolder) return null;
  }
  if (item.source === "mailbox" || item.providerFolder) {
    const folder = item.providerFolder || "INBOX";
    if (!item.uid || !item.uidValidity || !mailboxHasImap(mailbox) || !validProviderFolder(folder) || mailboxSyncKey(mailbox, folder) !== item.mailboxKey) return null;
    const assigned = assignedContacts !== undefined ? assignedContacts : mailbox.type === "personal" ? null : await getAssignedEmailContacts(viewer);
    const original = await loadMailboxMessageContent(mailbox, item.uid, item.uidValidity, folder, options);
    if (original.direction !== item.direction || original.contact.trim().toLowerCase() !== item.contact.trim().toLowerCase() ||
      normalizeMessageId(original.messageId) !== normalizeMessageId(item.messageId) || !canViewEmail(viewer, original.contact, assigned, mailbox)) return null;
    return original;
  }
  if (item.crmEmailId && item.direction === "inbound") {
    const original = await readCrmReceivedEmail(viewer, item.crmEmailId, options);
    return original?.email ?? null;
  }
  return item.bodyLoaded === false ? null : item;
}
