import { getWorkspaceViewer } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { readWebsitePerformance } from "@/lib/data/website-performance";
import { DEFAULT_WEBSITE_PERFORMANCE_PERIOD, WEBSITE_PERFORMANCE_PERIODS } from "@/lib/website-performance";
import { withWorkspaceViewer } from "@/lib/workspace-context";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const viewer = await getWorkspaceViewer();
    if (!viewer) return new Response(null, { status: 401, headers });
    const { searchParams } = new URL(request.url);
    if (searchParams.get("workspace") !== viewer.workspaceId) {
      return new Response(null, { status: 409, headers });
    }
    if (!await workspaceHasFeature(viewer.workspaceId, "website")) {
      return new Response(null, { status: 403, headers });
    }
    const requestedDays = searchParams.getAll("days");
    const days = requestedDays.length === 0
      ? DEFAULT_WEBSITE_PERFORMANCE_PERIOD
      : WEBSITE_PERFORMANCE_PERIODS.find(period => String(period) === requestedDays[0]);
    if (!days || requestedDays.length > 1) return new Response(null, { status: 400, headers });

    const measurements = await withWorkspaceViewer(viewer, () => readWebsitePerformance(days));
    return Response.json(measurements, { headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
