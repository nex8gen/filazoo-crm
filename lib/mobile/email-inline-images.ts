import { normalizeEmailContentId } from "@/lib/email-content";
import type { InboxEmailItem } from "@/lib/email-inbox";

type ImageScope = { mailboxId: string; threadId: string; messageId: string };

export function mobileInlineImages(original: InboxEmailItem, scope: ImageScope) {
  const html = (original.html ?? "").replace(/&amp;/gi, "&");
  if (!html) return [];
  return (original.attachments ?? []).flatMap((file, index) => {
    if (!file.url || !/^\/api\/email\/(?:received-attachment\?|crm-attachment\?|attachments\/)/.test(file.url)) return [];
    if (file.contentType && !/^(?:image\/|application\/octet-stream(?:;|$))/i.test(file.contentType)) return [];
    const sources = [file.url];
    if (file.cid) sources.push("cid:" + normalizeEmailContentId(file.cid));
    if (file.contentLocation) sources.push(file.contentLocation);
    if (!sources.some((source) => html.includes(source))) return [];
    const query = new URLSearchParams({ mailboxId: scope.mailboxId, thread: scope.threadId, messageId: scope.messageId, part: String(index) });
    return [{ url: "/api/mobile/v1/inbox/image?" + query, sources }];
  });
}
