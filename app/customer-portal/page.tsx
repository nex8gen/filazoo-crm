import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { getPortalDesign } from "@/lib/data/portal-design";
import { canManagePortal } from "@/lib/portal-design";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { PortalThemeLibrary } from "@/components/portal-theme-library";
import { portalDomainSettings } from "@/lib/data/portal-domains";
import { workspaceWebsitePath } from "@/lib/data/public-website";
import { readWebsiteCatalog } from "@/lib/data/website-catalog";
import { readWebsitePerformance } from "@/lib/data/website-performance";
import { getWorkspaceLogo } from "@/lib/data/workspace-logo";

export const metadata = { title: "Website" };

export default async function PortalBuilderPage() {
  const viewer = await requireWorkspaceMember();
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  const [design, domain, publicWebsitePath, performance, catalog, workspaceLogo] = await withWorkspaceViewer(viewer, () => Promise.all([
    getPortalDesign(viewer.workspaceName),
    portalDomainSettings().then(settings => ({ domain: settings.domain, hostingReady: settings.hostingReady, available: true })).catch(() => ({ domain: null, hostingReady: false, available: false })),
    workspaceWebsitePath(viewer.workspaceId),
    readWebsitePerformance().catch(() => null),
    readWebsiteCatalog(viewer.workspaceId, { preview: true }).catch(() => ({ products: [], page: 1, hasNextPage: false })),
    getWorkspaceLogo(viewer.workspaceId),
  ]));
  return <PortalThemeLibrary key={viewer.workspaceId} initial={design} domainSettings={domain} publicWebsitePath={publicWebsitePath} workspaceId={viewer.workspaceId} performance={performance} catalog={catalog} canWrite={canManagePortal(viewer.role)} workspaceName={viewer.workspaceName} workspaceLogo={workspaceLogo} />;
}
