import type { WorkspaceViewer } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { portalDomainSettings } from "@/lib/data/portal-domains";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { PortalDomainSettings } from "@/components/portal-domain-settings";

export async function PortalDomainSettingsSection({ viewer, embedded = false }: { viewer: WorkspaceViewer; embedded?: boolean }) {
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) {
    return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} headingLevel={embedded ? 2 : 1} />;
  }
  const settings = await withWorkspaceViewer(viewer, portalDomainSettings);
  return <PortalDomainSettings key={viewer.workspaceId} {...settings} canWrite={viewer.role === "admin"} embedded={embedded} />;
}
