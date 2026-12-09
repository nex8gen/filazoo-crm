import "server-only";
import { createSupabaseAdmin } from "../supabase/admin";
import { getMetaInboxData } from "../meta-messenger";
import { requireWorkspaceMember, type WorkspaceViewer } from "../auth";
import { canCreateInvoices } from "../invoice-permissions";
import { defaultPortalDesign, portalDesignSchema, portalSectionEnabled } from "../portal-design";
import { portalWebsiteDesign, websiteChatEnabled } from "../portal-website-design";
import { websiteGuestMessageThreads, websiteMessageThreads, type WebsiteGuestMessageRow, type WebsiteMessageRow, type WebsiteInboxData, type MessengerInboxData } from "../messenger";
import { workspaceHasFeature } from "../billing/feature-access";
import { withWorkspaceViewer } from "../workspace-context";
import { PortalError } from "./customer-portal";
import { readPublicWebsitePublication } from "./public-website";

type InboxViewer = Pick<WorkspaceViewer, "workspaceId" | "id">;

export function getWebsiteInboxData(viewer: InboxViewer): Promise<WebsiteInboxData> {
  return withWorkspaceViewer(viewer, async () => {
    const db = createSupabaseAdmin();
    const [messages, guestMessages, portal] = await Promise.all([
      db.from("customer_portal_messages")
        .select("id,invoice_id,sender,body,created_at,invoice:invoices!inner(id,number,status,company_id,document)")
        .eq("workspace_id", viewer.workspaceId).neq("invoice.status", "draft")
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(500),
      db.from("website_chat_messages")
        .select("id,thread_id,sender,body,created_at,thread:website_chat_threads!inner(id,expires_at)")
        .eq("workspace_id", viewer.workspaceId)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(500),
      db.from("workspace_portal_designs").select("published").eq("workspace_id", viewer.workspaceId).eq("singleton", true).maybeSingle(),
    ]);
    // Workspace databases awaiting the guest-chat migration still serve invoice threads.
    if (messages.error || portal.error || (guestMessages.error && !["42P01", "PGRST205"].includes(guestMessages.error.code))) {
      throw new Error("Unable to load website conversations.", { cause: messages.error ?? portal.error ?? guestMessages.error });
    }
    const design = portal.data?.published ? portalDesignSchema.parse(portal.data.published) : defaultPortalDesign();
    const guestConnected = !guestMessages.error && Boolean(portal.data?.published) && websiteChatEnabled(portalWebsiteDesign(design))
      && await workspaceHasFeature(viewer.workspaceId, "website");
    const threads = [
      ...websiteMessageThreads((messages.data ?? []) as unknown as WebsiteMessageRow[]),
      ...websiteGuestMessageThreads((guestMessages.data ?? []) as unknown as WebsiteGuestMessageRow[]),
    ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { threads, connected: portalSectionEnabled(design, "messages"), guestConnected };
  });
}

export function sendWebsiteGuestReply(viewer: InboxViewer, input: { threadId: string; id: string; body: string }): Promise<string> {
  return withWorkspaceViewer(viewer, async () => {
    const publication = await readPublicWebsitePublication(viewer.workspaceId);
    if (publication.status !== "published" || !websiteChatEnabled(portalWebsiteDesign(publication.design))) {
      throw new PortalError("Website guest chat is unavailable.", 409);
    }
    const db = createSupabaseAdmin();
    const { data: thread, error: threadError } = await db.from("website_chat_threads").select("id")
      .eq("workspace_id", viewer.workspaceId).eq("id", input.threadId).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (threadError) throw threadError;
    if (!thread) throw new PortalError("This guest conversation is unavailable or has expired.", 404);

    const { data: inserted, error: writeError } = await db.from("website_chat_messages").upsert({
      workspace_id: viewer.workspaceId, thread_id: thread.id, id: input.id,
      sender: "staff", staff_id: viewer.id, body: input.body,
    }, { onConflict: "workspace_id,thread_id,id", ignoreDuplicates: true }).select("created_at").maybeSingle();
    if (writeError) throw writeError;
    if (inserted) return inserted.created_at;

    const { data: existing, error: readError } = await db.from("website_chat_messages").select("sender,staff_id,body,created_at")
      .eq("workspace_id", viewer.workspaceId).eq("thread_id", thread.id).eq("id", input.id).maybeSingle();
    if (readError) throw readError;
    if (existing?.sender !== "staff" || existing.staff_id !== viewer.id || existing.body !== input.body) {
      throw new PortalError("This reply could not be confirmed. Edit the message and try again.", 409);
    }
    return existing.created_at;
  });
}

export async function getMessengerInboxData(authorizedViewer?: WorkspaceViewer): Promise<MessengerInboxData> {
  const viewer = authorizedViewer ?? await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  const [social, website] = await Promise.all([
    getMetaInboxData(),
    getWebsiteInboxData(viewer).then((data) => ({ data, error: null })).catch(() => ({
      data: { threads: [], connected: false, guestConnected: false } as WebsiteInboxData, error: "Website messages could not be loaded.",
    })),
  ]);
  return { ...social, threads: [...social.threads, ...website.data.threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    connection: { ...social.connection, webConfigured: website.data.connected, webGuestConfigured: website.data.guestConnected },
    canReply: canCreateInvoices(viewer.role), websiteError: website.error };
}

