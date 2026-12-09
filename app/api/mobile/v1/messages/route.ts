import { z } from "zod";
import { PortalError } from "@/lib/data/customer-portal";
import { canDraftMobileReply } from "@/lib/mobile/assistant-policy";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { mobileEditorRoles, mobilePage } from "@/lib/mobile/data";
import { getMobileMessages, resolveMobileMessage, sendMobileMessage } from "@/lib/mobile/messages";

const threadId = z.string().trim().min(1).max(300);
const channelFilter = z.enum(["all", "web", "facebook", "instagram", "whatsapp"]).catch("all");
const statusFilter = z.enum(["all", "unread", "resolved"]).catch("all");
const resolveInput = z.object({ id: threadId, resolved: z.boolean() }).strict();
const replyInput = z.object({ id: threadId, text: z.string().trim().min(1).max(4000), requestId: z.uuid() }).strict();
const pageSize = 25;

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const params = new URL(request.url).searchParams;
    const id = threadId.optional().safeParse(params.get("id") ?? undefined);
    if (!id.success) return mobileJson({ error: "Invalid conversation." }, 400);
    try {
      const { conversations, channels, sources } = await getMobileMessages(viewer, id.data);
      if (id.data) {
        const item = conversations[0];
        if (!item) return mobileJson({ error: "Conversation unavailable." }, 404);
        const { thread, conversation } = item;
        const canDraft = conversation.canReply && await canDraftMobileReply(viewer, conversation.accountId).catch(() => false);
        return mobileJson({ conversation: { ...conversation, canDraft }, messages: thread.messages.slice(-100).map(message => ({ id: message.id,
          text: message.body, timestamp: message.createdAt, direction: message.direction === "inbound" ? "incoming" : "outgoing" })) });
      }
      const page = mobilePage.parse(params.get("page"));
      const query = params.get("q")?.trim().slice(0, 300).toLowerCase() ?? "";
      const channel = channelFilter.parse(params.get("channel"));
      const status = statusFilter.parse(params.get("status"));
      if ((channel === "web" && !sources.web) || (channel !== "all" && channel !== "web" && !sources.social) || (!sources.web && !sources.social)) {
        return mobileJson({ error: "Unable to load this messaging channel. Please try again." }, 503);
      }
      const matches = conversations.filter(({ conversation, thread }) => (channel === "all" || channel === conversation.channel) &&
        (status === "all" || conversation[status]) && (!query || [conversation.contact, conversation.accountName, ...thread.messages.map(message => message.body)]
          .some(text => text?.toLowerCase().includes(query))));
      return mobileJson({ conversations: matches.slice((page - 1) * pageSize, page * pageSize).map(item => item.conversation),
        channels, page, hasMore: matches.length > page * pageSize });
    } catch {
      return mobileJson({ error: "Unable to load messages. Please try again." }, 503);
    }
  });
}

export async function PATCH(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = resolveInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Invalid conversation update." }, 400);
    try {
      const item = (await getMobileMessages(viewer, input.data.id)).conversations[0];
      if (!item) return mobileJson({ error: "Conversation unavailable." }, 404);
      if (!item.conversation.canResolve) return mobileJson({ error: "Conversation status is unavailable for this workspace." }, 409);
      await resolveMobileMessage(viewer, item.thread, input.data.resolved);
      return mobileJson({ ok: true });
    } catch {
      return mobileJson({ error: "Unable to update this conversation. Please try again." }, 503);
    }
  }, mobileEditorRoles);
}

export async function POST(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = replyInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Enter a reply of up to 4,000 characters." }, 400);
    try {
      const item = (await getMobileMessages(viewer, input.data.id)).conversations[0];
      if (!item) return mobileJson({ error: "Conversation unavailable." }, 404);
      if (!item.conversation.canReply) return mobileJson({ error: "Replies are unavailable for this conversation." }, 409);
      return mobileJson(await sendMobileMessage(viewer, item.thread, input.data.requestId, input.data.text));
    } catch (error) {
      if (error instanceof PortalError) return mobileJson({ error: error.message }, error.status);
      return mobileJson({ error: "Unable to confirm delivery. Refresh the conversation before retrying." }, 503);
    }
  }, mobileEditorRoles);
}
