import "server-only";
import { getWorkspaceViewer } from "../auth.ts";
import { requireWorkspaceFeature, WorkspaceFeatureUnavailableError, workspaceHasFeature } from "../billing/feature-access.ts";
import { createSupabaseControl } from "../supabase/control.ts";
import { currentWorkspaceContext } from "../workspace-context.ts";

export async function workflowUnavailableResponse(workspaceId: string) {
  try {
    await requireWorkspaceFeature(workspaceId, "workflow");
  } catch (error) {
    if (!(error instanceof WorkspaceFeatureUnavailableError)) throw error;
    return Response.json({ ok: false, error: error.message }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
  }
}

/** Signed webhooks and CLI jobs without a viewer use the original workspace. */
export async function workspaceAllowsFlowRuntime() {
  let workspaceId = currentWorkspaceContext()?.workspaceId;
  if (!workspaceId) {
    const viewer = await getWorkspaceViewer().catch(error => {
      if (error instanceof Error && /outside a request scope/.test(error.message)) return null;
      throw error;
    });
    workspaceId = viewer?.workspaceId;
  }
  if (workspaceId && workspaceId !== "legacy") return workspaceHasFeature(workspaceId, "workflow");
  const { data, error } = await createSupabaseControl().from("workspaces").select("id").eq("is_legacy", true).maybeSingle();
  if (error?.code === "PGRST205" || error?.code === "42P01") return workspaceHasFeature("legacy", "workflow");
  if (error) throw new Error("Unable to verify the workspace for workflow processing.");
  return data ? workspaceHasFeature(data.id, "workflow") : false;
}
