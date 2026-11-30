import "server-only";
import { workspaceSubscription } from "./data.ts";
import { planIncludesFeature, workspaceFeatures, type WorkspaceFeature } from "./features.ts";

export class WorkspaceFeatureUnavailableError extends Error {
  readonly status = 403;

  constructor(feature: WorkspaceFeature) {
    super(`Upgrade to Pro to use ${workspaceFeatures[feature].label.toLowerCase()}.`);
    this.name = "WorkspaceFeatureUnavailableError";
  }
}

export async function workspaceHasFeature(workspaceId: string, feature: WorkspaceFeature) {
  // The background worker supports installations that predate workspace billing.
  if (workspaceId === "legacy") return true;
  const subscription = await workspaceSubscription(workspaceId);
  return subscription.activePlan
    ? planIncludesFeature(subscription.activePlan, feature)
    : subscription.grandfathered;
}

export async function requireWorkspaceFeature(workspaceId: string, feature: WorkspaceFeature) {
  if (!(await workspaceHasFeature(workspaceId, feature))) {
    throw new WorkspaceFeatureUnavailableError(feature);
  }
}
