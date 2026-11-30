import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { getViewerMailbox } from "@/lib/data/mailboxes";

export async function GET(request: Request) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  const mailboxId = new URL(request.url).searchParams.get("mailboxId");
  if (!mailboxId || !await getViewerMailbox(viewer.id, mailboxId)) return Response.json({ error: "Mailbox unavailable." }, { status: 404 });
  let query = createSupabaseAdmin().from("email_send_operations").select("id,payload,status,scheduled_at,error,updated_at").eq("user_id", viewer.id).eq("payload->>mailboxId", mailboxId).in("status", ["scheduled", "preparing", "submitting", "failed", "uncertain"]);
  if (!await workspaceHasFeature(viewer.workspaceId, "marketing-campaigns").catch(() => false)) query = query.is("campaign_id", null);
  const { data, error } = await query.order("scheduled_at", { ascending: true }).limit(100);
  if (error) return Response.json({ error: "Unable to load scheduled emails." }, { status: 503 });
  return Response.json({ emails: data || [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const { id } = await request.json().catch(() => ({}));
  if (typeof id !== "string") return Response.json({ error: "Invalid scheduled email." }, { status: 400 });
  let query = createSupabaseAdmin().from("email_send_operations").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("user_id", viewer.id).eq("id", id).in("status", ["scheduled", "failed"]);
  if (!await workspaceHasFeature(viewer.workspaceId, "marketing-campaigns").catch(() => false)) query = query.is("campaign_id", null);
  const { data, error } = await query.select("id").maybeSingle();
  if (error || !data) return Response.json({ error: "This email has already started sending or could not be cancelled. Refresh its status." }, { status: 409 });
  return Response.json({ ok: true });
}
