import { getWorkspaceViewer } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { readWebsitePerformance } from "@/lib/data/website-performance";
import { withWorkspaceViewer } from "@/lib/workspace-context";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const viewer = await getWorkspaceViewer();
    if (!viewer) return new Response(null, { status: 401, headers });
    if (new URL(request.url).searchParams.get("workspace") !== viewer.workspaceId) {
      return new Response(null, { status: 409, headers });
    }
    if (!await workspaceHasFeature(viewer.workspaceId, "website")) {
      return new Response(null, { status: 403, headers });
    }
    const measurements = await withWorkspaceViewer(viewer, readWebsitePerformance);
    return Response.json(measurements, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
