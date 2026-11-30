import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { portalDomainSettings } from "@/lib/data/portal-domains";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { PortalDomainSettings } from "@/components/portal-domain-settings";

export const metadata = { title: "Website domain" };
export default async function Page() {
  const viewer = await requireWorkspaceMember();
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  const settings = await withWorkspaceViewer(viewer, portalDomainSettings);
  return <PortalDomainSettings key={viewer.workspaceId} {...settings} canWrite={viewer.role === "admin"} />;
}
