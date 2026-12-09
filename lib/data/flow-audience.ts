import "server-only";
import type { WorkspaceViewer } from "../auth.ts";
import type { FlowInput } from "../flows.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";

export class DormantAudienceAccessError extends Error {}

export async function isActiveDormantAudienceAdmin(userId: string) {
  const { data } = await createSupabaseAdmin().from("workspace_members").select("role,activated_at")
    .eq("user_id", userId).maybeSingle().throwOnError();
  return data?.role === "admin" && Boolean(data.activated_at);
}

export async function validateDormantAudience(
  viewer: Pick<WorkspaceViewer, "id" | "role">,
  flow: Pick<FlowInput, "triggerType" | "triggerConfig">,
  ownerId = viewer.id,
) {
  if (flow.triggerConfig.dormantAudience !== "workspace") return;
  if (flow.triggerType !== "dormant_customer" || flow.triggerConfig.flowScope) {
    throw new DormantAudienceAccessError("Workspace-wide inactivity requires an inactivity workflow without an email or company scope.");
  }
  if (viewer.role !== "admin") {
    throw new DormantAudienceAccessError("Only a workspace administrator can use a workspace-wide inactivity audience.");
  }
  if (!await isActiveDormantAudienceAdmin(ownerId)) {
    throw new DormantAudienceAccessError("A workspace-wide inactivity workflow must be owned by an active workspace administrator.");
  }
}
