import "server-only";
import { AiPolicyError } from "@/lib/ai-policy";
import { assertAiCustomerAccess, AiCustomerAccessError } from "@/lib/ai/customer-access";
import { hasAiProvider } from "@/lib/ai/provider-credentials";
import type { WorkspaceViewer } from "@/lib/auth";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { createSupabaseAdmin } from "@/lib/supabase/admin";

export async function mobileDraftPolicy(viewer: WorkspaceViewer) {
  if (viewer.role === "viewer") throw new AiPolicyError("This workspace role cannot prepare replies.");
  const policy = await requireAiFeature("email", "customers", "emails");
  if (policy.actions.emailDrafts === "deny") throw new AiPolicyError("AI drafting is disabled in this workspace.");
  return policy;
}

export async function mobileOverviewPolicy(viewer: WorkspaceViewer, scope: "team" | "mine") {
  if (scope === "team" && viewer.role !== "admin") throw new AiCustomerAccessError("Team-wide AI sales analysis requires an administrator.");
  const policy = await requireAiFeature("chat", "customers");
  if (!policy.data.billing && !policy.data.tasks) throw new AiPolicyError("Sales and follow-up data are disabled in this workspace's AI settings.");
  return policy;
}

async function mobileAiAvailable(check: () => Promise<void>) {
  if (!hasAiProvider()) return false;
  try {
    await check();
    return true;
  } catch (error) {
    if (!(error instanceof AiPolicyError) && !(error instanceof AiCustomerAccessError)) {
      console.warn("Unable to verify mobile AI availability.");
    }
    return false;
  }
}

export async function canDraftMobileReply(viewer: WorkspaceViewer, accountId?: string | null) {
  if (viewer.role !== "admin" && !accountId) return false;
  return mobileAiAvailable(async () => {
    await mobileDraftPolicy(viewer);
    if (viewer.role !== "admin") await assertAiCustomerAccess(viewer, accountId!, createSupabaseAdmin());
  });
}

export function canAskMobileOverview(viewer: WorkspaceViewer, scope: "team" | "mine") {
  return mobileAiAvailable(async () => { await mobileOverviewPolicy(viewer, scope); });
}

export function canAskMobileAccount(viewer: WorkspaceViewer, accountId: string) {
  return mobileAiAvailable(async () => {
    await requireAiFeature("chat", "customers");
    if (viewer.role !== "admin") await assertAiCustomerAccess(viewer, accountId, createSupabaseAdmin());
  });
}
