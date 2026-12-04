import { PageActions } from "@/components/page-header";
import { LoadingRegion } from "@/components/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export function DocumentsSkeleton() {
  return <LoadingRegion label="Loading files" className="document-library">
    <div className="library-layout">
      <div className="library-sidebar hidden space-y-6 border-r p-4 md:block"><Skeleton className="h-5 w-28" /><div className="space-y-3">{Array.from({ length: 9 }, (_, index) => <Skeleton key={index} className="h-7 w-full" />)}</div></div>
      <div className="library-main">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4 pt-5 md:px-6"><Skeleton className="h-6 w-40" /><Skeleton className="h-8 w-28" /></div>
        <div className="space-y-4 px-4 md:px-6"><div className="flex gap-2"><Skeleton className="h-9 min-w-0 flex-1" /><Skeleton className="h-9 w-28" /></div><Skeleton className="h-12 w-full rounded-xl" />
          <div className="divide-y rounded-xl border">{Array.from({ length: 7 }, (_, index) => <div key={index} className="flex items-center gap-4 p-4"><Skeleton className="size-9 shrink-0" /><div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></div><Skeleton className="hidden h-4 w-24 sm:block" /></div>)}</div>
        </div>
      </div>
    </div>
  </LoadingRegion>;
}

export function CampaignsSkeleton() {
  return <LoadingRegion label="Loading marketing campaigns" className="document-library campaign-workspace">
    <div className="campaign-planner">
      <div className="campaign-toolbar"><div className="campaign-types">{[0, 1, 2].map(index => <Skeleton key={index} className="h-8 w-28" />)}</div><Skeleton className="h-8 w-28" /></div>
      <div className="campaign-filters"><Skeleton className="h-9 w-full" /></div>
      <div className="campaign-campaigns"><div className="campaign-cardGrid">{Array.from({ length: 6 }, (_, index) => <div key={index} className="campaign-card"><Skeleton className="h-[164px] w-full rounded-none" /><div className="space-y-3 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-6 w-3/4" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-1/2" /></div></div>)}</div></div>
    </div>
  </LoadingRegion>;
}

export function PortalLibrarySkeleton() {
  return <div className="portal-theme-page">
    <div className="ptl-page-texture" aria-hidden="true" />
    <PageActions>
      <Skeleton className="size-9 sm:w-32" />
      <Skeleton className="size-9 min-[400px]:w-28" />
    </PageActions>
    <LoadingRegion label="Loading website themes" className="portal-theme-library">
    <div className="ptl-overview">
      <div className="ptl-builder-intro" />
      <div className="ptl-live-section">
        <div className="ptl-performance"><div className="ptl-performance-period"><Skeleton className="h-4 w-20" /></div><dl>{[0, 1, 2, 3].map(index => <div key={index} className="ptl-performance-metric"><dt><Skeleton className="h-3 w-20 max-w-full" /></dt><dd><Skeleton className="h-4 w-24 max-w-full" /></dd></div>)}</dl></div>
        <div className="ptl-live-card">
          <div className="ptl-live-previews">{["desktop", "mobile"].map(device => <div key={device} className="ptl-live-art" data-device={device}>
            <div className="flex h-7 items-center justify-center pb-1"><Skeleton className="h-3 w-16" /></div>
            <div className="ptl-live-viewport"><Skeleton className="h-full w-full rounded-none" /></div>
          </div>)}</div>
          <div className="ptl-live-info"><div className="ptl-live-details space-y-1"><Skeleton className="h-5 w-32" /><Skeleton className="h-3 w-48 max-w-full" /></div><div className="ptl-live-actions"><Skeleton className="h-9 w-24" /><Skeleton className="size-9" /></div></div>
        </div>
      </div>
    </div>
    <div className="ptl-library">
      <Skeleton className="mb-3 h-6 w-36" />
      <div className="ptl-draft-row">
        <Skeleton className="ptl-draft-thumb" />
        <div className="ptl-draft-info space-y-1">
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="h-3 w-28 max-w-full" />
        </div>
        <div className="ptl-draft-actions">
          <Skeleton className="h-7 w-20 rounded-full" />
          <Skeleton className="h-7 w-24 rounded-full" />
          <Skeleton className="size-8" />
        </div>
      </div>
    </div>
    <div className="ptl-templates"><Skeleton className="mb-3 h-6 w-28" /><div className="ptl-template-grid">{[0, 1, 2].map(index => <Skeleton key={index} className="aspect-[1.5] w-full rounded-xl" />)}</div></div>
    </LoadingRegion>
  </div>;
}
