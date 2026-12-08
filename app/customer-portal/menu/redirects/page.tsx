import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { WebsiteRedirectManager } from "@/components/website-redirect-manager";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { getPortalDesign } from "@/lib/data/portal-design";
import { canManagePortal } from "@/lib/portal-design";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const metadata = { title: "URL redirects" };

export default async function WebsiteRedirectPage() {
  const viewer = await requireWorkspaceMember();
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  const view = await withWorkspaceViewer(viewer, () => getPortalDesign(viewer.workspaceName));
  return <WebsiteRedirectManager key={viewer.workspaceId} initial={view} canWrite={canManagePortal(viewer.role)} />;
}
