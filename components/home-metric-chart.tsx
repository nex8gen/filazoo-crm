"use client";

import { AnalyticsTrendPlot, type TrendPoint } from "@/components/ui/analytics-chart-card";
import { useLanguage } from "@/components/language-provider";
import type { HomeValuePoint } from "@/lib/home-metrics";
import styles from "./analytics-trends.module.css";

type HomeMetricChartProps = {
  points: HomeValuePoint[];
  currentLabel: string;
  previousLabel: string;
  asOf: string;
  format?: "count" | "money" | "percent" | "hours";
  currency?: string;
  size?: "full" | "compact" | "sparkline";
  label?: string;
};

export function HomeMetricChart({ points, currentLabel, previousLabel, asOf, format = "count", currency = "USD", size = "full", label }: HomeMetricChartProps) {
  const { language, t } = useLanguage();
  const locale = language === "zh-CN" ? "zh-CN" : "en-GB";
  const day = new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "numeric", month: "short" });
  const hour = new Intl.DateTimeFormat(locale, { timeZone: "Asia/Shanghai", hour: "numeric", hour12: true });
  const bucketHour = new Intl.DateTimeFormat(locale, { timeZone: "UTC", hour: "numeric", hour12: true });
  const valueFormatter = new Intl.NumberFormat(language === "zh-CN" ? "zh-CN" : "en-US", format === "money"
    ? { style: "currency", currency, maximumFractionDigits: 2 }
    : format === "percent" ? { style: "percent", maximumFractionDigits: 1 }
    : format === "hours" ? { style: "unit", unit: "hour", maximumFractionDigits: 1 } : undefined);
  const formatValue = (value: number) => valueFormatter.format(format === "money" || format === "percent" ? value / 100 : value);
  const dateLabel = (value: string, localHour?: number) => (!value.includes("T") ? day : localHour === undefined ? hour : bucketHour).format(new Date(value));
  const asOfTime = Date.parse(asOf);
  const data: TrendPoint[] = points.map(point => {
    const tick = dateLabel(point.date, point.localHour);
    return {
      tick,
      period: `${currentLabel} · ${tick}`,
      value: (point.available ?? (!point.date.includes("T") || Date.parse(point.date) <= asOfTime)) ? point.current : null,
      previousPeriod: `${previousLabel} · ${dateLabel(point.previousDate, point.localHour)}`,
      previous: point.previous,
    };
  });

  if (size === "sparkline") return <AnalyticsTrendPlot data={data} currentLabel={currentLabel} formatValue={formatValue}
    label={label ?? `${currentLabel} ${t("Trend")}`} size="sparkline" />;

  return <div className={styles.card}>
    <AnalyticsTrendPlot data={data} currentLabel={currentLabel} previousLabel={previousLabel} formatValue={formatValue}
      label={label ?? t("Selected period compared with previous period")} size={size} showDots={format === "hours" || (size === "compact" && data.length <= 14)} />
    <div className={styles.legend}>
      <span><i aria-hidden="true" />{currentLabel}</span>
      <span><i aria-hidden="true" data-previous />{previousLabel}</span>
    </div>
    <table className="sr-only">
      <caption>{label ?? t("Chart values for selected and previous periods")}</caption>
      <thead><tr><th scope="col">{t("Selected date / hour")}</th><th scope="col">{t("Selected")}</th><th scope="col">{t("Previous date / hour")}</th><th scope="col">{t("Previous")}</th></tr></thead>
      <tbody>{data.map((point, index) => <tr key={points[index].date}>
        <th scope="row">{points[index].date}</th><td>{point.value === null ? "—" : formatValue(point.value)}</td>
        <td>{points[index].previousDate}</td><td>{point.previous === null ? "—" : formatValue(point.previous)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
