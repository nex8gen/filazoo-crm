import { Suspense } from "react";
import { CompanyWorkspace } from "@/components/company-workspace";
import { companyTab, type CompanyTab } from "@/lib/company-tabs";
import type { CompanyDetails as CompanyDetailsData } from "@/lib/types";
import type { WorkspaceViewer } from "@/lib/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { CompanyAnalysis } from "@/components/company-analysis";
import { CompanyCustomerPortal } from "@/components/company-customer-portal";
import { CompanyEmails } from "@/components/company-emails";
import { CompanyPurchaseOrders } from "@/components/company-purchase-orders";
import { CompanyOverview } from "@/components/company-overview";
import { CompanyDetailsSkeleton } from "@/components/page-skeletons";
import { CompanyPortalSkeleton, CompanySectionSkeleton } from "@/components/company-section-skeleton";
import { CompanyTimeline } from "@/components/company-timeline";
import { AssignedOwner } from "@/components/assigned-owner";
import { CompanyAvatar } from "@/components/company-avatar";
import { CompanyOrderBadge } from "@/components/company-order-badge";
import { CustomerTagBadges } from "@/components/customer-tag-badges";
import { buttonVariants } from "@/components/ui/button";
import { requireWorkspaceMember } from "@/lib/auth";
import { getCompanyDetails, getCompanyProfile } from "@/lib/data/crm";
import { CompanyActionsMenu } from "@/components/company-actions-menu";
import { listBdSalesManagers } from "@/lib/data/members";

type CompanySearchParams = { tab?: string; compose?: string; invoiceId?: string; orderId?: string; view?: string; q?: string; status?: string; overdue?: string; page?: string; sort?: string };
type CompanyPageProps = { params: Promise<{ id: string }>; searchParams: Promise<CompanySearchParams> };

export default function CompanyPage({ params, searchParams }: CompanyPageProps) {
  return <Suspense fallback={<CompanyDetailsSkeleton />}><CompanyPageContent params={params} searchParams={searchParams} /></Suspense>;
}

async function CompanyPageContent({ params, searchParams }: CompanyPageProps) {
  const [{ id }, viewer, query] = await Promise.all([params, requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]), searchParams]);
  const { tab, compose, invoiceId, orderId } = query;
  const activeTab = companyTab(tab);
  const portalView = activeTab === "purchase-orders" && (tab === "customer-portal" || query.view === "portal");
  const [{ details }, managers] = await Promise.all([
    getCompanyProfile(id),
    viewer.role === "admin" ? listBdSalesManagers({ withAvatars: false }) : Promise.resolve([]),
  ]);
  if (!details) notFound();
  return <div data-ai-company-id={id}>
    <Link data-company-back href="/companies" className={buttonVariants({ variant: "ghost", size: "sm", className: "mb-4 -ml-2" })}><ArrowLeft />Back to companies</Link>
    <CompanyWorkspace key={id} companyId={id} initialTab={activeTab}
      toolbar={<div className="company-workspace-toolbar order-1 flex min-w-0 items-center gap-4 pb-2 sm:order-2 sm:shrink-0 sm:pb-0">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="isolate flex shrink-0 items-center">
              <CompanyOrderBadge count={details.company.paidOrderCount} className="z-10 -mr-1.5" />
              <CompanyAvatar company={details.company} size="lg" />
            </div>
            <div className="min-w-0"><h2 data-no-translate title={details.company.name} className="company-workspace-title max-w-32 truncate text-sm font-semibold tracking-tight xl:max-w-48">{details.company.name}</h2><CustomerTagBadges tags={details.company.customerTags} compactWhenMultiple className="mt-1 max-w-72" /></div>
          </div>
          <div className="flex shrink-0 items-center gap-1 border-l pl-4">
            <AssignedOwner compact name={details.company.ownerName} initials={details.company.ownerInitials} imageUrl={details.company.ownerAvatarUrl} assigned={Boolean(details.company.ownerId)} label="Assigned to" />
            <CompanyActionsMenu companyId={id} ownerId={details.company.ownerId} managers={managers} canAssign={viewer.role === "admin"} canWrite={viewer.role !== "viewer"} email={details.company.email} website={details.company.website} nextFollowupAt={details.company.nextFollowupAt} />
          </div>
          {viewer.role === "viewer" ? <span className="text-[11px] text-muted-foreground">Read-only</span> : null}
        </div>}
      profile={<CompanyOverview key={id} details={details} viewer={viewer} active={activeTab === "profile"} />}
      section={activeTab === "profile" ? null : <Suspense key={`${activeTab}:${compose || ""}:${invoiceId || ""}:${orderId || ""}:${activeTab === "purchase-orders" ? JSON.stringify(query) : ""}`} fallback={portalView ? <CompanyPortalSkeleton /> : <CompanySectionSkeleton tab={activeTab} />}><CompanySection tab={activeTab} id={id} details={details} viewer={viewer} compose={compose} invoiceId={invoiceId} orderId={orderId} portalView={portalView} purchaseOrderParams={query} /></Suspense>}
    />
  </div>;
}

async function CompanySection({ tab, id, details, viewer, compose, invoiceId, orderId, portalView, purchaseOrderParams }: {
  tab: CompanyTab; id: string; details: CompanyDetailsData; viewer: WorkspaceViewer; compose?: string; invoiceId?: string; orderId?: string; portalView: boolean; purchaseOrderParams?: CompanySearchParams;
}) {
  const canWrite = viewer.role !== "viewer";
  switch (tab) {
    case "analyse": return <CompanyAnalysis companyId={id} canWrite={canWrite} preferredCurrency={details.commerce?.currency || details.company.currency} />;
    case "conversations": return <CompanyEmails company={{ id, name: details.company.name, ownerId: details.company.ownerId, emails: [...new Set([details.company.email, ...details.contacts.map(contact => contact.email)])] }} viewer={{ id: viewer.id, role: viewer.role }} composeTo={compose === "1" && canWrite ? details.company.email : undefined} />;
    case "purchase-orders": return portalView
      ? <CompanyCustomerPortal companyId={id} companyName={details.company.name} invoiceId={invoiceId} canWrite={canWrite} />
      : <CompanyPurchaseOrders companyId={id} companyName={details.company.name} canWrite={canWrite} params={purchaseOrderParams} orderId={orderId && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(orderId) ? orderId : undefined} />;
    case "history": {
      const { details: history } = await getCompanyDetails(id);
      return <CompanyTimeline companyId={id} activity={history?.activity ?? []} canWrite={canWrite} viewerName={viewer.displayName || viewer.email || "Staff"} />;
    }
    default: return null;
  }
}
