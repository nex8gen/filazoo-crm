import { notFound } from "next/navigation";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { getPortalDesign } from "@/lib/data/portal-design";
import { readWebsiteCatalog } from "@/lib/data/website-catalog";
import { getWorkspaceLogo } from "@/lib/data/workspace-logo";
import { canManagePortal } from "@/lib/portal-design";
import { portalLibraryThemes, portalThemeIdSchema } from "@/lib/portal-themes";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { PortalBuilder } from "@/components/portal-builder";
export const metadata = { title: "Edit website theme" };
export default async function ThemeEditorPage({ params, searchParams }: { params: Promise<{ themeId: string }>; searchParams: Promise<{ page?: string | string[]; template?: string | string[] }> }) {
  const viewer = await requireWorkspaceMember();
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  const [{ themeId }, { page, template }] = await Promise.all([params, searchParams]);
  if (!portalThemeIdSchema.safeParse(themeId).success) notFound();
  const [view, catalog, workspaceLogo] = await withWorkspaceViewer(viewer, () => Promise.all([
    getPortalDesign(viewer.workspaceName),
    readWebsiteCatalog(viewer.workspaceId, { preview: true }).catch(() => ({ products: [], page: 1, hasNextPage: false })),
    getWorkspaceLogo(viewer.workspaceId),
  ]));
  const theme = portalLibraryThemes(view).find(item => item.id === themeId);
  if (!theme) notFound();
  const pageId = typeof page === "string" ? page : undefined;
  const templateId = typeof template === "string" ? template : undefined;
  return <PortalBuilder key={`${viewer.workspaceId}:${themeId}:${pageId ?? "home"}:${templateId ?? ""}`} initial={{ ...view, draft: theme.design }} initialPageId={pageId} initialTemplateId={templateId}
    themeId={themeId} themeName={theme.name} catalog={catalog} canWrite={canManagePortal(viewer.role)} workspaceName={viewer.workspaceName} workspaceLogo={workspaceLogo} />;
}
