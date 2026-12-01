import { LoadingRegion } from "@/components/page-skeletons";
import surfaces from "@/components/analytics-surface.module.css";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return <LoadingRegion label="Loading AI Leads" className="min-w-0 space-y-6">
    <div className={`${surfaces.chartSurface} space-y-4 p-5 sm:p-9`}>
      <Skeleton className="h-9 w-64 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-20 w-[34rem] max-w-full rounded-xl" />
      <Skeleton className="h-8 w-64 max-w-full rounded-lg" />
      <div className="grid gap-3 sm:grid-cols-[minmax(10rem,1fr)_2fr_auto]">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-32" />
      </div>
    </div>
    <Skeleton className="h-48 w-full rounded-2xl" />
  </LoadingRegion>;
}
