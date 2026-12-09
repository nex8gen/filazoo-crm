import "server-only";
import type { WorkspaceViewer } from "../auth.ts";
import { assertAiCustomerAccess } from "../ai/customer-access.ts";
import { projectEmailCommercialEvidence } from "../ai/email-commercial-evidence.ts";
import { quotationToday } from "../quotations.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";

/** Commercial history is scoped to the verified correspondent's company. */
export function loadEmailCommercialEvidence(viewer: WorkspaceViewer, companyId: string, includeQuotes: boolean, signal?: AbortSignal) {
  return withWorkspaceViewer(viewer, async () => {
    signal?.throwIfAborted();
    const db = createSupabaseAdmin();
    await assertAiCustomerAccess(viewer, companyId, db);
    const invoices = db.from("invoices").select("number,status,document")
      .eq("company_id", companyId).eq("status", "issued").order("number", { ascending: false }).limit(12);
    const quotations = includeQuotes ? db.from("catalogs").select("version,quote_status,quote_document")
      .eq("company_id", companyId).eq("user_id", viewer.id).in("quote_status", ["shared", "accepted"])
      .order("created_at", { ascending: false }).limit(12) : null;
    const [invoiceResult, quoteResult] = await Promise.allSettled([
      (signal ? invoices.abortSignal(signal) : invoices).throwOnError(),
      quotations ? (signal ? quotations.abortSignal(signal) : quotations).throwOnError() : null,
    ]);
    signal?.throwIfAborted();
    if (invoiceResult.status === "rejected" && (quoteResult.status === "rejected" || !quoteResult.value)) throw invoiceResult.reason;
    return projectEmailCommercialEvidence({
      invoices: invoiceResult.status === "fulfilled" ? invoiceResult.value.data ?? [] : [],
      quotations: quoteResult.status === "fulfilled" ? quoteResult.value?.data ?? [] : [],
      today: quotationToday(),
    });
  });
}
