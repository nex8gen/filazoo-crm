import { getWorkspaceViewer } from "@/lib/auth";
import { aiFailureResponse } from "@/lib/ai/failure-server";
import { AiPolicyError } from "@/lib/ai-policy";
import { LeadError, prepareLeadProfile } from "@/lib/data/ai-leads";

export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: Request) {
  const viewer = await getWorkspaceViewer();
  if (!viewer) return Response.json({ error: "Sign in to an active workspace." }, { status: 401, headers });
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Open AI Leads in this CRM to prepare targeting." }, { status: 403, headers });
  try {
    const raw = await request.text();
    if (raw.length > 10000) throw new LeadError("Product description is too long.");
    let body: unknown;
    try { body = JSON.parse(raw); }
    catch { return Response.json({ error: "Choose valid product information." }, { status: 400, headers }); }
    return Response.json({ profile: await prepareLeadProfile(viewer, body) }, { headers });
  } catch (error) {
    if (error instanceof LeadError) return Response.json({ error: error.message }, { status: error.status, headers });
    if (error instanceof AiPolicyError) return Response.json({ error: error.message }, { status: 403, headers });
    return aiFailureResponse(error, "AI buyer profile", { status: 503, headers });
  }
}
