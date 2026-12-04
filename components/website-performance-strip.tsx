"use client";

import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sparkline } from "@/components/ui/sparkline";
import { DEFAULT_WEBSITE_PERFORMANCE_PERIOD, WEBSITE_PERFORMANCE_PERIODS, type WebsitePerformancePeriod, type WebsitePerformanceSummary } from "@/lib/website-performance";

const metricLabels = [
  ["lcp_ms", "LCP P75"],
  ["inp_ms", "INP P75"],
  ["cls", "Cumulative Layout Shift"],
  ["sessions", "Sessions"],
] as const;

export function WebsitePerformanceStrip({ workspaceId, published, initial }: {
  workspaceId?: string;
  published: boolean;
  initial?: WebsitePerformanceSummary | null;
}) {
  const { language, t } = useLanguage();
  const [selectedPeriod, setSelectedPeriod] = useState<WebsitePerformancePeriod>();
  const period = selectedPeriod ?? DEFAULT_WEBSITE_PERFORMANCE_PERIOD;
  const [live, setLive] = useState<{ workspaceId: string; period: WebsitePerformancePeriod; initial: typeof initial; data: WebsitePerformanceSummary | null }>();
  const initialForPeriod = period === DEFAULT_WEBSITE_PERFORMANCE_PERIOD ? initial : undefined;

  useEffect(() => {
    if (!published || !workspaceId) return;
    const scope = { workspaceId, period, initial };
    const url = `/api/customer-portal/website-performance?workspace=${encodeURIComponent(workspaceId)}&days=${period}`;
    let pending: AbortController | undefined;
    let lastRequestAt = 0;

    async function refresh() {
      if (pending || document.visibilityState !== "visible" || Date.now() - lastRequestAt < 1000) return;
      const controller = new window.AbortController();
      pending = controller;
      lastRequestAt = Date.now();
      try {
        const response = await window.fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) {
          if ([401, 403, 409].includes(response.status)) {
            if (!controller.signal.aborted) setLive({ ...scope, data: null });
            return;
          }
          throw new Error("Website analytics request failed");
        }
        const data: WebsitePerformanceSummary = await response.json();
        if (!Array.isArray(data.trend)) throw new Error("Website analytics response is missing trends");
        if (!controller.signal.aborted) setLive({ ...scope, data });
      } catch {
        if (!controller.signal.aborted) {
          setLive(current => {
            const hasSnapshot = current?.workspaceId === scope.workspaceId && current.period === period && current.initial === initial;
            return hasSnapshot || initialForPeriod ? current : { ...scope, data: null };
          });
        }
      } finally {
        pending = undefined;
      }
    }

    if (selectedPeriod !== undefined || !initialForPeriod) void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [initial, initialForPeriod, period, published, selectedPeriod, workspaceId]);

  const snapshot = live?.workspaceId === workspaceId && live?.period === period && live.initial === initial ? live.data : initialForPeriod;
  const measurements = published ? snapshot : undefined;
  const values = {
    lcp_ms: measurements?.lcp_ms == null ? null : `${(measurements.lcp_ms / 1000).toLocaleString(language, { maximumFractionDigits: 2 })} s`,
    inp_ms: measurements?.inp_ms == null ? null : `${measurements.inp_ms.toLocaleString(language, { maximumFractionDigits: 0 })} ms`,
    cls: measurements?.cls?.toLocaleString(language, { maximumFractionDigits: 3 }) ?? null,
    sessions: measurements?.sessions.toLocaleString(language) ?? null,
  };
  const loading = published && Boolean(workspaceId) && measurements === undefined;
  const emptyLabel = t(loading ? "Loading analytics…" : measurements === null ? "Analytics unavailable" : "No data");

  return <section className="ptl-performance" aria-label={t("Website performance")}>
    <div className="ptl-performance-period">
      <Select value={period} disabled={!published || !workspaceId} onValueChange={value => { if (value !== null) setSelectedPeriod(value); }}>
        <SelectTrigger className="ptl-performance-trigger" size="sm" aria-label={t("Website analytics period")}>
          <CalendarDays aria-hidden="true" className="size-3.5" /><SelectValue />
        </SelectTrigger>
        <SelectContent>
          {WEBSITE_PERFORMANCE_PERIODS.map(option => <SelectItem key={option} value={option}>{t(`${option} days`)}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
    <dl aria-busy={loading}>{metricLabels.map(([metric, metricLabel]) => {
      const label = t(metricLabel);
      const value = values[metric];
      return <div key={metric} className="ptl-performance-metric">
        <dt title={label}>{label}</dt>
        <dd>{value === null ? <><span aria-hidden="true">&mdash;</span><span className="ptl-no-data">{emptyLabel}</span></> : <>
          <span className="ptl-performance-value">{value}</span>
          {measurements?.trend.length ? <Sparkline points={measurements.trend.map(point => point[metric])} className="ptl-performance-sparkline" label={t("Daily trend for {metric}").replace("{metric}", label)} /> : null}
        </>}</dd>
      </div>;
    })}</dl>
  </section>;
}
