"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { HomeOverview } from "@/components/home-overview";
import { HomeTeamPerformance } from "@/components/home-team-performance";
import { HomeAiComposer } from "@/components/home-ai-composer";
import { NotificationToast } from "@/components/ui/notification-toast";
import type { HomeData, HomeRange } from "@/lib/home";
import "./home-workspace.css";

export function HomeWorkspace({ data }: { data: HomeData }) {
  const [refreshing, startRefresh] = useTransition();
  const router = useRouter();
  const changeRange = (range: HomeRange) => {
    const query = new URLSearchParams({ from: range.from, to: range.to });
    startRefresh(() => router.push(`/?${query}`, { scroll: false }));
  };

  return <div className="home-workspace w-full">
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6">
      <h1 className="sr-only">Home</h1>

      {data.unavailable.length ? <NotificationToast tone="warning"><p>Some data could not be loaded: {data.unavailable.join(", ")}. Affected totals are unavailable.</p><button type="button" onClick={() => startRefresh(() => router.refresh())} disabled={refreshing} className="font-medium underline">Try again</button></NotificationToast> : null}

      <HomeAiComposer key={`${data.preferenceKey}:${data.isWorkspaceOwner}:${data.isBdManager}`} name={data.name} asOf={data.asOf} isWorkspaceOwner={data.isWorkspaceOwner} isBdManager={data.isBdManager} sales={
        <HomeOverview data={data} refreshing={refreshing} onRangeChange={changeRange} onRefresh={() => startRefresh(() => router.refresh())}
          team={data.isAdmin ? <HomeTeamPerformance data={data} refreshing={refreshing} /> : null} />
      } />
    </div>
  </div>;
}
