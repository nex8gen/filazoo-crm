import { z } from "zod";
import { portalError, portalHeaders, PortalError } from "@/lib/data/customer-portal";
import { assertPortalWorkspaceHost } from "@/lib/data/portal-domain-routing";
import { readWebsiteCustomerSession } from "@/lib/data/website-customer-account";
import { attachWebsiteAccountInvoice, openWebsiteAccountInvoice } from "@/lib/data/website-customer-invoices";
import { checkWebsiteAccountOrigin, readWebsiteAccountBody } from "@/lib/website-account-request";
import { withWorkspaceContext } from "@/lib/workspace-context";
import { workspaceIdSchema } from "@/lib/workspaces";

const websiteInvoiceAction = z.object({
  action: z.enum(["attach", "open"]),
  workspaceId: workspaceIdSchema.transform(id => id.toLowerCase()),
  invoiceId: z.uuid().transform(id => id.toLowerCase()),
});

export async function POST(request: Request) {
  try {
    checkWebsiteAccountOrigin(request);
    const { action, workspaceId, invoiceId } = websiteInvoiceAction.parse(await readWebsiteAccountBody(request));
    try { await assertPortalWorkspaceHost(request, workspaceId); }
    catch { throw new PortalError("This website account is unavailable on this domain.", 403); }
    const account = await readWebsiteCustomerSession(workspaceId);
    if (!account) throw new PortalError("Sign in to your website account first.", 401);
    return await withWorkspaceContext(workspaceId, async () => {
      if (action === "attach") {
        await attachWebsiteAccountInvoice(account, invoiceId);
        return Response.json({ ok: true }, { headers: portalHeaders });
      }
      await openWebsiteAccountInvoice(account, invoiceId);
      return Response.json({ href: `/customer/invoices/${invoiceId}` }, { headers: portalHeaders });
    });
  } catch (error) {
    return portalError(error instanceof z.ZodError ? new PortalError("Invalid invoice request.") : error);
  }
}
