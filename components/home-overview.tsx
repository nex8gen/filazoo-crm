"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { Check, Pencil, RefreshCw } from "lucide-react";
import { HomeDateRange, homeRangeLabel } from "@/components/home-date-range";
import { useLanguage } from "@/components/language-provider";
import { Card, CardContent } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Sparkline } from "@/components/ui/sparkline";
import { useHomeMetrics } from "@/components/use-home-metrics";
import { analyticsChange, analyticsDay } from "@/lib/analytics-dashboard";
import type { HomeData, HomeRange } from "@/lib/home";
import { defaultHomeMetrics, homeMetricValue, replaceHomeMetric, type HomeMetricId, type HomeValuePoint } from "@/lib/home-metrics";
import surfaces from "./analytics-surface.module.css";

const HomeMetricChart = dynamic(() => import("@/components/home-metric-chart").then(module => module.HomeMetricChart), {
  loading: () => <Skeleton className="h-60" />,
});
const HomeSalesTrend = dynamic(() => import("@/components/home-sales-trend").then(module => module.HomeSalesTrend), {
  loading: () => <Skeleton className={`${surfaces.chartSurface} min-h-52`} />,
});

const definitions: Record<HomeMetricId, { label: string; title: string; description: string; sources: string[] }> = {
  newCompanies: { label: "Leads", title: "Leads over time", description: "New customer accounts added in the selected period.", sources: ["Customers"] },
  orders: { label: "Confirmed orders", title: "Orders over time", description: "Confirmed orders, excluding drafts and cancellations.", sources: ["Customers", "Orders"] },
  sales: { label: "Confirmed sales", title: "Sales over time", description: "Total value of confirmed orders", sources: ["Customers", "Orders"] },
  averageOrderValue: { label: "Average order value", title: "Average order value over time", description: "Confirmed sales divided by confirmed orders", sources: ["Customers", "Orders"] },
  conversionRate: { label: "Lead conversion", title: "Lead-to-order conversion", description: "Share of new leads with a confirmed order in the same period.", sources: ["Customers", "Orders"] },
  emailsSent: { label: "Emails sent", title: "Emails sent over time", description: "Successfully sent CRM emails.", sources: ["Sent emails"] },
  wonCustomers: { label: "Customers won", title: "Current customer pipeline", description: "Current stages across all time; historical win dates are unavailable.", sources: ["Customers"] },
  replyTime: { label: "Average reply time", title: "Average reply time", description: "Time from a customer email to the next recorded reply.", sources: [] },
};
const secondaryMetricIds = ["orders", "conversionRate", "replyTime", "newCompanies", "emailsSent", "wonCustomers"] as const satisfies readonly HomeMetricId[];
const stageLabels: Record<string, string> = { new: "New", contacted: "Contacted", replied: "Replied", interested: "Interested", big_order: "Big order", won: "Won", lost: "Lost" };

function secondaryMetrics(saved: HomeMetricId[]): HomeMetricId[] {
  const custom = saved.some((id, index) => id !== defaultHomeMetrics[index]);
  const selected = custom ? saved.filter(id => id !== "sales" && id !== "averageOrderValue") : [];
  return [...new Set([...selected, ...secondaryMetricIds])].slice(0, 4);
}

function Change({ current, previous, locale, noPriorLabel, comparisonLabel }: {
  current: number | null; previous: number | null; locale: string; noPriorLabel: string; comparisonLabel: string;
}) {
  const change = current === null || previous === null ? null : analyticsChange(current, previous);
  if (change === null) return <span className="text-xs text-muted-foreground" title={noPriorLabel}>—</span>;
  const label = new Intl.NumberFormat(locale, { maximumFractionDigits: 1, signDisplay: "exceptZero", style: "percent" }).format(change / 100);
  return <span title={comparisonLabel} className={`text-xs font-medium tabular-nums ${change > 0 ? "text-primary" : change < 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{label}</span>;
}

export function HomeOverview({ data, refreshing, onRangeChange, onRefresh, team }: { data: HomeData; refreshing: boolean; onRangeChange: (range: HomeRange) => void; onRefresh: () => void; team?: ReactNode }) {
  const { language, t } = useLanguage();
  const [editing, setEditing] = useState<HomeMetricId | null>(null);
  const preferences = useHomeMetrics(data.preferenceKey);
  const { report } = data;
  const { timezone, sales, range, previousRange } = report;
  const locale = language === "zh-CN" ? "zh-CN" : "en-GB";
  const currency = preferences.currency && sales.currencies.includes(preferences.currency) ? preferences.currency : sales.defaultCurrency;
  const today = analyticsDay(data.asOf, timezone);
  const currentLabel = t(homeRangeLabel(range, today, locale));
  const previousLabel = t(homeRangeLabel(previousRange, today, locale));
  const metrics = secondaryMetrics(preferences.metrics);
  const number = new Intl.NumberFormat(locale);
  const money = new Intl.NumberFormat(language === "zh-CN" ? locale : "en-US", { style: "currency", currency, maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const hours = new Intl.NumberFormat(locale, { style: "unit", unit: "hour", maximumFractionDigits: 1 });
  const minutes = new Intl.NumberFormat(locale, { style: "unit", unit: "minute", maximumFractionDigits: 0, signDisplay: "exceptZero" });
  const salesReady = definitions.sales.sources.every(source => !data.unavailable.includes(source));
  const currencySales = sales.byCurrency[currency];

  function renderSparkline(points: HomeValuePoint[] | null, label: string, ready: boolean) {
    if (!ready) return <span className="home-overview-trend-empty">{t("Trend unavailable")}</span>;
    const values = points?.map(point => point.available === false ? null : point.current) ?? [];
    if (!values.some(value => value !== null)) return <span className="home-overview-trend-empty">{t("No trend data")}</span>;
    return <Sparkline points={values} label={label} className="home-overview-sparkline" />;
  }

  function renderMetric(id: HomeMetricId, index?: number) {
    const metric = definitions[id];
    const snapshot = id === "wonCustomers";
    const reply = id === "replyTime";
    const ready = reply ? report.replyTime?.status === "available" : metric.sources.every(source => !data.unavailable.includes(source));
    const { current, previous, points } = homeMetricValue(report, id, currency);
    const monetary = id === "sales" || id === "averageOrderValue";
    const format = (value: number | null) => value === null ? "—" : monetary ? money.format(value / 100) : id === "conversionRate" ? percent.format(value / 100) : reply ? hours.format(value) : number.format(value);
    const value = ready ? format(current) : "—";
    const comparisonLabel = t("Compared with the previous equal-length period");
    const minutesDelta = current === null || previous === null ? null : Math.round((current - previous) * 60);
    const comparison = ready && !snapshot ? reply ? minutesDelta === null ? null : <span title={comparisonLabel} className={`text-xs font-medium tabular-nums ${minutesDelta < 0 ? "text-primary" : minutesDelta > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{minutes.format(minutesDelta)}</span>
      : <Change current={current} previous={previous} locale={locale} noPriorLabel={t("No prior activity")} comparisonLabel={comparisonLabel} /> : null;
    const label = t(metric.label);
    const editLabel = editing === id ? t("Done editing metric") : `${t("Choose a metric")} · ${label}`;

    return <Card key={index ?? id} size="sm" className={`${surfaces.surface} overflow-visible p-0 ring-0`}>
      <Popover onOpenChange={open => { if (!open) setEditing(current => current === id ? null : current); }}>
        <PopoverTrigger openOnHover delay={180} closeDelay={200} className="home-overview-metric" title={t("Open detailed analysis")}>
          <span className="home-overview-label">{label}</span>
          <span className="home-overview-summary">
            <span className="home-overview-value"><strong>{value}</strong>{comparison}</span>
            {!snapshot ? renderSparkline(points, t(reply ? "Average reply time trend" : metric.title), ready) : null}
          </span>
          {snapshot && ready ? <span className="text-xs text-muted-foreground">{t("Current")}</span> : null}
        </PopoverTrigger>
        <PopoverContent align="center" side="bottom" sideOffset={10} className="home-metric-popup !w-[min(600px,calc(100vw-2rem))] !gap-0 !rounded-xl !p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3"><strong className="text-3xl font-semibold tracking-tight tabular-nums">{value}</strong>{comparison}</div>
              <PopoverTitle className="mt-2 text-sm">{t(metric.title)}</PopoverTitle>
              <PopoverDescription className="mt-1 text-xs leading-5">{t(metric.description)}{monetary ? ` · ${currency}` : ""}</PopoverDescription>
            </div>
            {index !== undefined ? <button type="button" onClick={() => setEditing(current => current === id ? null : id)} aria-label={editLabel} aria-expanded={editing === id} className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">{editing === id ? <Check className="size-4" /> : <Pencil className="size-4" />}</button> : null}
          </div>
          {editing === id && index !== undefined ? <div className="mt-5 border-t pt-4">
            <p className="mb-3 text-xs font-medium">{t("Choose a metric")}</p>
            <div role="group" aria-label={t("Available metrics")} className="grid grid-cols-2 gap-2">
              {secondaryMetricIds.map(option => <button key={option} type="button" aria-pressed={id === option} onClick={() => {
                preferences.save({ metrics: replaceHomeMetric(metrics, index, option), currency });
                setEditing(null);
              }} className={`flex min-h-9 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs ${id === option ? "border-primary/30 bg-brand-soft text-primary" : "border-border hover:bg-muted"}`}>
                {t(definitions[option].label)}{id === option ? <Check className="size-3.5 shrink-0" /> : null}
              </button>)}
            </div>
          </div> : reply ? <div className="mt-4 space-y-2 text-xs text-muted-foreground">
            <p>{t("Only verified customer email pairs within each reporting period are counted.")}</p>
            <p>{!ready ? t("Reply time is unavailable for this period.") : current === null ? t("No verified reply pairs in this period.") : <>{t("Recorded reply pairs")} <strong className="text-foreground">{number.format(report.replyTime?.currentCount ?? 0)}</strong></>}</p>
            {ready && points?.some(point => point.current !== null || point.previous !== null) ? <HomeMetricChart points={points} currentLabel={currentLabel} previousLabel={previousLabel} asOf={data.asOf} format="hours" /> : null}
          </div> : !ready ? <p role="status" className="py-10 text-center text-sm text-muted-foreground">{t("This report is unavailable. Refresh to retry.")}</p>
            : snapshot ? <div className="mt-5 space-y-3">{report.stages.map(row => <div key={row.stage} className="grid grid-cols-[80px_1fr_35px] items-center gap-3 text-xs">
              <span className="text-muted-foreground">{t(stageLabels[row.stage])}</span><span className="h-2 overflow-hidden rounded-full bg-muted"><span className={`block h-full rounded-full ${row.stage === "won" ? "bg-primary" : "bg-[#8ecbe6]"}`} style={{ width: `${row.count / Math.max(1, ...report.stages.map(stage => stage.count)) * 100}%` }} /></span><span className="text-right font-medium tabular-nums">{number.format(row.count)}</span>
            </div>)}</div>
            : points ? <div className="mt-4"><HomeMetricChart points={points} currentLabel={currentLabel} previousLabel={previousLabel} asOf={data.asOf} format={monetary ? "money" : id === "conversionRate" ? "percent" : "count"} currency={currency} /></div> : null}
        </PopoverContent>
      </Popover>
    </Card>;
  }

  return <section className="home-overview" aria-label={t("Sales at a glance")} aria-busy={refreshing}>
    <div className="home-overview-controls">
      <div className="home-overview-date">
        <HomeDateRange range={range} minDate={report.minDate} asOf={data.asOf} timezone={timezone} disabled={refreshing} onChange={onRangeChange} />
        <span className="px-2.5 py-1 text-xs text-muted-foreground">{t(data.isAdmin ? "All activity" : "Your activity")}</span>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {sales.currencies.length > 1 ? <select aria-label={t("Sales currency")} value={currency} onChange={event => preferences.save({ metrics: preferences.metrics, currency: event.target.value })} className="h-8 rounded-md border bg-card px-2 text-xs">
          {sales.currencies.map(value => <option key={value} value={value}>{value}</option>)}
        </select> : null}
        <button type="button" onClick={onRefresh} disabled={refreshing} aria-label={t("Refresh Home data")} className="home-overview-refresh"><RefreshCw className={`size-3.5 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} /></button>
      </div>
    </div>
    <div className="home-overview-content">
      <div className="home-overview-metrics" data-group="primary">
        {renderMetric("sales")}
        <Card size="sm" className={`${surfaces.surface} gap-0 py-0 ring-0`}>
          <CardContent className="home-overview-metric">
            <span className="home-overview-label">{t("Yesterday’s sales")}</span>
            <span className="home-overview-summary">
              <span className="home-overview-value"><strong>{salesReady ? money.format(currencySales.yesterdaySales / 100) : "—"}</strong></span>
              {renderSparkline(currencySales.yesterdaySalesTrend, t("Daily sales for the seven days through yesterday"), salesReady)}
            </span>
            <time className="text-xs text-muted-foreground" dateTime={sales.yesterdayDate}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(sales.yesterdayDate))}</time>
          </CardContent>
        </Card>
        {renderMetric("averageOrderValue")}
      </div>
      <div className="home-overview-metrics" data-group="secondary">
        {metrics.map((id, index) => renderMetric(id, index))}
      </div>
      <HomeSalesTrend points={currencySales.salesTrend} currentLabel={currentLabel} previousLabel={previousLabel} asOf={data.asOf} currency={currency} available={salesReady} bucketDays={report.bucketDays} selectedTo={range.to} previousTo={previousRange.to} />
      {team}
    </div>
  </section>;
}
