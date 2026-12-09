import { revalidatePath } from "next/cache";
import { z } from "zod";
import { companyListRequestSchema } from "@/lib/company-list";
import { postCompanyComment } from "@/lib/data/company-interactions";
import { listCompanyPage } from "@/lib/data/company-list";
import { getCompanyProfile } from "@/lib/data/crm";
import { canAskMobileAccount } from "@/lib/mobile/assistant-policy";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { mobileCustomer, mobileEditorRoles, mobilePage } from "@/lib/mobile/data";
import { getMobileAccountSales } from "@/lib/mobile/sales";
import { createSupabaseAdmin } from "@/lib/supabase/admin";

const pageSize = 25;
const noteInput = z.object({ id: z.uuid(), text: z.string().trim().min(1).max(5000), requestId: z.uuid() }).strict();
const visibleActivity = ["staff_comment", "followup_scheduled", "followup_cancelled", "company_created", "company_updated", "pipeline_stage_changed"];

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const params = new URL(request.url).searchParams;
    try {
      if (!params.has("id")) {
        const filters = companyListRequestSchema.parse({ page: mobilePage.parse(params.get("page")), pageSize,
          query: params.get("q")?.trim().slice(0, 300) ?? "", sort: "name", descending: false });
        const result = await listCompanyPage(filters, undefined, undefined, viewer);
        const sales = await getMobileAccountSales(result.companies.map(company => company.id));
        return mobileJson({ customers: result.companies.map(company => {
          const summary = sales.get(company.id);
          return { ...mobileCustomer(company), product: summary?.product, status: summary?.status, orderValue: summary?.orderValue,
            currency: summary?.currency, sparkline: summary?.sparkline };
        }), page: result.page, total: result.total, pageSize, hasMore: result.page * pageSize < result.total });
      }

      const id = z.uuid().safeParse(params.get("id"));
      if (!id.success) return mobileJson({ error: "Invalid customer identifier." }, 400);
      const { details } = await getCompanyProfile(id.data, viewer);
      if (!details) return mobileJson({ error: "Customer unavailable." }, 404);

      const [events, sales, canAsk] = await Promise.all([
        createSupabaseAdmin().from("events").select("id,type,data,created_at")
          .eq("company_id", id.data).in("type", visibleActivity).order("created_at", { ascending: false }).order("id").limit(20).throwOnError(),
        getMobileAccountSales([id.data], true),
        canAskMobileAccount(viewer, id.data),
      ]);
      const customer = {
        ...mobileCustomer(details.company), ...sales.get(id.data), summary: details.company.summary, website: details.company.website,
        contacts: details.contacts.map(({ id, name, email, role }) => ({ id, name, email, role })),
        activity: (events.data ?? []).map((event) => ({
          id: event.id,
          title: event.type === "staff_comment" ? "Staff note" : event.type.replaceAll("_", " "),
          detail: typeof event.data?.summary === "string" ? event.data.summary : "Customer activity recorded.",
          createdAt: event.created_at,
        })),
        canWrite: viewer.role !== "viewer", canAsk,
      };
      return mobileJson({ customer });
    } catch {
      return mobileJson({ error: "Unable to load customers. Please try again." }, 503);
    }
  });
}

export async function POST(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const input = noteInput.safeParse(await request.json().catch(() => null));
    if (!input.success) return mobileJson({ error: "Enter a customer note of up to 5,000 characters." }, 400);
    try {
      const { id, text, requestId } = input.data;
      const { details } = await getCompanyProfile(id, viewer);
      if (!details) return mobileJson({ error: "Customer unavailable." }, 404);
      const result = await postCompanyComment(viewer, id, text, requestId);
      if (result.error) return mobileJson({ error: result.error }, 503);
      revalidatePath(`/companies/${id}`);
      return mobileJson({ ok: true });
    } catch {
      return mobileJson({ error: "Unable to confirm the note. Please refresh before retrying." }, 503);
    }
  }, mobileEditorRoles);
}
