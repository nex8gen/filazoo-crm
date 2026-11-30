"use client";

import { useState } from "react";
import { ArrowRight, Check, Layers3, Sparkles, Sprout, UsersRound } from "lucide-react";
import { MarketingPlanName } from "@/components/marketing/marketing-plan-name";
import { formatCredits, MICROS_PER_CREDIT } from "@/lib/billing/credits";
import { planIncludesFeature } from "@/lib/billing/features";
import { plans, planPrice, type BillingPeriod, type PlanId } from "@/lib/billing/plans";
import { MARKETING_APP_ORIGIN } from "@/lib/marketing";
import styles from "./pricing.module.css";

const planDetails = {
  starter: { icon: Sprout, audience: "For an owner managing a book of business." },
  pro: { icon: Sparkles, audience: "For two teammates sharing email and follow-ups." },
  business: { icon: Layers3, audience: "For teams with bigger catalogs and more customer activity." },
};

const number = new Intl.NumberFormat("en-US");
const money = (fen: number) => `¥${number.format(fen / 100)}`;

function signupLink(plan: PlanId, period: BillingPeriod) {
  const checkout = new URLSearchParams({ new: "1", plan, period });
  const signup = new URLSearchParams({ next: `/subscribe?${checkout}` });
  return `${MARKETING_APP_ORIGIN}/signup?${signup}`;
}

const billingPeriods: { value: BillingPeriod; label: string }[] = [
  { value: "monthly", label: "Monthly" },
  { value: "annual", label: "Annual" },
];

export function PlanCards() {
  const [period, setPeriod] = useState<BillingPeriod>("monthly");
  const annual = period === "annual";

  return <>
    <fieldset className={styles.billingPicker} aria-label="Billing period">
      {billingPeriods.map(({ value, label }) => (
        <label key={value} className={styles.billingOption}>
          <input type="radio" name="billing-period" value={value} checked={period === value} onChange={() => setPeriod(value)} />
          <span>{label}{value === "annual" && <small>Lower monthly rate</small>}</span>
        </label>
      ))}
    </fieldset>
    <div className={styles.planGrid}>
      {plans.map(plan => {
        const { icon: Icon, audience } = planDetails[plan.id];
        const price = planPrice(plan, period);
        return (
          <article className={styles.planCard} data-featured={plan.id === "pro" || undefined} key={plan.id} aria-labelledby={`plan-${plan.id}`}>
            <div className={styles.planIcon}><Icon size={20} aria-hidden="true" /></div>
            <h2 id={`plan-${plan.id}`}><MarketingPlanName id={plan.id} name={plan.name} /></h2>
            <p className={styles.planAudience}>{audience}</p>
            <div className={styles.priceBlock}>
              <p className={styles.price}><strong>{money(price.monthlyFen)}</strong><span> / month</span></p>
              <p className={styles.charge}>{money(price.amountFen)} {annual ? "CNY billed annually" : "CNY billed monthly"}</p>
            </div>
            <a className={styles.planButton} href={signupLink(plan.id, period)}>{`Choose ${plan.name}`}<ArrowRight size={17} aria-hidden="true" /></a>
            <ul className={styles.planLimits}>
              <li><UsersRound size={16} aria-hidden="true" /><span><strong>{plan.members}</strong> {plan.members === 1 ? "user included" : "users included"}</span></li>
              <li><Sparkles size={16} aria-hidden="true" /><span><strong>{formatCredits(plan.credits * MICROS_PER_CREDIT)}</strong> AI credits / month</span></li>
              <li><Check size={16} aria-hidden="true" /><span><strong>{number.format(plan.companies)}</strong> customer companies</span></li>
              {planIncludesFeature(plan.id, "workflow") ? <li><Check size={16} aria-hidden="true" /><span><strong>{number.format(plan.workflowEmails)}</strong> workflow emails / month</span></li> : null}
            </ul>
          </article>
        );
      })}
    </div>
  </>;
}
