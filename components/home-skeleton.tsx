import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRegion } from "@/components/page-skeletons";
import surfaces from "./analytics-surface.module.css";
import "./home-workspace.css";

export function HomeSkeleton() {
  return <LoadingRegion label="Loading Home" className="home-workspace w-full">
    <div className="home-ai mx-auto max-w-[1440px]">
      <div className="home-dashboard-columns">
        <div className="home-ai-welcome gap-1">
          <Skeleton className="h-9 w-72 max-w-full" /><Skeleton className="h-6 w-60 max-w-full" />
        </div>
        <div className="home-owner-prompt-stage">
          <div className="home-ai-suggestions">
            <div className="home-ai-prompt-header">
              <Skeleton className="h-6 w-28 max-w-full" />
              <div className="home-ai-prompt-hub"><Skeleton className="size-12 rounded-full" /></div>
            </div>
            <div className="home-ai-prompt-grid">
              {Array.from({ length: 8 }, (_, index) => <div key={index} className="home-ai-prompt-skeleton">
                <Skeleton className="size-8 rounded-lg" />
                <div className="home-ai-prompt-copy">
                  <Skeleton className="h-3.5 w-36 max-w-full" />
                  <Skeleton className="h-3 w-48 max-w-full" />
                </div>
                <Skeleton className="size-3" />
              </div>)}
            </div>
          </div>
        </div>
        <div className="home-dashboard-sales">
          <div className="home-overview">
            <div className="home-overview-controls"><Skeleton className="h-8 w-44 max-w-full" /><Skeleton className="ml-auto size-8" /></div>
            <div className="home-overview-content">
              <div className="home-overview-metrics" data-group="primary">{[0, 1, 2].map(index => <Skeleton key={index} className={`${surfaces.surface} h-[76px]`} />)}</div>
              <div className="home-overview-metrics" data-group="secondary">{[0, 1, 2, 3].map(index => <Skeleton key={index} className={`${surfaces.surface} h-[68px]`} />)}</div>
              <Skeleton className={`${surfaces.chartSurface} min-h-52`} />
            </div>
          </div>
        </div>
      </div>
      <Skeleton className="home-composer-skeleton h-32 rounded-[20px]" />
    </div>
  </LoadingRegion>;
}
