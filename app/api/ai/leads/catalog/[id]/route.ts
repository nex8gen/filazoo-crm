import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { readLeadCatalogCompanyDetails } from "@/lib/data/ai-lead-catalog";

const headers = { "Cache-Control": "private, no-store" };
const contactPageSchema = z.coerce.number().int().min(1).max(10000);

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const viewer = await getWorkspaceViewer();
    if (!viewer) return Response.json({ error: "Sign in to an active workspace." }, { status: 401, headers });
    if (!viewer.subscriptionActive) return Response.json({ error: "An active subscription is required." }, { status: 403, headers });

    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return Response.json({ error: "Choose a valid directory company." }, { status: 400, headers });

    const contactPage = contactPageSchema.safeParse(new URL(request.url).searchParams.get("contactPage") ?? 1);
    if (!contactPage.success) return Response.json({ error: "Choose a valid contact page." }, { status: 400, headers });

    const details = await readLeadCatalogCompanyDetails(viewer, id, contactPage.data, request.signal);
    if (!details) return Response.json({ error: "This directory company is no longer available." }, { status: 404, headers });
    return Response.json({ details }, { headers });
  } catch (error) {
    if (!request.signal.aborted) console.error("Directory company details lookup failed", { name: error instanceof Error ? error.name : "UnknownError" });
    return Response.json({ error: "Company details could not be loaded." }, { status: 503, headers });
  }
}
