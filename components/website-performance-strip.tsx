"use client";

import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import type { WebsitePerformanceSummary } from "@/lib/data/website-performance";

export function WebsitePerformanceStrip({ workspaceId, published, initial }: {
  workspaceId?: string;
  published: boolean;
  initial?: WebsitePerformanceSummary | null;
}) {
  const { language } = useLanguage();
  const [live, setLive] = useState<{ workspaceId: string; initial: typeof initial; data: WebsitePerformanceSummary }>();

  useEffect(() => {
    if (!published || !workspaceId) return;
    const url = `/api/customer-portal/website-performance?workspace=${encodeURIComponent(workspaceId)}`;
    let pending: AbortController | undefined;
    let lastRequestAt = 0;

    async function refresh() {
      if (!workspaceId || pending || document.visibilityState !== "visible" || Date.now() - lastRequestAt < 1000) return;
      const controller = new window.AbortController();
      pending = controller;
      lastRequestAt = Date.now();
      try {
        const response = await window.fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const data: WebsitePerformanceSummary = await response.json();
        if (!controller.signal.aborted) setLive({ workspaceId, initial, data });
      } catch { /* Keep the latest value and retry when the tab is next refreshed. */ }
      finally { pending = undefined; }
    }

    const timer = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [initial, published, workspaceId]);

  const snapshot = live && live.workspaceId === workspaceId && live.initial === initial ? live.data : initial;
  const measurements = published ? snapshot : undefined;
  const metrics = [
    { label: "LCP P75", value: measurements?.lcp_ms == null ? null : `${(measurements.lcp_ms / 1000).toLocaleString(language, { maximumFractionDigits: 2 })} s` },
    { label: "INP P75", value: measurements?.inp_ms == null ? null : `${measurements.inp_ms.toLocaleString(language, { maximumFractionDigits: 0 })} ms` },
    { label: "Cumulative Layout Shift", value: measurements?.cls?.toLocaleString(language, { maximumFractionDigits: 3 }) ?? null },
    { label: "Sessions", value: measurements?.sessions.toLocaleString(language) ?? null },
  ];
  const emptyLabel = measurements === null ? "Analytics unavailable" : "No data";

  return <div className="ptl-performance" aria-label="Website performance, last 30 days">
    <div className="ptl-performance-period"><CalendarDays aria-hidden="true" /><span>30 days</span></div>
    <dl>{metrics.map(({ label, value }) => <div key={label} className="ptl-performance-metric">
      <dt>{label}</dt>
      <dd>{value ?? <><span aria-hidden="true">&mdash;</span><span className="ptl-no-data">{emptyLabel}</span></>}</dd>
    </div>)}</dl>
  </div>;
}
