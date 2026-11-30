import { hasAiProvider } from "@/lib/ai/provider-credentials";
import { requireWorkspaceMember } from "@/lib/auth";
import { runAutomationDiagnostics } from "@/lib/automation-diagnostics";
import { workflowUnavailableResponse } from "@/lib/data/workflow-access";

export async function POST() {
  const viewer = await requireWorkspaceMember();
  const unavailable = await workflowUnavailableResponse(viewer.workspaceId);
  if (unavailable) return unavailable;
  return Response.json({ ...runAutomationDiagnostics(), timestamp: new Date().toISOString(), liveSending: false, aiMode: hasAiProvider() ? "vercel-ai-gateway" : "unconfigured" }, { headers: { "Cache-Control": "no-store" } });
}
