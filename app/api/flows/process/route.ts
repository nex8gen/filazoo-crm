import { requireWorkspaceMember } from "@/lib/auth";
import { workflowUnavailableResponse } from "@/lib/data/workflow-access";
import { processDueFlowRuns } from "@/lib/data/flow-runtime";

export const maxDuration = 300;

export async function POST() {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const unavailable = await workflowUnavailableResponse(viewer.workspaceId);
  if (unavailable) return unavailable;
  const results = await processDueFlowRuns(5, { budgetMs: 180_000, actionDeadline: Date.now() + 240_000 });
  return Response.json({ ok: true, processed: results.length, results }, { headers: { "Cache-Control": "no-store" } });
}
