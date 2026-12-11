import { after } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { WorkspaceViewer } from "@/lib/auth";
import { getAssignedEmailContacts } from "@/lib/data/email-access";
import { emailPageRevision, getEmailInboxPageData } from "@/lib/data/email-pagination";
import { syncProviderState } from "@/lib/data/email-provider-state";
import { patchEmailInboxState } from "@/lib/data/email-state";
import { enqueueMailboxSync, runMailSyncWorker, withMailSyncWorkerLease } from "@/lib/data/mail-sync-worker";
import { mailboxSyncKey, savedProviderFolders } from "@/lib/data/mailbox-sync";
import { getViewerMailboxes, mailboxHasImap, mailboxHasSmtp, type WorkspaceMailboxRecord } from "@/lib/data/mailboxes";
import { deliverEmail } from "@/lib/data/manual-email-send";
import type { AssignedEmailContacts } from "@/lib/email-access";
import { emailSubject, replyRecipients, type EmailAddress } from "@/lib/email-addresses";
import { inlineImageTypes, prepareComposerMessage } from "@/lib/email-composer";
import { detectEmailFileType } from "@/lib/email-files";
import { cleanEmailFooter } from "@/lib/email-footer-html";
import type { InboxEmailItem } from "@/lib/email-inbox";
import { validProviderFolder } from "@/lib/email-provider";
import { replyReferences, replyTarget, threadKeyForEmail } from "@/lib/email-threading";
import { defaultViewerMailbox } from "@/lib/mailbox-utils";
import { mobileInlineImages } from "@/lib/mobile/email-inline-images";
import { mobileConversationKey as conversationKey, isVisibleMobileEmail as isVisibleEmail, readMobileEmailThread as readThread, readMobileMessageOriginal, type MobileEmailScope } from "@/lib/mobile/email-thread";
import { canDraftMobileReply } from "@/lib/mobile/assistant-policy";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { mobileEditorRoles, mobilePage } from "@/lib/mobile/data";
import { websitePageContentText } from "@/lib/website-page-content";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const maxDuration = 120;

const mailboxIdentifier = z.uuid();
const threadIdentifier = z.string().trim().min(1).max(1100);
const messageInput = {
  text: z.string().trim().min(1).max(20_000),
  html: z.string().max(300_000).optional(),
};
const replyInput = z.object({
  mailboxId: mailboxIdentifier,
  threadId: threadIdentifier,
  messageId: z.string().trim().min(1).max(1100),
  ...messageInput,
  requestId: z.uuid(),
}).strict();
const composeInput = z.object({ mailboxId: mailboxIdentifier, to: z.email(), subject: z.string().trim().min(1).max(300).regex(/^[^\r\n]+$/),
  ...messageInput, requestId: z.uuid() }).strict();
const mailWriteInput = z.union([replyInput, composeInput]);
const actionInput = z.object({
  mailboxId: mailboxIdentifier, threadId: threadIdentifier, messageId: z.string().trim().min(1).max(1100),
  action: z.enum(["star", "unstar", "archive", "trash", "unread"]),
}).strict();
const emailFolder = z.enum(["all", "inbox", "sent"]).catch("inbox");
const emailStatus = z.enum(["all", "read", "unread"]).catch("all");

const present = (item: InboxEmailItem) => ({
  id: item.id, threadId: conversationKey(item), subject: item.subject, contact: item.contact,
  contactName: item.contactName ?? null, company: item.company, companyId: item.companyId ?? null,
  preview: item.preview, timestamp: item.timestamp, direction: item.direction === "inbound" ? "incoming" : "outgoing", read: item.read ?? null,
});

function getReplyDetails(scope: MobileEmailScope, items: InboxEmailItem[]) {
  if (scope.viewer.role === "viewer" || !mailboxHasSmtp(scope.mailboxes.find((item) => item.id === scope.mailboxId))) return null;
  const target = replyTarget(items);
  if (!target) return null;
  const addresses = scope.mailboxes.map((item) => item.email);
  const result = z.email().safeParse(replyRecipients(target.parent, addresses).to[0]);
  return result.success ? { email: target.parent, recipient: result.data } : null;
}

function addresses(values?: EmailAddress[]) {
  return values?.filter(({ address }) => Boolean(address)).map(({ name, address }) => name ? `${name} <${address}>` : address);
}

function detailHeader(item: InboxEmailItem, header = item) {
  return {
    ...present(header), starred: header.starred ?? false, folder: header.folder ?? "inbox",
    from: item.from || header.from || undefined, to: addresses(item.to?.length ? item.to : header.to),
    cc: addresses(item.cc?.length ? item.cc : header.cc), replyTo: item.replyTo || header.replyTo || undefined,
  };
}

function messageContent(item: InboxEmailItem, header = item, scope?: { mailboxId: string; threadId: string; messageId: string }) {
  const body = (item.body?.trim() ? item.body : "") || (item.html ? websitePageContentText(item.html.slice(0, 300_000)) : "") || item.preview || "";
  return { ...detailHeader(item, header), body: scope ? body : body.slice(0, 24_000), html: item.html || null, bodyLoaded: item.bodyLoaded !== false,
    ...(scope ? { inlineImages: mobileInlineImages(item, scope) } : {}) };
}

function limitThreadHtml(messages: { html: string | null }[]) {
  // Prefer complete, recent documents. The reader isolates this untrusted markup.
  let bytesRemaining = 2_400_000;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (!message.html) continue;
    if (message.html.length <= bytesRemaining) {
      const bytes = Buffer.byteLength(JSON.stringify(message.html), "utf8");
      if (bytes <= bytesRemaining) {
        bytesRemaining -= bytes;
        continue;
      }
    }
    message.html = null;
  }
}

async function readMessageContent(
  viewer: WorkspaceViewer, mailbox: WorkspaceMailboxRecord, item: InboxEmailItem, assignedContacts?: AssignedEmailContacts, single = false,
) {
  try {
    const original = await readMobileMessageOriginal(viewer, mailbox, item, assignedContacts);
    if (original) return messageContent(original, item, single ? { mailboxId: mailbox.id, threadId: conversationKey(item), messageId: item.id } : undefined);
  } catch {
    // Older clients can still display a saved preview while a provider is offline.
  }
  return { ...messageContent(item), bodyLoaded: false };
}

function singleMessageResponse(message: ReturnType<typeof messageContent>) {
  const { body, html, ...fields } = message;
  if (body.length + (html?.length ?? 0) <= 128_000) return mobileJson({ message });
  const encoder = new TextEncoder();
  const chunkSize = 32_768;
  // Split body fields into bounded JSON string segments, including quoted text
  // and surrogate pairs that straddle a chunk boundary.
  function* jsonString(value: string) {
    yield '"';
    for (let offset = 0; offset < value.length; offset += chunkSize) {
      yield JSON.stringify(value.slice(offset, offset + chunkSize)).slice(1, -1);
    }
    yield '"';
  }
  function* chunks() {
    yield '{"message":' + JSON.stringify(fields).slice(0, -1) + ',"body":';
    yield* jsonString(body);
    yield ',"html":';
    if (html === null) yield "null";
    else yield* jsonString(html);
    yield "}}";
  }
  const segments = chunks();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const segment = segments.next();
      if (segment.done) controller.close();
      else controller.enqueue(encoder.encode(segment.value));
    },
  });
  return new Response(stream, { headers: mobileJson(null).headers });
}

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const params = new URL(request.url).searchParams;
    const thread = threadIdentifier.optional().safeParse(params.get("thread") ?? undefined);
    const message = threadIdentifier.optional().safeParse(params.get("messageId") ?? undefined);
    const view = params.get("view");
    const requestedMailbox = mailboxIdentifier.optional().safeParse(params.get("mailboxId") ?? undefined);
    if (!thread.success || !requestedMailbox.success || !message.success || (thread.data && !requestedMailbox.data) ||
      (message.data && !thread.data) || (view === "headers" && !thread.data) || (view === "mailboxes" && thread.data)) {
      return mobileJson({ error: "Invalid conversation or mailbox." }, 400);
    }

    try {
      const mailboxes = await getViewerMailboxes(viewer.id);
      if (requestedMailbox.data && !mailboxes.some((mailbox) => mailbox.id === requestedMailbox.data)) {
        return mobileJson({ error: "Mailbox unavailable." }, 404);
      }
      if (view === "mailboxes") return mobileJson({
        mailboxes: mailboxes.map((box) => ({ id: box.id, email: box.email, canSend: viewer.role !== "viewer" && mailboxHasSmtp(box) })),
        mailboxId: requestedMailbox.data ?? defaultViewerMailbox(mailboxes)?.id ?? null, canFormatEmail: true,
      });
      if (thread.data && requestedMailbox.data) {
        const scope = { viewer, mailboxes, mailboxId: requestedMailbox.data };
        const mailbox = mailboxes.find((item) => item.id === scope.mailboxId)!;
        const items = await readThread(scope, thread.data);
        if (!items.length) return mobileJson({ error: "Conversation unavailable." }, 404);
        if (message.data) {
          const item = items.find(({ id }) => id === message.data);
          if (!item) return mobileJson({ error: "Message unavailable." }, 404);
          const result = await readMessageContent(viewer, mailbox, item, undefined, true);
          if (!result.bodyLoaded) return mobileJson({ error: "Unable to load the original message. Try again." }, 503);
          return singleMessageResponse(result);
        }
        const reply = getReplyDetails(scope, items);
        const headers = items.slice(-12);
        const draft = reply ? canDraftMobileReply(viewer, reply.email.companyId).catch(() => false) : false;
        const messages = view === "headers" ? headers.map((item) => ({ ...detailHeader(item), body: "", html: null, bodyLoaded: false }))
          : await (async () => {
            const assigned = mailbox.type === "personal" ? null : await getAssignedEmailContacts(viewer);
            return Promise.all(headers.map((item) => readMessageContent(viewer, mailbox, item, assigned)));
          })();
        limitThreadHtml(messages);
        const canDraft = await draft;
        return mobileJson({ messages, reply: reply && { messageId: reply.email.id, recipient: reply.recipient }, canDraft, canFormatEmail: true,
          ...(view === "headers" ? { messageBodiesOnDemand: true } : {}),
          canManageFlags: true, canMove: viewer.role !== "viewer", canForward: viewer.role !== "viewer" && mailboxHasSmtp(mailbox),
          mailboxEmail: mailbox.email || undefined });
      }

      const page = mobilePage.parse(params.get("page"));
      const folder = emailFolder.parse(params.get("source"));
      const status = emailStatus.parse(params.get("status"));
      const query = params.get("q")?.trim().slice(0, 300) ?? "";
      const selected = mailboxes.find((box) => box.id === requestedMailbox.data) ?? defaultViewerMailbox(mailboxes);
      let revision: string | undefined;
      let providerFolders: Awaited<ReturnType<typeof savedProviderFolders>> | undefined;
      // A restricted shared mailbox must re-evaluate contact assignments when it reads a page.
      if (params.get("conditional") === "1" && selected && (selected.type === "personal" || viewer.role !== "bd_manager")) {
        providerFolders = await savedProviderFolders(selected);
        const folders = providerFolders.filter((f) => f.kind !== "inbox").map((f) => [mailboxSyncKey(selected, f.path), f.kind]);
        const keys = [mailboxSyncKey(selected), ...folders.map(([key]) => key)];
        try {
          // Read the revision before the page. A concurrent change can then cause an extra read,
          // but an older response can never be labeled with the newer revision.
          const version = await emailPageRevision(viewer, selected, keys);
          const directory = mailboxes.map((box) => [box.id, box.email, box.type, mailboxHasSmtp(box)]);
          revision = createHash("sha256").update(JSON.stringify(["mobile-list-v1", viewer.workspaceId, viewer.id, viewer.role,
            selected.id, directory, keys[0], folders, page, folder, status, query, version])).digest("hex");
        } catch {
          // Revision checks are optional. The normal authorized page read can still succeed.
        }
        if (revision && params.get("refresh") !== "1" && params.get("revision") === revision) {
          return mobileJson({ unchanged: true, revision });
        }
      }
      const result = await getEmailInboxPageData({ viewer, mailboxes, mailboxId: requestedMailbox.data, mobile: true,
        providerFolders, request: { page, folder, query, source: status === "unread" ? "unread" : "all" } });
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
          (folder === "inbox" && item.direction === "inbound" && (item.folder ?? "inbox") === "inbox" && (!item.providerKind || item.providerKind === "inbox"));
        if (inFolder) byThread.set(key, item);
      }
      return mobileJson({
        canFormatEmail: true,
        ...(revision ? { revision } : {}),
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

export async function PATCH(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = actionInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Invalid email action." }, 400);
    const { mailboxId, threadId, messageId, action } = input.data;
    const move = action === "archive" || action === "trash";
    if (move && viewer.role === "viewer") return mobileJson({ error: "Your role cannot move email." }, 403);
    try {
      const mailboxes = await getViewerMailboxes(viewer.id);
      const mailbox = mailboxes.find((item) => item.id === mailboxId);
      if (!mailbox) return mobileJson({ error: "Mailbox unavailable." }, 404);
      const items = await readThread({ viewer, mailboxes, mailboxId }, threadId);
      if (!items.length) return mobileJson({ error: "Conversation unavailable." }, 404);
      const target = move ? items.at(-1) : action === "unread" ? items.findLast((item) => item.direction === "inbound") : items.find((item) => item.id === messageId);
      if (!target || target.id !== messageId) return mobileJson({ error: "The conversation changed. Reopen it before updating." }, 409);

      const changes = (move ? items : [target]).map((email) => {
        if (email.source !== "mailbox" && !email.providerFolder) return { email };
        const folder = email.providerFolder || "INBOX";
        if (!mailboxHasImap(mailbox) || !validProviderFolder(folder) || !email.uid || !email.uidValidity || email.mailboxKey !== mailboxSyncKey(mailbox, folder)) {
          throw new Error("Provider email unavailable.");
        }
        return { email, provider: { mailboxKey: email.mailboxKey, folder, uid: email.uid, validity: email.uidValidity } };
      });
      const stateChange = move ? { folder: action } : action === "unread" ? { is_read: false } : { starred: action === "star" };
      const providerChange = move ? { destination: action } : action === "unread" ? { read: false } : { starred: action === "star" };
      // Update each source UID in order. A failed move can be retried for the
      // remaining messages after refresh, including conversations longer than the reader page.
      for (const { email, provider } of changes) {
        if (move && email.folder === action) continue;
        if (provider) await syncProviderState(viewer, email.id, { ...provider, ...providerChange });
        await patchEmailInboxState(viewer.id, email, stateChange);
      }
      return mobileJson({ ok: true });
    } catch {
      return mobileJson({ error: "Unable to confirm the email update. Refresh to see its current state." }, 503);
    }
  });
}

function allowComposerDataImage(src: string) {
  const data = /^data:(image\/[a-z\d.+-]+);base64,([a-z\d+/]+={0,2})$/i.exec(src);
  if (!data) return false;
  const type = data[1].toLowerCase();
  if (!inlineImageTypes.has(type)) return false;
  const detected = detectEmailFileType(Buffer.from(data[2].slice(0, 88), "base64"));
  if (detected !== (type === "image/vnd.microsoft.icon" ? "image/x-icon" : type)) {
    throw new Error("Invalid inline image.");
  }
  return true;
}

export async function POST(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = mailWriteInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Enter a valid email of up to 20,000 characters." }, 400);
    const { mailboxId, text, requestId } = input.data;
    try {
      const mailboxes = await getViewerMailboxes(viewer.id);
      if (!mailboxHasSmtp(mailboxes.find((item) => item.id === mailboxId))) return mobileJson({ error: "Mailbox unavailable for sending." }, 404);
      let content;
      try {
        const html = input.data.html ? cleanEmailFooter(input.data.html, allowComposerDataImage).html : "";
        content = html ? prepareComposerMessage(text, html, "", undefined, requestId) : { text };
      } catch {
        return mobileJson({ error: "The pasted image is invalid or too large. Choose another image." }, 400);
      }
      let delivery;
      if ("to" in input.data) {
        delivery = { to: [input.data.to], subject: input.data.subject, ...content, mailboxId, requestId };
      } else {
        const { threadId, messageId } = input.data;
        const scope = { viewer, mailboxes, mailboxId };
        const reply = getReplyDetails(scope, await readThread(scope, threadId));
        if (!reply || reply.email.id !== messageId) return mobileJson({ error: "The conversation changed. Reopen it before sending a reply." }, 409);
        const references = replyReferences(reply.email).filter((id) => id.length <= 1000);
        const inReplyTo = reply.email.messageId?.match(/<[^<>\s]{1,998}>/)?.[0];
        delivery = {
          to: [reply.recipient], subject: emailSubject(reply.email.subject ?? "", "reply").replace(/[\r\n]+/g, " ").slice(0, 300),
          ...content, mailboxId, threadId: threadKeyForEmail(reply.email), inReplyTo, references, requestId,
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
