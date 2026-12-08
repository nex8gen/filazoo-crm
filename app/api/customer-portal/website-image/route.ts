import { getWorkspaceViewer } from "@/lib/auth";
import { requireWorkspaceFeature, WorkspaceFeatureUnavailableError } from "@/lib/billing/feature-access";
import { readWebsiteImageFile, readWebsiteImageForm } from "@/lib/data/website-image-upload";
import { storeWebsiteImage, WebsiteImageError, websiteImageWorkspaceId } from "@/lib/data/website-images";
import { canManagePortal } from "@/lib/portal-design";
import { withWorkspaceViewer } from "@/lib/workspace-context";

const headers = { "Cache-Control": "private, no-store" };

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return error("Open the website editor in this CRM to add an image.", 403);
  }

  try {
    const viewer = await getWorkspaceViewer();
    if (!viewer) return error("Sign in to your workspace.", 401);
    if (!viewer.subscriptionActive || !canManagePortal(viewer.role)) {
      return error("Only workspace administrators on an active plan can add website images.", 403);
    }

    return await withWorkspaceViewer(viewer, async () => {
      await requireWorkspaceFeature(viewer.workspaceId, "website");
      const workspaceId = await websiteImageWorkspaceId(viewer.workspaceId);
      if (!workspaceId) return error("Unable to verify the workspace for this website image.", 503);

      const form = await readWebsiteImageForm(request, "Choose an image to upload.");
      const image = await readWebsiteImageFile(form);
      const kind = form.get("kind") === "favicon" ? "favicon" : "image";
      const imageUrl = await storeWebsiteImage(workspaceId, image, kind);
      return Response.json({ imageUrl }, { headers });
    });
  } catch (cause) {
    if (cause instanceof WebsiteImageError) return error(cause.message, cause.status);
    if (cause instanceof WorkspaceFeatureUnavailableError) return error(cause.message, 403);
    return error("Could not upload the website image. Try again.", 503);
  }
}
