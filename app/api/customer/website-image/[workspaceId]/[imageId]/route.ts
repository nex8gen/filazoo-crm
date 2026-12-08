import { getWorkspaceViewer } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { assertPortalWorkspaceHost } from "@/lib/data/portal-domain-routing";
import { getPortalDesign } from "@/lib/data/portal-design";
import { getPublicWebsite } from "@/lib/data/public-website";
import { readWebsiteImage, websiteImageWorkspaceId, websiteUsesImage } from "@/lib/data/website-images";
import { canManagePortal } from "@/lib/portal-design";
import { isPlatformHost, portalRequestHost } from "@/lib/portal-domains";
import { portalLibraryThemes } from "@/lib/portal-themes";
import { websiteImageFile, websiteImagePath, websiteImagePathPattern } from "@/lib/website-image";
import { withWorkspaceViewer } from "@/lib/workspace-context";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, { params }: { params: Promise<{ workspaceId: string; imageId: string }> }) {
  const { workspaceId, imageId } = await params;
  const unavailable = () => new Response(null, { status: 404, headers });
  const imageUrl = websiteImagePath(workspaceId, imageId);
  if (!websiteImagePathPattern.test(imageUrl)) return unavailable();
  try {
    await assertPortalWorkspaceHost(request, workspaceId);
    const website = await getPublicWebsite(workspaceId);
    if (!website || !websiteUsesImage(website, imageUrl)) {
      const hostname = portalRequestHost(request.headers.get("host") || new URL(request.url).host);
      if (!isPlatformHost(hostname)) return unavailable();
      const viewer = await getWorkspaceViewer();
      if (!viewer?.subscriptionActive || await websiteImageWorkspaceId(viewer.workspaceId) !== workspaceId
        || !await workspaceHasFeature(viewer.workspaceId, "website")) return unavailable();
      if (!canManagePortal(viewer.role)) {
        const view = await withWorkspaceViewer(viewer, () => getPortalDesign(viewer.workspaceName));
        if (!portalLibraryThemes(view).some(theme => websiteUsesImage(theme.design, imageUrl))) return unavailable();
      }
    }
    const image = await readWebsiteImage(workspaceId, imageId);
    if (!image) return unavailable();
    return new Response(image, { headers: { ...headers, "Content-Type": websiteImageFile(imageId).contentType } });
  } catch {
    return unavailable();
  }
}
