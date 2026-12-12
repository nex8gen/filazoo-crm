import "server-only";
import { z } from "zod";
import { requireWorkspaceMember } from "../auth.ts";
import { mapMetaThreadRows } from "../meta-messenger.ts";
import { websiteMessageThreads, type MessengerThread, type WebsiteMessageRow } from "../messenger.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { readActivityHistory } from "./activity-history.ts";

type Database = ReturnType<typeof createSupabaseAdmin>;
type BillingProfile = { profile: { phone?: unknown } };
type CompanyMessageRecord = { id: string; customer_billing_profiles: BillingProfile | BillingProfile[] | null };

function internationalPhone(value: unknown) {
  if (typeof value !== "string") return null;
  const phone = value.trim().replace(/[\t ().-]/g, "").replace(/^00/, "+");
  return /^\+[1-9]\d{6,14}$/.test(phone) ? phone : null;
}

async function readCompanyWhatsApp(db: Database, workspaceId: string, companyId: string, value: unknown): Promise<MessengerThread[]> {
  const phone = internationalPhone(value);
  if (!phone) return [];

  // Check uniqueness across the workspace, including differently formatted
  // copies and records outside a BD manager's company list.
  const space = "[[:space:]().-]*";
  const digits = [...phone.slice(1)].join(space);
  const matchingPhone = `^${space}([+]|00)?${space}${digits}${space}$`;
  const { data: owners } = await db.from("customer_billing_profiles").select("company_id")
    .eq("workspace_id", workspaceId).filter("profile->>phone", "match", matchingPhone)
    .limit(2).throwOnError();
  if (owners?.length !== 1 || owners[0].company_id !== companyId) return [];

  const rows = await readActivityHistory((from, to) => db.from("meta_messages")
    .select("id,message_id,thread_id,page_id,customer_name,direction,body,message_type,status,source,created_at")
    .eq("workspace_id", workspaceId).eq("source", "twilio_whatsapp").eq("thread_id", phone)
    .order("created_at", { ascending: false }).order("id").range(from, to));
  return mapMetaThreadRows(rows).map(thread => ({ ...thread, companyId }));
}

/** Read only conversation history whose company can be established in this workspace. */
export async function getCompanyMessageSources(companyId: string): Promise<{ threads: MessengerThread[]; unavailable: boolean }> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  if (!z.uuid().safeParse(companyId).success) return { threads: [], unavailable: false };

  return withWorkspaceViewer(viewer, async () => {
    const db = createSupabaseAdmin();
    const fields = viewer.role === "bd_manager" ? "id,customer_billing_profiles(profile),pipeline!inner(owner_id)" : "id,customer_billing_profiles(profile)";
    const companyQuery = db.from("companies").select(fields)
      .eq("workspace_id", viewer.workspaceId).eq("id", companyId);
    if (viewer.role === "bd_manager") companyQuery.eq("pipeline.owner_id", viewer.id);
    const { data: company } = await companyQuery.maybeSingle().overrideTypes<CompanyMessageRecord, { merge: false }>().throwOnError();
    if (!company) return { threads: [], unavailable: false };

    const billing = company.customer_billing_profiles;
    const phone = (Array.isArray(billing) ? billing[0] : billing)?.profile?.phone;
    const sources = await Promise.allSettled([
      readActivityHistory((from, to) => db.from("customer_portal_messages")
        .select("id,invoice_id,sender,body,created_at,invoice:invoices!inner(id,number,status,company_id,document)")
        .eq("workspace_id", viewer.workspaceId).eq("invoice.company_id", company.id).neq("invoice.status", "draft")
        .order("created_at", { ascending: false }).order("id").range(from, to)
        .overrideTypes<WebsiteMessageRow[], { merge: false }>()).then(websiteMessageThreads),
      readCompanyWhatsApp(db, viewer.workspaceId, company.id, phone),
    ]);

    return {
      threads: sources.flatMap(source => source.status === "fulfilled" ? source.value : []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      unavailable: sources.some(source => source.status === "rejected"),
    };
  });
}

export async function getCompanyMessages(companyId: string): Promise<MessengerThread[]> {
  return (await getCompanyMessageSources(companyId)).threads;
}
