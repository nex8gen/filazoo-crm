"use client";

import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, CalendarDays, ChartNoAxesCombined, Minus } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sparkline } from "@/components/ui/sparkline";
import { companyListAnalytics } from "@/lib/company-list-analytics";
import type { Company } from "@/lib/types";
import { companyListBucketAnalytics, type CompanyAnalyticsBucket } from "@/lib/company-list";
import surfaces from "./analytics-surface.module.css";
import "./company-list-analytics.css";

export function CompanyListAnalytics({ companies = [], buckets, asOf }: { companies?: Company[]; buckets?: CompanyAnalyticsBucket[]; asOf: string }) {
  const [period, setPeriod] = useState("7");
  const metrics = useMemo(() => buckets ? companyListBucketAnalytics(buckets, Number(period)) : companyListAnalytics(companies, Number(period), asOf), [companies, buckets, period, asOf]);
  const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

  return <section aria-label="Company and customer analytics" className="company-analytics-strip">
    <div className="company-analytics-period">
      <h2 className="company-analytics-heading"><ChartNoAxesCombined aria-hidden="true" />Overview</h2>
      <Select value={period} onValueChange={value => { if (value) setPeriod(value); }}>
        <SelectTrigger aria-label="Analytics period" className="company-analytics-period-trigger">
          <CalendarDays aria-hidden="true" className="size-3.5" /><SelectValue />
        </SelectTrigger>
        <SelectContent><SelectItem value="7">7 days</SelectItem><SelectItem value="30">30 days</SelectItem><SelectItem value="90">90 days</SelectItem></SelectContent>
      </Select>
    </div>
    <div className="company-analytics-metrics">
      {metrics.map(metric => <article key={metric.label} className={surfaces.kpi} title={`${metric.detail} Compared with companies added in the preceding ${period} days. Solid line: selected period; dotted line: preceding period. Search and filters apply.`}>
        <div className={surfaces.kpiText}>
          <h3 className={surfaces.title}>{metric.label}</h3>
          <div className={surfaces.readout}>
            <strong>{number.format(metric.value)}{metric.percentage ? "%" : ""}</strong>
            <span className={surfaces.change} data-up={metric.change !== null && metric.change > 0} title={metric.change === null ? "No previous baseline" : "Compared with the previous period"} aria-label={metric.change === null ? "No previous baseline" : `${number.format(Math.abs(metric.change))}% ${metric.change >= 0 ? "increase" : "decrease"} compared with the preceding period`}>
              {metric.change === null ? <Minus aria-hidden="true" size={12} /> : metric.change > 0 ? <ArrowUpRight aria-hidden="true" size={12} /> : metric.change < 0 ? <ArrowDownRight aria-hidden="true" size={12} /> : null}
              {metric.change !== null && `${number.format(Math.abs(metric.change))}%`}
            </span>
          </div>
        </div>
        <Sparkline points={metric.points} previousPoints={metric.previousPoints} className="company-analytics-sparkline" />
      </article>)}
    </div>
  </section>;
}
