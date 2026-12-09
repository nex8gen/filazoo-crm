import "server-only";
import { analyticsDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { getAiSettings } from "../data/ai-settings.ts";
import { getWorkspaceSettings } from "../data/workspace-settings.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { AiCustomerAccessError } from "./customer-access.ts";

type DataPolicy = AiPolicy["data"];
export type OwnerCoverage = { status: "complete" | "partial" | "unavailable" | "disabled"; scanned: number; matching: number | null };
export type OwnerSource<T> = { rows: T[]; coverage: OwnerCoverage };
type Page = { data: unknown[] | null; count: number | null; error: unknown };
export type OwnerHomeData = {
  db: ReturnType<typeof createSupabaseAdmin>;
  allowed: (key: keyof DataPolicy) => boolean;
  today: string;
  day: (value: Date | string) => string;
  timezone: string;
  deadline: AbortSignal;
};

export const confirmedOrderStates = ["confirmed", "in_production", "shipped", "completed"];

/** Callers supply a stable ordering and an exact count on the same filtered query. */
export async function scanOwnerRows<T>(enabled: boolean, page: (from: number, to: number) => PromiseLike<Page>, limit = 1_500): Promise<OwnerSource<T>> {
  const rows: T[] = [];
  let matching: number | null = null;
  const result = (status: OwnerCoverage["status"]): OwnerSource<T> => ({ rows, coverage: { status, scanned: rows.length, matching } });
  if (!enabled) return result("disabled");

  try {
    while (rows.length < limit) {
      const { data, count, error } = await page(rows.length, Math.min(rows.length + 250, limit) - 1);
      if (error || !data) return result(rows.length ? "partial" : "unavailable");
      if (matching !== null && count !== matching) return result("partial");
      matching = count;
      rows.push(...data as T[]);
      if (matching !== null && rows.length >= matching) return result(rows.length === matching ? "complete" : "partial");
      if (!data.length) return result("partial");
    }
    return result("partial");
  } catch {
    return result(rows.length ? "partial" : "unavailable");
  }
}

export async function withOwnerHomeData<T>(viewer: WorkspaceViewer, dataPolicy: DataPolicy, now: Date, signal: AbortSignal | undefined, work: (data: OwnerHomeData) => Promise<T>): Promise<T> {
  if (viewer.role !== "admin" || viewer.id !== viewer.ownerId) throw new AiCustomerAccessError("Only the current workspace owner can run this workspace review.");
  signal?.throwIfAborted();
  return withWorkspaceViewer(viewer, async () => {
    const [{ policy }, { timezone }] = await Promise.all([getAiSettings(), getWorkspaceSettings()]);
    signal?.throwIfAborted();
    const allowed = (key: keyof DataPolicy) => policy.enabled && policy.data[key] && dataPolicy[key];
    const day = (value: Date | string) => analyticsDay(value, timezone);
    const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000);
    const report = await work({ db: createSupabaseAdmin(), allowed, today: day(now), day, timezone, deadline });
    signal?.throwIfAborted();
    return report;
  });
}
