import { requireWorkspaceMember } from "@/lib/auth";
import { workflowUnavailableResponse } from "@/lib/data/workflow-access";
import { resolveEmailFlowScope } from "@/lib/data/email-flows";
import { listEmailFlows } from "@/lib/data/flows";

export async function GET(request: Request) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  const unavailable = await workflowUnavailableResponse(viewer.workspaceId);
  if (unavailable) return unavailable;
  try {
    const scope = await resolveEmailFlowScope(Object.fromEntries(new URL(request.url).searchParams));
    return Response.json({ ok: true, flows: await listEmailFlows(scope) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "Unable to load email workflows." }, { status: 400 });
  }
}
