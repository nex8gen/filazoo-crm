import "server-only";
import type { WorkspaceViewer } from "../auth.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";

type CompanyEvent = {
  company_id: string;
  actor_id: string;
  type: string;
  data: { summary: string; dueAt?: string | null };
};

async function companyEventExists(db: ReturnType<typeof createSupabaseAdmin>, id: string, event: CompanyEvent) {
  const { data, error } = await db.from("events").select("company_id,actor_id,type,data").eq("id", id).maybeSingle();
  if (error) throw new Error("Unable to confirm this activity. Please refresh and retry.");
  if (!data) return false;
  if (data.company_id !== event.company_id || data.actor_id !== event.actor_id || data.type !== event.type ||
    data.data?.summary !== event.data.summary || data.data?.dueAt !== event.data.dueAt) {
    throw new Error("This request identifier was already used for a different activity.");
  }
  return true;
}

async function recordCompanyEvent(db: ReturnType<typeof createSupabaseAdmin>, event: CompanyEvent, requestId?: string) {
  const { error } = await db.from("events").insert({ ...event, ...(requestId ? { id: requestId } : {}) });
  if (requestId && error?.code === "23505") return companyEventExists(db, requestId, event);
  return !error;
}

export async function postCompanyComment(viewer: WorkspaceViewer, companyId: string, comment: string, requestId?: string) {
  if (viewer.role === "viewer") return { error: "Your workspace role is read-only." };
  const db = createSupabaseAdmin();
  const { data: company, error } = await db.from("companies").select("id").eq("id", companyId).maybeSingle();
  if (error || !company) return { error: "This customer profile could not be found." };
  const event = { company_id: company.id, actor_id: viewer.id, type: "staff_comment", data: { summary: comment } };
  if (!(await recordCompanyEvent(db, event, requestId))) return { error: "Your comment could not be posted. Please try again." };
  return { success: "Comment posted." };
}

export async function saveCompanyFollowup(viewer: WorkspaceViewer, companyId: string, dueAt: string | null, requestId?: string) {
  if (viewer.role === "viewer") return { error: "Your workspace role is read-only." };
  const db = createSupabaseAdmin();
  const { data: company, error: readError } = await db.from("companies").select("id").eq("id", companyId).maybeSingle();
  if (readError || !company) return { error: "The company could not be loaded. Please refresh and retry." };
  const event = {
    company_id: company.id, actor_id: viewer.id, type: dueAt ? "followup_scheduled" : "followup_cancelled",
    data: { summary: dueAt ? `Next follow-up scheduled for ${dueAt}.` : "Scheduled follow-up cancelled.", dueAt },
  };
  const success = dueAt ? "Follow-up scheduled." : "Follow-up cancelled.";
  if (requestId && await companyEventExists(db, requestId, event)) return { success, saved: true };
  // The pipeline trigger keeps the owner's task in sync in the same transaction.
  const { error } = await db.from("pipeline").upsert({ company_id: company.id, next_followup_at: dueAt }, { onConflict: "company_id" });
  if (error) return { error: "The follow-up could not be saved. Please retry." };
  if (!(await recordCompanyEvent(db, event, requestId))) {
    return { error: "The follow-up was saved, but its activity entry could not be recorded. Refresh before retrying.", saved: true };
  }
  return { success, saved: true };
}
