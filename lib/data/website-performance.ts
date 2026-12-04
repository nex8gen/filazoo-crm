import "server-only";
import { createSupabaseAdmin } from "../supabase/admin";
import { DEFAULT_WEBSITE_PERFORMANCE_PERIOD, type WebsitePerformancePeriod, type WebsitePerformanceSummary } from "../website-performance";
import { withWorkspaceContext } from "../workspace-context";

export type { WebsitePerformanceSummary } from "../website-performance";

type PerformanceEvent = { kind: "session" | "LCP" | "INP" | "CLS"; id: string; value?: number };

export async function recordWebsitePerformance(workspaceId: string, event: PerformanceEvent, rateKey: string): Promise<boolean> {
  return withWorkspaceContext(workspaceId, async () => {
    const { data, error } = await createSupabaseAdmin().rpc("record_workspace_website_performance", {
      p_kind: event.kind,
      p_sample_id: event.id,
      p_value: event.value ?? null,
      p_rate_key: rateKey,
    });
    if (error) throw error;
    return data === true;
  });
}

/** Run under the authenticated viewer's workspace context. */
export async function readWebsitePerformance(days: WebsitePerformancePeriod = DEFAULT_WEBSITE_PERFORMANCE_PERIOD): Promise<WebsitePerformanceSummary> {
  const db = createSupabaseAdmin();
  const { data, error } = await db
    .rpc("read_workspace_website_performance_period", { p_days: days })
    .single<WebsitePerformanceSummary>();
  if (!error) return data;
  if (error.code !== "PGRST202" || days !== DEFAULT_WEBSITE_PERFORMANCE_PERIOD) throw error;

  // Keep the existing totals available while the new RPC rolls out.
  const { data: totals, error: totalsError } = await db.rpc("read_workspace_website_performance")
    .single<Omit<WebsitePerformanceSummary, "trend">>();
  if (totalsError) throw totalsError;
  return { ...totals, trend: [] };
}
