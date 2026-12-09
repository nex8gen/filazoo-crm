import { notFound } from "next/navigation";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { WebsiteContentManager } from "@/components/website-content-manager";
import { WebsiteMenusManager } from "@/components/website-menus-manager";
import { WebsitePagesManager } from "@/components/website-pages-manager";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { getPortalDesign } from "@/lib/data/portal-design";
import { connectedPortalOrigin } from "@/lib/data/portal-domain-routing";
import { workspaceWebsitePath } from "@/lib/data/public-website";
import { getWorkspaceLogo } from "@/lib/data/workspace-logo";
import { canManagePortal } from "@/lib/portal-design";
import { websiteContentSections } from "@/lib/website-content";
import { isSharedWebsitePage, workspaceWebsiteTheme } from "@/lib/website-shared-content";
import { withWorkspaceViewer } from "@/lib/workspace-context";

type PageProps = { params: Promise<{ section: string }>; searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

export async function generateMetadata({ params }: PageProps) {
  const { section } = await params;
  return { title: websiteContentSections.find(item => item.id === section)?.label ?? "Website" };
}

export default async function WebsiteContentPage({ params, searchParams }: PageProps) {
  const [{ section: id }, { menu, page, mode }] = await Promise.all([params, searchParams]);
  const section = websiteContentSections.find(item => item.id === id);
  if (!section) notFound();
  const viewer = await requireWorkspaceMember();
  if (!await workspaceHasFeature(viewer.workspaceId, "website")) return <PlanUpgradeBanner feature="website" workspaceId={viewer.workspaceId} />;
  const [view, publicWebsitePath, connectedOrigin] = await withWorkspaceViewer(viewer, () => Promise.all([
    getPortalDesign(viewer.workspaceName),
    section.id === "menu" ? undefined : workspaceWebsitePath(viewer.workspaceId),
    section.id === "pages" ? connectedPortalOrigin().catch(() => undefined) : undefined,
  ]));
  const canWrite = canManagePortal(viewer.role);
  if (section.id === "menu") {
    if (menu !== undefined && (typeof menu !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(menu))) notFound();
    return <WebsiteMenusManager key={`${viewer.workspaceId}:${menu ?? "list"}`} initial={view} menuId={menu} canWrite={canWrite} />;
  }
  if (section.id === "pages") {
    if (page !== undefined && (typeof page !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(page) || !isSharedWebsitePage({ id: page }))) notFound();
    if (mode === "preview" && page) {
      const { design } = workspaceWebsiteTheme(view);
      const { portalWebsiteDesign, withWorkspaceWebsiteLogo } = await import("@/lib/portal-website-design");
      if (!portalWebsiteDesign(design).pages.some(item => item.id === page)) notFound();
      const { PortalWebsite } = await import("@/components/portal-website");
      const workspaceLogo = await withWorkspaceViewer(viewer, () => getWorkspaceLogo(viewer.workspaceId));
      return <div className="h-dvh"><PortalWebsite design={withWorkspaceWebsiteLogo(design, workspaceLogo)} page={page === "home" ? "home" : `pages/${page}`} preview /></div>;
    }
    if (mode !== undefined && (mode !== "create" || page !== undefined || !canWrite)) notFound();
    return <WebsitePagesManager key={`${viewer.workspaceId}:${mode ? "create" : page === undefined ? "list" : `page:${page}`}`}
      initial={view} canWrite={canWrite} publicWebsitePath={connectedOrigin ?? publicWebsitePath}
      websiteUrl={connectedOrigin ?? (publicWebsitePath && process.env.NEXT_PUBLIC_APP_URL ? new URL(publicWebsitePath, process.env.NEXT_PUBLIC_APP_URL).href : publicWebsitePath)}
      pageId={page} create={mode === "create"} />;
  }
  return <WebsiteContentManager key={`${viewer.workspaceId}:${section.id}`} section={section} initial={view}
    canWrite={canWrite} publicWebsitePath={publicWebsitePath} />;
}
