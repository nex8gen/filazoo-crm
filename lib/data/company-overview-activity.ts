import "server-only";
import { z } from "zod";
import type { WorkspaceViewer } from "../auth.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";

export type CompanyOverviewActivity = {
  emails: number | null;
  inquiries: number | null;
  recent: { id: string; title: string; createdAt: string }[] | null;
};

const eventTitles: Record<string, string> = {
  shopify_b2b_lead_received: "Shopify inquiry received",
  meta_lead_received: "Meta inquiry received",
  company_created: "Company added",
  followup_scheduled: "Follow-up scheduled",
  followup_cancelled: "Follow-up cancelled",
  purchase_order_created: "Purchase order created",
  purchase_order_updated: "Purchase order updated",
};
const recentLimit = 4;
const unavailable: CompanyOverviewActivity = { emails: null, inquiries: null, recent: null };

/** Read a bounded summary for a company profile already authorized for this viewer. */
export async function getCompanyOverviewActivity(companyId: string, viewer: WorkspaceViewer): Promise<CompanyOverviewActivity> {
  if (!z.uuid().safeParse(companyId).success) return unavailable;
  return withWorkspaceViewer(viewer, async () => {
    const db = createSupabaseAdmin();
    if (viewer.role === "bd_manager") {
      const { data, error } = await db.from("pipeline").select("company_id").eq("workspace_id", viewer.workspaceId)
        .eq("company_id", companyId).eq("owner_id", viewer.id).maybeSingle();
      if (error || !data) return unavailable;
    }

    const [email, shopify, meta, events] = await Promise.all([
      db.from("emails").select("id,status,created_at,contacts!inner(company_id)", { count: "exact" })
        .eq("workspace_id", viewer.workspaceId).eq("contacts.company_id", companyId).in("status", ["sent", "received"])
        .order("created_at", { ascending: false }).order("id").limit(recentLimit),
      db.from("shopify_leads").select("webhook_id", { count: "exact", head: true })
        .eq("workspace_id", viewer.workspaceId).eq("company_id", companyId).eq("status", "processed"),
      db.from("meta_leads").select("leadgen_id", { count: "exact", head: true })
        .eq("workspace_id", viewer.workspaceId).eq("company_id", companyId),
      db.from("events").select("id,type,created_at").eq("workspace_id", viewer.workspaceId).eq("company_id", companyId)
        .in("type", Object.keys(eventTitles)).order("created_at", { ascending: false }).order("id").limit(recentLimit),
    ]);

    const inquiries = shopify.error || meta.error || shopify.count === null || meta.count === null ? null : shopify.count + meta.count;
    const recent = email.error || events.error ? null : [
      ...(email.data ?? []).map(row => ({ id: `email-${row.id}`, title: row.status === "sent" ? "Email sent" : "Email received", createdAt: row.created_at })),
      ...(events.data ?? []).flatMap(row => eventTitles[row.type] ? [{ id: `event-${row.id}`, title: eventTitles[row.type], createdAt: row.created_at }] : []),
    ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id)).slice(0, recentLimit);
    return { emails: email.error ? null : email.count, inquiries, recent };
  });
}
