import { canAskMobileOverview } from "@/lib/mobile/assistant-policy";
import { mobileJson, withMobileWorkspace } from "@/lib/mobile/auth";
import { canReadMobileTeamOverview, getMobileSalesOverview } from "@/lib/mobile/sales";

export async function GET(request: Request) {
  return withMobileWorkspace(request, async (viewer) => {
    const scope = new URL(request.url).searchParams.get("scope") ?? "mine";
    if (scope !== "team" && scope !== "mine") return mobileJson({ error: "Unknown overview scope." }, 400);
    if (scope === "team" && !canReadMobileTeamOverview(viewer)) return mobileJson({ error: "Team overview is unavailable for this role." }, 403);
    try {
      const [summary, canAsk] = await Promise.all([getMobileSalesOverview(viewer, scope), canAskMobileOverview(viewer, scope)]);
      return mobileJson({ ...summary, canAsk });
    } catch {
      return mobileJson({ error: "Unable to load the sales overview. Please try again." }, 503);
    }
  });
}
