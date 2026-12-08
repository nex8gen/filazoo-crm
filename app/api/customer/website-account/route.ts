import { isIP } from "node:net";
import { z } from "zod";
import { portalEmail } from "@/lib/customer-portal-crypto";
import { PortalError, portalError, portalHeaders, portalLimit } from "@/lib/data/customer-portal";
import { assertPortalWorkspaceHost } from "@/lib/data/portal-domain-routing";
import { readPublicWebsitePublication } from "@/lib/data/public-website";
import { closeWebsiteCustomerSession, openWebsiteCustomerSession } from "@/lib/data/website-customer-account";
import { passwordRequirementsError, passwordSchema } from "@/lib/password";
import { checkWebsiteAccountOrigin, readWebsiteAccountBody } from "@/lib/website-account-request";
import { withWorkspaceContext } from "@/lib/workspace-context";
import { workspaceIdSchema } from "@/lib/workspaces";

const workspaceId = workspaceIdSchema.transform(id => id.toLowerCase());
const email = z.string().trim().max(320).pipe(z.email("Enter a valid email address.")).transform(portalEmail);
const inputSchema = z.discriminatedUnion("action", [
  z.object({ workspaceId, action: z.literal("sign-out") }),
  z.object({ workspaceId, action: z.literal("sign-in"), email, password: z.string().min(1, "Enter your password.").max(128) }),
  z.object({ workspaceId, action: z.literal("sign-up"), email, password: passwordSchema }),
]);

export async function POST(request: Request) {
  try {
    checkWebsiteAccountOrigin(request);
    const parsed = inputSchema.safeParse(await readWebsiteAccountBody(request));
    if (!parsed.success) throw new PortalError(passwordRequirementsError(parsed.error));
    const input = parsed.data;
    try {
      await assertPortalWorkspaceHost(request, input.workspaceId);
    } catch {
      throw new PortalError("This account is unavailable on this website.", 403);
    }

    return await withWorkspaceContext(input.workspaceId, async () => {
      if (input.action === "sign-out") {
        await closeWebsiteCustomerSession(input.workspaceId);
      } else {
        if ((await readPublicWebsitePublication(input.workspaceId)).status !== "published") {
          throw new PortalError("This customer website is unavailable.", 404);
        }
        const key = `website-account:${input.action}`;
        const address = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : undefined;
        if (address && isIP(address)) await portalLimit(`${key}:visitor:${address}`, 40);
        await portalLimit(`${key}:email:${input.email}`, 10);
        await openWebsiteCustomerSession(input.workspaceId, input.action, input.email, input.password);
      }
      return Response.json({ ok: true }, { headers: portalHeaders });
    });
  } catch (error) {
    return portalError(error);
  }
}
