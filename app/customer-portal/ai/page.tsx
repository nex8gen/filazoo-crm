import { notFound, redirect } from "next/navigation";
import { PortalBuilder } from "@/components/portal-builder";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { getPortalDesign } from "@/lib/data/portal-design";
import { canManagePortal } from "@/lib/portal-design";
import { websiteAiTheme } from "@/lib/portal-themes";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const metadata = { title: "AI website editor" };

export default async function WebsiteAiEditorPage() {
  const viewer = await requireWorkspaceMember();
  if (!canManagePortal(viewer.role)) redirect("/customer-portal");
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) {
    return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  }

  const view = await withWorkspaceViewer(viewer, () => getPortalDesign(viewer.workspaceName));
  const theme = websiteAiTheme(view, viewer.workspaceName);
  if (!theme) notFound();

  return <PortalBuilder key={`${viewer.workspaceId}:${theme.id}`} initial={{ ...view, draft: theme.design }}
    themeId={theme.id} themeName={theme.name} canWrite workspaceName={viewer.workspaceName}
    withAi />;
}
