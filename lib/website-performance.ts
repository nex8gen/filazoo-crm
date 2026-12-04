export const WEBSITE_PERFORMANCE_PERIODS = [7, 14, 30] as const;
export const DEFAULT_WEBSITE_PERFORMANCE_PERIOD = 30;

export type WebsitePerformancePeriod = typeof WEBSITE_PERFORMANCE_PERIODS[number];

type WebsitePerformanceMetrics = {
  lcp_ms: number | null;
  inp_ms: number | null;
  cls: number | null;
  sessions: number;
};

export type WebsitePerformanceSummary = WebsitePerformanceMetrics & {
  trend: WebsitePerformanceMetrics[];
};
