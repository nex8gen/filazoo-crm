import Link from "next/link";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { WorkspaceFeature } from "@/lib/billing/features";

const descriptions: Record<WorkspaceFeature, string> = {
  "marketing-campaigns": "Upgrade your workspace plan to create, schedule and track marketing campaigns.",
  website: "Upgrade your workspace plan to build and publish a website for your business.",
  workflow: "Upgrade your workspace plan to build workflows and automate follow-ups.",
};

export function PlanUpgradeBanner({ feature, workspaceId, headingLevel = 1 }: { feature: WorkspaceFeature; workspaceId: string; headingLevel?: 1 | 2 }) {
  const Heading = headingLevel === 2 ? "h2" : "h1";
  return (
    <div className="grid min-h-full justify-items-center px-5 pt-[clamp(2rem,12vh,8rem)] pb-16 sm:px-8">
      <section aria-labelledby="plan-upgrade-title" className="flex w-full max-w-xl flex-col items-center self-start rounded-2xl border bg-muted/30 px-6 py-10 text-center sm:px-12 sm:py-12">
        <span className="mb-5 grid size-11 place-items-center rounded-xl border bg-background text-muted-foreground">
          <LockKeyhole className="size-5" aria-hidden />
        </span>
        <Heading id="plan-upgrade-title" className="text-2xl font-semibold tracking-tight">Upgrade to Pro</Heading>
        <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">{descriptions[feature]}</p>
        <Link href={`/subscribe?workspace=${encodeURIComponent(workspaceId)}`} className={buttonVariants({ className: "mt-6" })}>
          View subscription <ArrowRight aria-hidden />
        </Link>
      </section>
    </div>
  );
}
