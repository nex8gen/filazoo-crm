import { getWorkspaceViewer } from "@/lib/auth";
import { assertPortalWorkspaceHost } from "@/lib/data/portal-domain-routing";
import { workspaceWebsitePath } from "@/lib/data/public-website";
import { readWebsiteCatalogImage } from "@/lib/data/website-catalog";
import { isPlatformHost, portalRequestHost } from "@/lib/portal-domains";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { workspaceIdSchema } from "@/lib/workspaces";

const headers = {
  "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
};

export async function GET(request: Request, { params }: { params: Promise<{ workspaceId: string; sku: string }> }) {
  const { workspaceId, sku } = await params;
  const unavailable = () => new Response(null, { status: 404, headers });
  if (!workspaceIdSchema.safeParse(workspaceId).success) return unavailable();
  try {
    await assertPortalWorkspaceHost(request, workspaceId);
    const url = new URL(request.url);
    const preview = url.searchParams.get("preview") === "1";

    if (preview) {
      if (!isPlatformHost(portalRequestHost(request.headers.get("host") || url.host))) return unavailable();
      const viewer = await getWorkspaceViewer();
      if (!viewer?.subscriptionActive || await workspaceWebsitePath(viewer.workspaceId) !== `/website/${workspaceId}`) return unavailable();
      const image = await withWorkspaceViewer(viewer, () => readWebsiteCatalogImage(viewer.workspaceId, sku, true));
      return image ? new Response(image.bytes, { headers: { ...headers, "Content-Type": image.contentType } }) : unavailable();
    }

    const image = await readWebsiteCatalogImage(workspaceId, sku);
    return image ? new Response(image.bytes, { headers: { ...headers, "Content-Type": image.contentType } }) : unavailable();
  } catch { return unavailable(); }
}
