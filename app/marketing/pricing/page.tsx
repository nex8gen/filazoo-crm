import type { Metadata } from "next";
import { ArrowDown, ArrowRight, Check, ChevronDown, CircleCheck, ShieldCheck } from "lucide-react";
import { MarketingFooter, MarketingHeader } from "@/components/marketing/marketing-chrome";
import { MarketingPlanName } from "@/components/marketing/marketing-plan-name";
import { formatCredits, MICROS_PER_CREDIT } from "@/lib/billing/credits";
import { planFeatureGroups, planIncludesFeature, type PlanFeature } from "@/lib/billing/features";
import { plans } from "@/lib/billing/plans";
import { MARKETING_APP_ORIGIN, MARKETING_ORIGIN } from "@/lib/marketing";
import { PlanCards } from "./plan-cards";
import styles from "./pricing.module.css";

const title = "NewAI Pricing | Plans for B2B Sales Teams";
const description = "Compare Starter, Pro and Business workspace plans. See monthly and annual pricing for NewAI CRM, email, sales operations, workflows and AI credits.";

export const metadata: Metadata = {
  metadataBase: new URL(MARKETING_ORIGIN),
  title: { absolute: title },
  description,
  alternates: { canonical: "/pricing" },
  openGraph: { type: "website", siteName: "NewAI", title, description, url: "/pricing" },
};

type Plan = (typeof plans)[number];
const number = new Intl.NumberFormat("en-US");
const limits: { label: string; value: (plan: Plan) => string | number }[] = [
  { label: "Workspace users", value: plan => plan.members },
  { label: "AI credits per month", value: plan => formatCredits(plan.credits * MICROS_PER_CREDIT) },
  { label: "Customer companies", value: plan => number.format(plan.companies) },
  { label: "Catalog products", value: plan => number.format(plan.products) },
  { label: "Connected mailboxes", value: plan => plan.mailboxes },
  { label: "Saved workflows", value: plan => planIncludesFeature(plan.id, "workflow") ? plan.flows : "Unavailable" },
  { label: "Workflow emails per month", value: plan => planIncludesFeature(plan.id, "workflow") ? number.format(plan.workflowEmails) : "Unavailable" },
  { label: "Document storage", value: plan => `${plan.documentBytes / 1_000_000_000} GB` },
];

const featureAvailability: Record<NonNullable<PlanFeature["availability"]>, string> = {
  included: "Included",
  credits: "Uses AI credits",
  connection: "Account required",
  limited: "Limited access",
};

const questions = [
  { question: "Do I pay per user or per workspace?", answer: "You pay for one workspace. Starter includes one user, Pro includes two, and Business includes five. Your workspace shares its AI credit balance, document storage and usage limits." },
  { question: "How does annual billing work?", answer: "The price marked per month is the annual total divided by 12. Annual billing collects the full amount upfront and adds 12 months of access. Monthly billing adds one month at a time." },
  { question: "How do I pay and renew?", answer: "When online checkout is available, it uses Alipay in Chinese yuan (CNY). Workspace owners renew manually in Plan & usage." },
  { question: "How do AI credits work?", answer: "Your workspace uses credits for AI tasks such as drafting email and researching companies. Larger tasks can use more credits. Included credits expire at the end of each subscription month, and your workspace owner can purchase additional credits separately." },
  { question: "What do I need to connect my tools?", answer: "Use an account with your email provider or Lingxing ERP and connect it in NewAI. Shopify and Meta lead capture, and Facebook, Instagram and WhatsApp messaging, are available in existing enabled workspaces." },
];

export default function PricingPage() {
  return (
    <div className={styles.site}>
      <MarketingHeader pricing />
      <main id="marketing-main" tabIndex={-1}>
        <section className={styles.planSection} aria-labelledby="pricing-heading" id="plans">
          <div className={styles.heroDecoration} aria-hidden="true" />
          <div className={styles.container}>
            <div className={styles.heroCopy}>
              <p className={styles.kicker}>NewAI pricing</p>
              <h1 id="pricing-heading">One workspace. <em>Three plans.</em></h1>
              <p>Manage customer relationships, email and orders with the same core tools on every plan. Choose the workspace size and monthly AI credits your team needs.</p>
            </div>
            <PlanCards />
            <div className={styles.planFootnote}>
              <p><ShieldCheck size={17} aria-hidden="true" /> Prices in CNY · Manual renewal</p>
              <a href="#compare-plans">Compare all plans <ArrowDown size={16} aria-hidden="true" /></a>
            </div>
          </div>
        </section>

        <section className={styles.comparisonSection} aria-labelledby="compare-plans" id="comparison">
          <div className={styles.container}>
            <div className={styles.sectionHeading}>
              <p className={styles.kicker}>Workspace capacity</p>
              <h2 id="compare-plans">Compare plans</h2>
              <p>See how much room each workspace gives you for customers, products and automation.</p>
            </div>
            <div className={styles.tableFrame}>
              <table className={styles.comparisonTable}>
                <caption className="sr-only">Workspace capacity by plan</caption>
                <thead>
                  <tr>
                    <th scope="col">Workspace limits</th>
                    {plans.map(plan => <th key={plan.id} scope="col" data-featured={plan.id === "pro" || undefined}><MarketingPlanName id={plan.id} name={plan.name} /></th>)}
                  </tr>
                </thead>
                <tbody>
                  {limits.map(limit => <tr key={limit.label}>
                    <th scope="row">{limit.label}</th>
                    {plans.map(plan => <td key={plan.id} data-featured={plan.id === "pro" || undefined}>{limit.value(plan)}</td>)}
                  </tr>)}
                </tbody>
              </table>
            </div>
            <div className={styles.featureCatalog}>
              <div>
                <h3>Explore the workspace tools</h3>
                <p>See the features included with your workspace and check which ones need a connected account or AI credits.</p>
              </div>
              <div className={styles.featureGroups}>
                {planFeatureGroups.map(group => <details key={group.id} className={styles.featureGroup}>
                  <summary>{group.title}<ChevronDown size={18} aria-hidden="true" /></summary>
                  <ul>
                    {group.features.map(feature => <li key={feature.id}>
                      <Check size={16} aria-hidden="true" />
                      <div><span>{feature.label}</span>{feature.note && <small>{feature.note}</small>}</div>
                      {feature.workspaceFeature || feature.availability || feature.beta ? <span className={styles.featureStatus}>
                        {feature.workspaceFeature ? <><span>Pro and Business</span>{feature.availability || feature.beta ? " · " : null}</> : null}
                        {feature.availability && featureAvailability[feature.availability]}
                        {feature.availability && feature.beta && " · "}
                        {feature.beta && "Beta"}
                      </span> : null}
                    </li>)}
                  </ul>
                </details>)}
              </div>
            </div>
          </div>
        </section>

        <section className={styles.faqSection} aria-labelledby="faq">
          <div className={`${styles.container} ${styles.faqLayout}`}>
            <div className={styles.sectionHeading}>
              <p className={styles.kicker}>Plans and billing</p>
              <h2 id="faq">Frequently asked questions</h2>
            </div>
            <div className={styles.faqList}>
              {questions.map(({ question, answer }) => <details key={question} className={styles.faqItem}>
                <summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary>
                <p>{answer}</p>
              </details>)}
            </div>
          </div>
        </section>

        <section className={styles.ctaSection} aria-labelledby="pricing-cta-title">
          <div className={`${styles.container} ${styles.ctaLayout}`}>
            <div>
              <CircleCheck className={styles.ctaIcon} size={30} strokeWidth={1.5} aria-hidden="true" />
              <h2 id="pricing-cta-title">Set up your sales workspace.</h2>
              <p>Create your account to select a plan and connect the tools you use.</p>
            </div>
            <a href={`${MARKETING_APP_ORIGIN}/signup`} className={styles.ctaButton}>Get started <ArrowRight size={18} aria-hidden="true" /></a>
          </div>
        </section>
      </main>
      <MarketingFooter pricing />
    </div>
  );
}
