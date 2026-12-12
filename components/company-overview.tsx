import { Suspense } from "react";
import Link from "next/link";
import { Activity, ChartNoAxesCombined, ClipboardCheck, Compass, Target } from "lucide-react";
import { CompanyOverviewActions } from "@/components/company-overview-actions";
import { CompanyOverviewPanel } from "@/components/company-overview-panel";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { hasAiProvider } from "@/lib/ai/provider-credentials";
import type { WorkspaceViewer } from "@/lib/auth";
import type { CustomerTag } from "@/lib/customer-tags";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { getCompanyOverviewActivity } from "@/lib/data/company-overview-activity";
import type { Company, CompanyDetails } from "@/lib/types";

type Guidance = { title: string; verify: string; steps: string[] };
const guidance: Partial<Record<CustomerTag, Guidance>> = {
  "Payment Follow-up": {
    title: "A payment needs follow-up",
    verify: "Outstanding balance and expected payment date",
    steps: ["Review the issued invoice and confirm the outstanding balance.", "Ask the billing contact for an expected payment date."],
  },
  "Orders in Fulfillment": {
    title: "An order is in progress",
    verify: "Delivery date and any outstanding requirements",
    steps: ["Check the latest order and delivery milestones.", "Share an update if a milestone or delivery date has changed."],
  },
  "Active Negotiations": {
    title: "Purchasing terms are under discussion",
    verify: "Open decisions on specifications, pricing, and delivery",
    steps: ["Review the open questions in the latest conversation.", "Confirm the next decision and who is responsible for it."],
  },
  "Quotation Follow-up": {
    title: "A quotation is awaiting feedback",
    verify: "Quote feedback and purchasing timeline",
    steps: ["Review the shared quotation before following up.", "Ask whether quantities, delivery terms, or pricing need to be revised."],
  },
  "Customer replied": {
    title: "The customer has replied",
    verify: "Requested next step and any missing requirements",
    steps: ["Read the latest reply and address the customer’s questions.", "Confirm the next step and schedule a follow-up if needed."],
  },
  "Contacted — waiting for customer": {
    title: "Awaiting a customer reply",
    verify: "Current interest and a suitable time to follow up",
    steps: ["Review the last outbound message before contacting the customer again.", "Schedule a brief follow-up if there is no reply."],
  },
  "New Inquiries": {
    title: "New inquiry to qualify",
    verify: "Intended use, first order quantity, and delivery destination",
    steps: ["Ask about the intended use, first order quantity, and delivery destination.", "Offer a sample or quantity-based quote once the requirements are clear."],
  },
  "Repeat Customers": {
    title: "Established purchasing history",
    verify: "Next reorder window and anticipated volume",
    steps: ["Review past purchases and identify likely reorder items.", "Confirm replenishment timing and any changes in quantity."],
  },
  "Inactive Customers": {
    title: "The account is inactive",
    verify: "Whether purchasing plans have resumed",
    steps: ["Review the last agreed contact date and previous purchasing context.", "Plan a check-in when the customer is ready to revisit purchasing."],
  },
};
const initialGuidance: Guidance = {
  title: "Purchasing needs to be qualified",
  verify: "Product fit, purchasing contact, and buying timeline",
  steps: ["Confirm the primary purchasing contact and the products they need.", "Record the next step after confirming their buying timeline."],
};
const countFormat = new Intl.NumberFormat();
const activityDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "Asia/Shanghai" });

function companyGuidance(company: Company) {
  const active = Object.entries(guidance).find(([tag]) => company.customerTags?.includes(tag as CustomerTag));
  return active?.[1] ?? (company.paidOrderCount > 1 ? guidance["Repeat Customers"]! : initialGuidance);
}

function InsightsSkeleton() {
  return <div role="status" aria-label="Loading company assessment" aria-busy="true" className="grid min-w-0 gap-4">
    <Skeleton aria-hidden="true" className="h-24 w-full rounded-xl" />
    <div aria-hidden="true" className="company-overview-assessments grid gap-4"><Skeleton className="h-48 w-full rounded-xl" /><Skeleton className="h-48 w-full rounded-xl" /></div>
    <Skeleton aria-hidden="true" className="h-36 w-full rounded-xl" />
  </div>;
}

async function CompanyOverviewInsights({ company, viewer }: { company: Company; viewer: WorkspaceViewer }) {
  const canWrite = viewer.role !== "viewer";
  const canAsk = canWrite && Boolean(company.email.trim()) && (viewer.role === "admin" || company.ownerId === viewer.id) && hasAiProvider();
  const [activity, canGenerateDraft] = await Promise.all([
    getCompanyOverviewActivity(company.id, viewer).catch(() => ({ emails: null, inquiries: null, recent: null })),
    canAsk ? requireAiFeature("chat", "customers", "emails").then(policy => policy.actions.emailDrafts !== "deny").catch(() => false) : false,
  ]);
  const next = companyGuidance(company);
  const facts = [
    activity.inquiries ? `${countFormat.format(activity.inquiries)} recorded ${activity.inquiries === 1 ? "inquiry" : "inquiries"}` : null,
    company.paidOrderCount ? `${countFormat.format(company.paidOrderCount)} paid ${company.paidOrderCount === 1 ? "order" : "orders"}` : null,
    company.tags.length ? company.tags.slice(0, 3).join(", ") : null,
  ].filter(Boolean);
  const knownSignals = facts.length ? facts.join(" · ") : activity.inquiries === null ? "Unavailable" : "No purchasing signals recorded yet.";
  const url = `/companies/${encodeURIComponent(company.id)}`;
  const metrics = [
    { label: "Recorded emails", value: activity.emails, href: `${url}?tab=conversations` },
    { label: "Form inquiries", value: activity.inquiries, href: `${url}?tab=conversations` },
    { label: "Paid orders", value: company.paidOrderCount, href: `${url}?tab=purchase-orders` },
  ];

  return <div className="grid min-w-0 content-start gap-4">
    <Card size="sm" className="gap-2.5">
      <CardHeader><h3 className="flex items-center gap-2 text-sm font-medium"><Compass aria-hidden="true" className="size-4 text-muted-foreground" />Overall assessment</h3></CardHeader>
      <CardContent><p className="text-base font-semibold tracking-tight">{next.title}</p></CardContent>
    </Card>

    <div className="company-overview-assessments grid min-w-0 gap-4">
      <Card size="sm" className="gap-3">
        <CardHeader><h3 className="flex items-center gap-2 text-sm font-medium"><ChartNoAxesCombined aria-hidden="true" className="size-4 text-muted-foreground" />Past performance</h3></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 divide-x rounded-lg bg-muted/50 py-2.5">
            {metrics.map(({ label, value, href }) => <Link key={label} href={href} className="min-w-0 px-2 text-center hover:text-primary">
              <span className="block text-lg leading-6 font-semibold tabular-nums">{value == null ? <><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></> : countFormat.format(value)}</span>
              <span className="block text-xs leading-4 text-muted-foreground">{label}</span>
            </Link>)}
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-medium"><Activity aria-hidden="true" className="size-3.5 text-muted-foreground" />Recent activity</h4>
              <Link href={`${url}?tab=history`} className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">View history</Link>
            </div>
            {activity.recent?.length ? <ul className="space-y-2 text-xs">
              {activity.recent.map(event => <li key={event.id} className="flex items-start gap-2.5">
                <time dateTime={event.createdAt} className="shrink-0 text-muted-foreground">{activityDate.format(new Date(event.createdAt))}</time><span>{event.title}</span>
              </li>)}
            </ul> : <p className="text-xs text-muted-foreground">{activity.recent ? "No recent activity recorded." : "Recent activity is unavailable."}</p>}
          </div>
        </CardContent>
      </Card>

      <Card size="sm" className="gap-3">
        <CardHeader><h3 className="flex items-center gap-2 text-sm font-medium"><Target aria-hidden="true" className="size-4 text-muted-foreground" />Future potential</h3></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-baseline justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2.5">
            <span className="text-xs text-muted-foreground">Customer fit score</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">{company.fitScore > 0 ? `${company.fitScore} / 10` : "Not rated"}</span>
          </div>
          <dl className="space-y-2.5 text-xs">
            <div><dt className="font-medium">Known signals</dt><dd className="mt-1 wrap-anywhere text-muted-foreground">{knownSignals}</dd></div>
            <div><dt className="font-medium">To verify</dt><dd className="mt-1 text-muted-foreground">{next.verify}</dd></div>
          </dl>
        </CardContent>
      </Card>
    </div>

    <Card size="sm" className="gap-3">
      <CardHeader><h3 className="flex items-center gap-2 text-sm font-medium"><ClipboardCheck aria-hidden="true" className="size-4 text-muted-foreground" />Development recommendations</h3></CardHeader>
      <CardContent className="flex flex-wrap items-end justify-between gap-4">
        <ul className="min-w-0 flex-1 basis-56 list-disc space-y-1.5 pl-4 text-sm text-muted-foreground">
          {next.steps.map(step => <li key={step}>{step}</li>)}
        </ul>
        <CompanyOverviewActions company={company} canWrite={canWrite} canGenerateDraft={canGenerateDraft} />
      </CardContent>
    </Card>
  </div>;
}

export function CompanyOverview({ details, viewer, active }: { details: CompanyDetails; viewer: WorkspaceViewer; active: boolean }) {
  return <CompanyOverviewPanel details={details} canWrite={viewer.role !== "viewer"}>
    {active ? <Suspense fallback={<InsightsSkeleton />}><CompanyOverviewInsights company={details.company} viewer={viewer} /></Suspense> : null}
  </CompanyOverviewPanel>;
}
