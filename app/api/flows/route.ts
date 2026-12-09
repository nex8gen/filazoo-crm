import { requireWorkspaceMember } from "@/lib/auth";
import { WorkspaceFeatureUnavailableError } from "@/lib/billing/feature-access";
import { createFlow, listWorkspaceFlows } from "@/lib/data/flows";
import { flowInputSchema } from "@/lib/flows";
import { DormantAudienceAccessError } from "@/lib/data/flow-audience";

export async function GET() {
  await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  try {
    return Response.json({ ok: true, flows: await listWorkspaceFlows() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "Unable to load workflows." }, { status: error instanceof WorkspaceFeatureUnavailableError ? error.status : 500 });
  }
}

export async function POST(request: Request) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const parsed = flowInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: parsed.error.issues[0]?.message || "Invalid workflow." }, { status: 400 });
  try {
    return Response.json({ ok: true, flow: await createFlow(viewer.id, parsed.data) }, { status: 201 });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "Unable to create workflow." }, { status: error instanceof WorkspaceFeatureUnavailableError ? error.status : error instanceof DormantAudienceAccessError ? 403 : 500 });
  }
}
