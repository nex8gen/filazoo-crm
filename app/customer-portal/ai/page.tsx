import { notFound, redirect } from "next/navigation";
import { PortalBuilder } from "@/components/portal-builder";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { getPortalDesign } from "@/lib/data/portal-design";
import { readWebsiteCatalog } from "@/lib/data/website-catalog";
import { getWorkspaceLogo } from "@/lib/data/workspace-logo";
import { canManagePortal } from "@/lib/portal-design";
import { websiteAiTheme } from "@/lib/portal-themes";
import { portalWebsiteDesign } from "@/lib/portal-website-design";
import { withWebsiteContent, workspaceWebsiteTheme } from "@/lib/website-shared-content";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const metadata = { title: "AI website editor" };

export default async function WebsiteAiEditorPage() {
  const viewer = await requireWorkspaceMember();
  if (!canManagePortal(viewer.role)) redirect("/customer-portal");
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) {
    return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  }

  const [view, catalog, workspaceLogo] = await withWorkspaceViewer(viewer, () => Promise.all([
    getPortalDesign(viewer.workspaceName),
    readWebsiteCatalog(viewer.workspaceId, { preview: true }).catch(() => ({ products: [], page: 1, hasNextPage: false })),
    getWorkspaceLogo(viewer.workspaceId),
  ]));
  const theme = websiteAiTheme(view, viewer.workspaceName);
  if (!theme) notFound();
  const draft = theme.updatedAt ? theme.design : withWebsiteContent(theme.design, portalWebsiteDesign(workspaceWebsiteTheme(view).design));

  return <PortalBuilder key={`${viewer.workspaceId}:${theme.id}`} initial={{ ...view, draft }}
    themeId={theme.id} themeName={theme.name} catalog={catalog} canWrite workspaceName={viewer.workspaceName} workspaceLogo={workspaceLogo}
    withAi />;
}
