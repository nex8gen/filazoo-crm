import { isIP } from "node:net";
import { z } from "zod";
import { PortalError, portalError, portalHeaders } from "@/lib/data/customer-portal";
import { assertPortalWorkspaceHost } from "@/lib/data/portal-domain-routing";
import { readPublicWebsitePublication } from "@/lib/data/public-website";
import { readWebsiteGuestChat, sendWebsiteGuestMessage } from "@/lib/data/website-guest-chat";
import { portalWebsiteDesign, websiteChatEnabled } from "@/lib/portal-website-design";
import { checkWebsiteAccountOrigin, readWebsiteJsonBody } from "@/lib/website-account-request";
import { withWorkspaceContext } from "@/lib/workspace-context";
import { workspaceIdSchema } from "@/lib/workspaces";

const workspaceId = workspaceIdSchema.transform(id => id.toLowerCase());
const sendSchema = z.object({
  workspaceId,
  id: z.uuid(),
  body: z.string().trim().min(1).max(4000).refine(body => body.isWellFormed() && !body.includes("\0")),
});

async function assertWebsiteChatAvailable(request: Request, id: string) {
  try {
    await assertPortalWorkspaceHost(request, id);
  } catch {
    throw new PortalError("Chat is unavailable on this website.", 403);
  }
  const publication = await readPublicWebsitePublication(id);
  if (publication.status !== "published" || !websiteChatEnabled(portalWebsiteDesign(publication.design))) {
    throw new PortalError("Chat is unavailable on this website.", 404);
  }
}

export async function GET(request: Request) {
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") throw new PortalError("Invalid request origin.", 403);
    const requested = workspaceId.safeParse(new URL(request.url).searchParams.get("workspaceId"));
    if (!requested.success) throw new PortalError("Invalid website.");
    const id = requested.data;
    await assertWebsiteChatAvailable(request, id);
    return await withWorkspaceContext(id, async () => {
      const messages = await readWebsiteGuestChat(id);
      return Response.json({ messages }, { headers: portalHeaders });
    });
  } catch (error) {
    return portalError(error);
  }
}

export async function POST(request: Request) {
  try {
    checkWebsiteAccountOrigin(request);
    // An escaped JSON character can occupy up to six bytes.
    const invalid = "Enter a message of 1 to 4,000 characters.";
    const parsed = sendSchema.safeParse(await readWebsiteJsonBody(request, { maxBytes: 25_000, invalid, tooLong: "This message is too long." }));
    if (!parsed.success) throw new PortalError(invalid);
    const input = parsed.data;
    await assertWebsiteChatAvailable(request, input.workspaceId);
    const address = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : undefined;
    return await withWorkspaceContext(input.workspaceId, async () => {
      const messages = await sendWebsiteGuestMessage(input.workspaceId, input.id, input.body, address && isIP(address) ? address : undefined);
      return Response.json({ messages }, { headers: portalHeaders });
    });
  } catch (error) {
    return portalError(error);
  }
}
