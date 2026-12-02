"use client";

import { useId } from "react";
import { HomeMetricChart } from "@/components/home-metric-chart";
import { useLanguage } from "@/components/language-provider";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { shiftDay } from "@/lib/analytics-dashboard";
import type { HomeValuePoint } from "@/lib/home-metrics";
import surfaces from "./analytics-surface.module.css";

type HomeSalesTrendProps = {
  points: HomeValuePoint[];
  currentLabel: string;
  previousLabel: string;
  asOf: string;
  currency: string;
  available: boolean;
  bucketDays?: number;
  selectedTo?: string;
  previousTo?: string;
};

export function HomeSalesTrend({ points, currentLabel, previousLabel, asOf, currency, available, bucketDays = 1, selectedTo, previousTo }: HomeSalesTrendProps) {
  const titleId = useId();
  const { language, t } = useLanguage();
  const chinese = language === "zh-CN";
  const title = chinese ? "累计销售额" : "Cumulative sales";
  const hasPoints = available && points.some(point => (point.available !== false && point.current !== null) || point.previous !== null);

  let selectedTotal = 0;
  let previousTotal = 0;
  function bucketEnd(day: string, rangeEnd?: string) {
    if (bucketDays <= 1 || day.includes("T")) return day;
    const date = shiftDay(day, bucketDays - 1);
    return rangeEnd && date > rangeEnd ? rangeEnd : date;
  }
  const cumulative = hasPoints ? points.map(point => {
    const current = point.available === false || point.current === null ? null : (selectedTotal += point.current);
    const previous = point.previous === null ? null : (previousTotal += point.previous);
    return { ...point, date: bucketEnd(point.date, selectedTo), previousDate: bucketEnd(point.previousDate, previousTo), current, previous };
  }) : [];

  return <Card size="sm" role="region" aria-labelledby={titleId} className={`${surfaces.chartSurface} gap-0 py-0 ring-0`}>
    <CardHeader className="pt-3">
      <h3 id={titleId} className="text-sm font-medium">{title} <span className="ml-1 text-xs font-normal text-muted-foreground">{currency}</span></h3>
    </CardHeader>
    <CardContent>
      {hasPoints ? <HomeMetricChart points={cumulative} currentLabel={currentLabel} previousLabel={previousLabel} asOf={asOf} currency={currency} format="money" size="compact" label={title} />
        : <p role="status" className="grid min-h-44 place-items-center text-center text-xs text-muted-foreground">
          {available ? (chinese ? "所选日期暂无销售数据。" : "No sales data for these dates.") : t("This report is unavailable. Refresh to retry.")}
        </p>}
    </CardContent>
  </Card>;
}
