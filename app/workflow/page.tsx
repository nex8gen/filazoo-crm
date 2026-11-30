import { NotificationToast } from "@/components/ui/notification-toast";
import type { Metadata } from "next";
import { getWorkspaceSettings } from "@/lib/data/workspace-settings";
import { FlowBuilder } from "@/components/flow-builder";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { listFlowFilterOptions, listFlowMemberOptions, listWorkspaceFlows } from "@/lib/data/flows";
import { getViewerMailboxes } from "@/lib/data/mailboxes";
import { flowMailboxOptions } from "@/lib/flow-mailboxes";
import { getSavedSegment } from "@/lib/data/segments";
import { createSegmentFlowDraft } from "@/lib/segment-flows";
import { z } from "zod";
import Link from "next/link";
import type { FlowInput } from "@/lib/flows";
import { env } from "@/lib/env";

export const metadata: Metadata = { title: "Workflow" };

export default async function AiAgentPage({ searchParams }: PageProps<"/workflow">) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  if (!(await workspaceHasFeature(viewer.workspaceId, "workflow"))) return <PlanUpgradeBanner feature="workflow" workspaceId={viewer.workspaceId} />;
  const params = await searchParams;
  const canEdit = viewer.role !== "viewer";
  let initialDraft: FlowInput | undefined;
  if (canEdit && (params.segmentId !== undefined || params.segment !== undefined)) {
    const segmentId = z.uuid().safeParse(params.segmentId);
    const businessSegment = z.string().trim().min(1).max(120).safeParse(params.segment);
    const savedSegment = segmentId.success ? await getSavedSegment(segmentId.data) : null;
    if ((params.segmentId !== undefined && !savedSegment) || (params.segmentId === undefined && !businessSegment.success)) {
      return <div className="space-y-3 p-8"><h2 className="text-xl font-semibold">Segment unavailable</h2><NotificationToast>This segment could not be found. Choose a segment to create its auto workflow.</NotificationToast><Link href="/segments" className="text-sm font-medium text-primary">Back to segments</Link></div>;
    }
    initialDraft = createSegmentFlowDraft(savedSegment ? { ...savedSegment, kind: "saved" } : { id: "", name: businessSegment.data!, kind: "business" });
  }
  const [settings, flows, mailboxes, members, filterOptions] = await Promise.all([
    getWorkspaceSettings(),
    listWorkspaceFlows(),
    getViewerMailboxes(viewer.id),
    listFlowMemberOptions().catch(() => [{ id: viewer.id, label: viewer.displayName || viewer.email || "You" }]),
    listFlowFilterOptions().catch(() => ({ segments: [], countries: [] })),
  ]);

  return <div className="h-full min-h-0">
    <FlowBuilder schedule={{ timezone: settings.timezone, businessHours: settings.businessHours }}
      key={initialDraft ? `segment:${String(params.segmentId ?? params.segment)}` : typeof params.flow === "string" ? params.flow : params.create === "1" ? "create" : "list"}
      initialFlows={flows}
      liveSendingEnabled={!env.flowDryRun}
      viewerId={viewer.id}
      viewerEmail={viewer.email}
      isAdmin={viewer.role === "admin"}
      initialFlowId={!initialDraft && typeof params.flow === "string" ? params.flow : undefined}
      initialDraft={initialDraft}
      initialCreate={params.create === "1"}
      initialCollectionView={params.view === "boxes" ? "boxes" : "list"}
      canEdit={canEdit}
      mailboxOptions={flowMailboxOptions(mailboxes)}
      memberOptions={members}
      filterOptions={filterOptions}
    />
  </div>;
}
