import { z } from "zod";
import { readCrmReceivedEmail } from "@/lib/data/crm-email-content";
import { getViewerMailboxes } from "@/lib/data/mailboxes";
import { mailboxSyncKey } from "@/lib/data/mailbox-sync";
import { detectEmailFileType } from "@/lib/email-files";
import { validProviderFolder } from "@/lib/email-provider";
import { downloadMailboxAttachment } from "@/lib/mailbox-imap";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { mobileInlineImages } from "@/lib/mobile/email-inline-images";
import { readMobileEmailThread, readMobileMessageOriginal } from "@/lib/mobile/email-thread";
import { createSupabaseAdmin } from "@/lib/supabase/admin";

export const maxDuration = 120;
const query = z.object({ mailboxId: z.uuid(), thread: z.string().min(1).max(1100), messageId: z.string().min(1).max(1100), part: z.string().regex(/^\d{1,5}$/) });
const unavailable = () => mobileJson({ error: "Image unavailable." }, 404);
const maxImageBytes = 12 * 1024 * 1024;

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!input.success) return mobileJson({ error: "Invalid image request." }, 400);
    const { mailboxId, thread, messageId, part } = input.data;
    try {
      const mailboxes = await getViewerMailboxes(viewer.id);
      const mailbox = mailboxes.find((box) => box.id === mailboxId);
      if (!mailbox) return unavailable();
      const items = await readMobileEmailThread({ viewer, mailboxes, mailboxId }, thread);
      const header = items.find((item) => item.id === messageId);
      if (!header) return unavailable();
      const original = await readMobileMessageOriginal(viewer, mailbox, header);
      const attachment = original?.attachments?.[Number(part)];
      if (!original || !attachment?.url || !mobileInlineImages(original, { mailboxId, threadId: thread, messageId })
        .some((image) => image.sources[0] === attachment.url && new URL(image.url, request.url).searchParams.get("part") === part)) return unavailable();
      if (attachment.size > maxImageBytes) return mobileJson({ error: "Image exceeds the size limit." }, 413);
      const source = new URL(attachment.url, "https://crm.invalid");
      const providerPart = attachment.partId;
      let bytes: Uint8Array;
      if (source.pathname === "/api/email/received-attachment" || source.pathname === "/api/email/crm-attachment") {
        if (!providerPart || providerPart.length > 100 || !/^\d+(?:\.\d+)*$/.test(providerPart) || source.searchParams.get("part") !== providerPart) return unavailable();
        let provider;
        if (source.pathname === "/api/email/received-attachment") {
          const folder = header.providerFolder || "INBOX";
          if (!header.uid || !header.uidValidity || !validProviderFolder(folder) || mailboxSyncKey(mailbox, folder) !== header.mailboxKey ||
            source.searchParams.get("mailbox") !== header.mailboxKey || Number(source.searchParams.get("uid")) !== header.uid ||
            Number(source.searchParams.get("validity")) !== header.uidValidity || (source.searchParams.get("folder") || "INBOX") !== folder) return unavailable();
          provider = { mailbox, folder, uid: header.uid, validity: header.uidValidity };
        } else {
          if (!header.crmEmailId || source.searchParams.get("id") !== header.crmEmailId) return unavailable();
          const record = await readCrmReceivedEmail(viewer, header.crmEmailId, { includeContent: false });
          if (!record?.source || !record.email.attachments?.some((file) => file.partId === providerPart)) return unavailable();
          provider = record.source;
        }
        bytes = new Uint8Array((await downloadMailboxAttachment(provider.mailbox, provider.uid, provider.validity, providerPart, provider.folder)).content);
      } else {
        const sent = /^\/api\/email\/attachments\/([a-f\d-]{36})\/(\d+)$/.exec(source.pathname);
        if (!sent || header.id !== "sent-" + sent[1] || header.direction !== "outbound") return unavailable();
        const admin = createSupabaseAdmin();
        const { data } = await admin.from("mailbox_sent_messages").select("attachments").eq("id", sent[1]).eq("mailbox_id", mailboxId)
          .eq("user_id", viewer.id).maybeSingle().throwOnError();
        const file = Array.isArray(data?.attachments) && data.attachments[Number(sent[2])];
        if (!file || typeof file.path !== "string" || !file.path.startsWith(viewer.id + "/" + sent[1] + "/")) return unavailable();
        const stored = await admin.storage.from("mailbox-attachments").download(file.path);
        if (!stored.data || stored.error) return unavailable();
        if (stored.data.size > maxImageBytes) return mobileJson({ error: "Image exceeds the size limit." }, 413);
        bytes = new Uint8Array(await stored.data.arrayBuffer());
      }
      if (bytes.byteLength > maxImageBytes) return mobileJson({ error: "Image exceeds the size limit." }, 413);
      const mime = detectEmailFileType(bytes);
      if (!mime || !/^image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon|tiff|heic|heif)$/.test(mime)) return mobileJson({ error: "Unsupported image type." }, 415);
      const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
      return new Response(stream, { headers: { "Content-Type": mime, "Content-Length": String(bytes.byteLength), "Cache-Control": "private, no-store",
        "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" } });
    } catch { return mobileJson({ error: "Image temporarily unavailable. Try again." }, 503); }
  });
}
