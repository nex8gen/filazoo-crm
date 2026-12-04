import "server-only";
import { createSupabaseAdmin } from "../supabase/admin";
import { withWorkspaceContext } from "../workspace-context";

export type WebsitePerformanceSummary = {
  lcp_ms: number | null;
  inp_ms: number | null;
  cls: number | null;
  sessions: number;
};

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
export async function readWebsitePerformance(): Promise<WebsitePerformanceSummary> {
  const { data, error } = await createSupabaseAdmin().rpc("read_workspace_website_performance").single<WebsitePerformanceSummary>();
  if (error) throw error;
  return data;
}
