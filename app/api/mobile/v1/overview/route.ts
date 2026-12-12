import { canAskMobileOverview } from "@/lib/mobile/assistant-policy";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { MobileOverviewDateError, canReadMobileTeamOverview, getMobileSalesOverview } from "@/lib/mobile/sales";

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const params = new URL(request.url).searchParams;
    const scope = params.get("scope") ?? "mine";
    const through = params.get("through") ?? undefined;
    const from = params.get("from") ?? undefined;
    if (scope !== "team" && scope !== "mine") return mobileJson({ error: "Unknown overview scope." }, 400);
    if (scope === "team" && !canReadMobileTeamOverview(viewer)) return mobileJson({ error: "Team overview is unavailable for this role." }, 403);
    try {
      const [summary, canAsk] = await Promise.all([getMobileSalesOverview(viewer, scope, through, from), canAskMobileOverview(viewer, scope)]);
      return mobileJson({ ...summary, canAsk });
    } catch (error) {
      if (error instanceof MobileOverviewDateError) return mobileJson({ error: error.message }, 400);
      return mobileJson({ error: "Unable to load the sales overview. Please try again." }, 503);
    }
  });
}
