"use client";

import { useLanguage } from "@/components/language-provider";
import type { PlanId } from "@/lib/billing/plans";
import { zhCNMarketingPlanNames } from "@/lib/i18n-marketing-pricing";

export function MarketingPlanName({ id, name }: { id: PlanId; name: string }) {
  const { language } = useLanguage();
  return <span data-no-translate>{language === "zh-CN" ? zhCNMarketingPlanNames[id] : name}</span>;
}
