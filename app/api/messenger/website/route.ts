import { z } from "zod";
import { invoiceAccess } from "@/lib/invoice-api";
import { getWebsiteInboxData, sendWebsiteGuestReply } from "@/lib/data/messenger";
import { canCreateInvoices } from "@/lib/invoice-permissions";
import { checkWebsiteAccountOrigin, readWebsiteJsonBody } from "@/lib/website-account-request";
import { PortalError, portalHeaders } from "@/lib/data/customer-portal";

const replySchema = z.object({ action: z.literal("reply"), threadId: z.uuid(), id: z.uuid(), body: z.string().trim().min(1).max(4000) });

export async function GET() {
  const access = await invoiceAccess();
  if (access.response) return access.response;
  try {
    const data = await getWebsiteInboxData(access.viewer);
    return Response.json({ ...data, canReply: canCreateInvoices(access.viewer.role) }, { headers: portalHeaders });
  } catch {
    return Response.json({ error: "Website messages could not be refreshed." }, { status: 503, headers: portalHeaders });
  }
}

export async function POST(request: Request) {
  try {
    checkWebsiteAccountOrigin(request);
    const access = await invoiceAccess("draft");
    if (access.response) return access.response;
    const invalid = "Enter a reply of 1–4,000 characters.";
    const body = await readWebsiteJsonBody(request, { maxBytes: 25_000, invalid, tooLong: invalid });
    const parsed = replySchema.safeParse(body);
    if (!parsed.success) throw new PortalError(invalid);
    const createdAt = await sendWebsiteGuestReply(access.viewer, parsed.data);
    return Response.json({ ok: true, createdAt }, { headers: portalHeaders });
  } catch (error) {
    if (error instanceof PortalError) {
      return Response.json({ error: error.message }, { status: error.status, headers: portalHeaders });
    }
    console.error("Website chat reply failed", error);
    return Response.json({ error: "Your message could not be sent. Please try again." }, { status: 503, headers: portalHeaders });
  }
}

