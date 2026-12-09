import { after } from "next/server";
import { z } from "zod";
import type { WorkspaceViewer } from "@/lib/auth";
import { readCrmReceivedEmail } from "@/lib/data/crm-email-content";
import { getAssignedEmailContacts } from "@/lib/data/email-access";
import { getEmailInboxPageData } from "@/lib/data/email-pagination";
import { enqueueMailboxSync, runMailSyncWorker, withMailSyncWorkerLease } from "@/lib/data/mail-sync-worker";
import { loadMailboxMessageContent, mailboxSyncKey } from "@/lib/data/mailbox-sync";
import { getViewerMailboxes, mailboxHasImap, mailboxHasSmtp, type WorkspaceMailboxRecord } from "@/lib/data/mailboxes";
import { deliverEmail } from "@/lib/data/manual-email-send";
import { canViewEmail, type AssignedEmailContacts } from "@/lib/email-access";
import { emailSubject, replyRecipients } from "@/lib/email-addresses";
import type { InboxEmailItem } from "@/lib/email-inbox";
import { validProviderFolder } from "@/lib/email-provider";
import { normalizeMessageId, replyReferences, replyTarget, threadKeyForEmail } from "@/lib/email-threading";
import { canDraftMobileReply } from "@/lib/mobile/assistant-policy";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { mobileEditorRoles, mobilePage } from "@/lib/mobile/data";
import { websitePageContentText } from "@/lib/website-page-content";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const maxDuration = 120;

const mailboxIdentifier = z.uuid();
const threadIdentifier = z.string().trim().min(1).max(1100);
const replyInput = z.object({
  mailboxId: mailboxIdentifier,
  threadId: threadIdentifier,
  messageId: z.string().trim().min(1).max(1100),
  text: z.string().trim().min(1).max(20_000),
  requestId: z.uuid(),
}).strict();
const composeInput = z.object({ mailboxId: mailboxIdentifier, to: z.email(), subject: z.string().trim().min(1).max(300).regex(/^[^\r\n]+$/),
  text: z.string().trim().min(1).max(20_000), requestId: z.uuid() }).strict();
const mailWriteInput = z.union([replyInput, composeInput]);
const emailFolder = z.enum(["all", "inbox", "sent"]).catch("inbox");
const emailStatus = z.enum(["all", "read", "unread"]).catch("all");

type ThreadScope = { viewer: WorkspaceViewer; mailboxes: WorkspaceMailboxRecord[]; mailboxId: string };

const conversationKey = (email: InboxEmailItem) => email.listConversationKey || threadKeyForEmail(email);
const present = (item: InboxEmailItem) => ({
  id: item.id, threadId: conversationKey(item), subject: item.subject, contact: item.contact,
  contactName: item.contactName ?? null, company: item.company, companyId: item.companyId ?? null,
  preview: item.preview, timestamp: item.timestamp, direction: item.direction === "inbound" ? "incoming" : "outgoing", read: item.read ?? null,
});

async function readThread(scope: ThreadScope, threadId: string) {
  const result = await getEmailInboxPageData({ ...scope, request: { folder: "all" }, thread: threadId });
  // The shared page lookup also returns surrounding conversations. Return only
  // the one thread that the inbox identified and the current user can still see.
  return result.emails.filter((item) => conversationKey(item) === threadId && isVisibleEmail(item))
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp) || left.id.localeCompare(right.id));
}

function getReplyDetails(scope: ThreadScope, items: InboxEmailItem[]) {
  if (scope.viewer.role === "viewer" || !mailboxHasSmtp(scope.mailboxes.find((item) => item.id === scope.mailboxId))) return null;
  const target = replyTarget(items);
  if (!target) return null;
  const addresses = scope.mailboxes.map((item) => item.email);
  const result = z.email().safeParse(replyRecipients(target.parent, addresses).to[0]);
  return result.success ? { email: target.parent, recipient: result.data } : null;
}

function messageText(item: InboxEmailItem) {
  return (item.body?.trim() || (item.html ? websitePageContentText(item.html.slice(0, 300_000)) : "") || item.preview || "").slice(0, 24_000);
}

function isVisibleEmail(item: InboxEmailItem) {
  return item.providerKind !== "drafts" && item.providerKind !== "spam" && item.folder !== "trash" &&
    !/^(draft|pending approval|approved|scheduled|failed)$/i.test(item.status ?? "");
}

async function readMessageText(
  viewer: WorkspaceViewer, mailbox: WorkspaceMailboxRecord, item: InboxEmailItem, assignedContacts: AssignedEmailContacts,
) {
  if (item.bodyLoaded !== false) return messageText(item);
  try {
    if (item.source === "mailbox" && item.uid && item.uidValidity && mailboxHasImap(mailbox)) {
      const folder = item.providerFolder || "INBOX";
      if (!validProviderFolder(folder) || mailboxSyncKey(mailbox, folder) !== item.mailboxKey) return messageText(item);
      const original = await loadMailboxMessageContent(mailbox, item.uid, item.uidValidity, folder, {
        defer: (work) => after(() => withWorkspaceViewer(viewer, work)),
      });
      if (original.direction === item.direction && original.contact.trim().toLowerCase() === item.contact.trim().toLowerCase() &&
        normalizeMessageId(original.messageId) === normalizeMessageId(item.messageId) && canViewEmail(viewer, original.contact, assignedContacts, mailbox)) {
        return messageText(original);
      }
    }
    if (item.crmEmailId && item.direction === "inbound") {
      const original = await readCrmReceivedEmail(viewer, item.crmEmailId);
      if (original) return messageText(original.email);
    }
  } catch {
    // The provider can be offline while saved headers and previews remain readable.
  }
  return messageText(item);
}

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const params = new URL(request.url).searchParams;
    const thread = threadIdentifier.optional().safeParse(params.get("thread") ?? undefined);
    const requestedMailbox = mailboxIdentifier.optional().safeParse(params.get("mailboxId") ?? undefined);
    if (!thread.success || !requestedMailbox.success || (thread.data && !requestedMailbox.data)) {
      return mobileJson({ error: "Invalid conversation or mailbox." }, 400);
    }

    try {
      const mailboxes = await getViewerMailboxes(viewer.id);
      if (requestedMailbox.data && !mailboxes.some((mailbox) => mailbox.id === requestedMailbox.data)) {
        return mobileJson({ error: "Mailbox unavailable." }, 404);
      }
      if (thread.data && requestedMailbox.data) {
        const scope = { viewer, mailboxes, mailboxId: requestedMailbox.data };
        const mailbox = mailboxes.find((item) => item.id === scope.mailboxId)!;
        const items = await readThread(scope, thread.data);
        if (!items.length) return mobileJson({ error: "Conversation unavailable." }, 404);
        const reply = getReplyDetails(scope, items);
        const assignedContacts = mailbox.type === "personal" ? null : await getAssignedEmailContacts(viewer);
        const messages = await Promise.all(items.slice(-12).map(async (item) => ({
          ...present(item), body: await readMessageText(viewer, mailbox, item, assignedContacts),
        })));
        const canDraft = Boolean(reply && await canDraftMobileReply(viewer, reply.email.companyId).catch(() => false));
        return mobileJson({ messages, reply: reply && { messageId: reply.email.id, recipient: reply.recipient }, canDraft });
      }

      const page = mobilePage.parse(params.get("page"));
      const folder = emailFolder.parse(params.get("source"));
      const status = emailStatus.parse(params.get("status"));
      const query = params.get("q")?.trim().slice(0, 300) ?? "";
      const result = await getEmailInboxPageData({ viewer, mailboxes, mailboxId: requestedMailbox.data,
        request: { page, folder, query, source: status === "unread" ? "unread" : "all" } });
      if (page === 1 && params.get("refresh") === "1") {
        const mailbox = mailboxes.find((item) => item.id === result.selectedMailboxId);
        if (mailbox && mailboxHasImap(mailbox)) after(() => withWorkspaceViewer(viewer, async () => {
          try {
            await enqueueMailboxSync(mailbox, { refresh: true });
            await withMailSyncWorkerLease(() => runMailSyncWorker({ seed: false, budgetMs: 60_000, maxJobs: 6 }));
          } catch {
            console.warn("Filazoo mobile mailbox refresh will retry on the next sync.");
          }
        }));
      }
      const byThread = new Map<string, InboxEmailItem>();
      const unread = new Set<string>();
      for (const item of result.emails) {
        if (!isVisibleEmail(item)) continue;
        const key = conversationKey(item);
        if (item.direction === "inbound" && item.read === false) unread.add(key);
        const inFolder = folder === "all" || (folder === "sent" && item.direction === "outbound") ||
          (folder === "inbox" && item.direction === "inbound" && (!item.providerKind || item.providerKind === "inbox"));
        if (inFolder) byThread.set(key, item);
      }
      return mobileJson({
        mailboxes: result.mailboxes.map(({ id, email, sendConfigured }) => ({ id, email, canSend: viewer.role !== "viewer" && sendConfigured })),
        mailboxId: result.selectedMailboxId,
        messages: [...byThread].filter(([key]) => status === "all" || unread.has(key) === (status === "unread"))
          .sort(([, left], [, right]) => Date.parse(right.timestamp) - Date.parse(left.timestamp) || left.id.localeCompare(right.id))
          .map(([key, item]) => ({ ...present(item), read: !unread.has(key) })),
        page: result.pagination?.request.page ?? page,
        hasMore: Boolean(result.pagination && result.pagination.request.page * result.pagination.pageSize < result.pagination.total),
      });
    } catch {
      return mobileJson({ error: "Unable to load email. Please try again." }, 503);
    }
  });
}

export async function POST(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = mailWriteInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Enter a valid email of up to 20,000 characters." }, 400);
    const { mailboxId, text, requestId } = input.data;
    try {
      const mailboxes = await getViewerMailboxes(viewer.id);
      if (!mailboxHasSmtp(mailboxes.find((item) => item.id === mailboxId))) return mobileJson({ error: "Mailbox unavailable for sending." }, 404);
      let delivery;
      if ("to" in input.data) {
        delivery = { to: [input.data.to], subject: input.data.subject, text, mailboxId, requestId };
      } else {
        const { threadId, messageId } = input.data;
        const scope = { viewer, mailboxes, mailboxId };
        const reply = getReplyDetails(scope, await readThread(scope, threadId));
        if (!reply || reply.email.id !== messageId) return mobileJson({ error: "The conversation changed. Reopen it before sending a reply." }, 409);
        const references = replyReferences(reply.email).filter((id) => id.length <= 1000);
        const inReplyTo = reply.email.messageId?.match(/<[^<>\s]{1,998}>/)?.[0];
        delivery = {
          to: [reply.recipient], subject: emailSubject(reply.email.subject ?? "", "reply").replace(/[\r\n]+/g, " ").slice(0, 300),
          text, mailboxId, threadId: threadKeyForEmail(reply.email), inReplyTo, references, requestId,
        };
      }
      const sent = await deliverEmail(viewer, delivery);
      const result = await sent.json();
      if (!sent.ok) {
        const error = sent.status === 409 || sent.status === 400 ? result.error : "Delivery could not be confirmed. Check Sent in the CRM before sending again.";
        return mobileJson({ error, ...(result.deliveryStatus ? { deliveryStatus: result.deliveryStatus } : {}) }, sent.status);
      }
      const warning = result.providerWarning || (result.saved === false ? "The email was sent, but its CRM copy could not be saved." : null);
      return mobileJson({ ok: true, ...(warning ? { warning } : {}) });
    } catch {
      return mobileJson({ error: "Unable to confirm delivery. Check Sent in the CRM before retrying." }, 503);
    }
  }, mobileEditorRoles);
}
