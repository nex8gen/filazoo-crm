import { NotificationToast } from "@/components/ui/notification-toast";
import Link from "next/link";
import { getWorkspaceSettings } from "@/lib/data/workspace-settings";
import { FlowBuilder } from "@/components/flow-builder";
import { PlanUpgradeBanner } from "@/components/plan-upgrade-banner";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { resolveEmailFlowScope } from "@/lib/data/email-flows";
import { listEmailFlows, listFlowFilterOptions, listFlowMemberOptions } from "@/lib/data/flows";
import { getViewerMailboxes } from "@/lib/data/mailboxes";
import { flowMailboxOptions } from "@/lib/flow-mailboxes";
import { defaultFlowInput, type JsonConfig } from "@/lib/flows";
import { env } from "@/lib/env";

export const metadata = { title: "Email workflows" };

export default async function EmailFlowsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  if (!(await workspaceHasFeature(viewer.workspaceId, "workflow"))) return <PlanUpgradeBanner feature="workflow" workspaceId={viewer.workspaceId} />;
  const params = await searchParams;
  let scope: JsonConfig;
  try {
    scope = await resolveEmailFlowScope(params);
  } catch (error) {
    return <div className="mx-auto max-w-lg space-y-4 p-8"><h2 className="text-xl font-semibold">Email workflows</h2><NotificationToast>{error instanceof Error ? error.message : "Unable to load this email's company."}</NotificationToast><Link href="/email" className="text-sm font-medium text-primary">Back to email</Link></div>;
  }
  const [flows, mailboxes, members, filterOptions, settings] = await Promise.all([
    listEmailFlows(scope), getViewerMailboxes(viewer.id), listFlowMemberOptions(), listFlowFilterOptions(), getWorkspaceSettings(),
  ]);
  const query = new URLSearchParams({ recipient: String(params.recipient), scope: String(scope.flowScope), companyId: String(scope.scopeCompanyId) });
  if (typeof params.thread === "string") query.set("thread", params.thread);
  if (typeof params.mailbox === "string") query.set("mailbox", params.mailbox);
  const returnQuery = new URLSearchParams();
  if (typeof params.thread === "string") returnQuery.set("thread", params.thread);
  if (typeof params.mailbox === "string") returnQuery.set("mailbox", params.mailbox);
  const selectedMailbox = mailboxes.find((mailbox) => mailbox.id === params.mailbox);
  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm">
      <span className="font-semibold">Email workflows</span><span className="break-all text-muted-foreground">{String(scope.scopeLabel)}</span>
      <span className="text-xs text-muted-foreground">Available here from Email only</span>
      <nav aria-label="Workflow scope" className="ml-auto flex gap-3">
        {(["email", "company"] as const).map((value) => { const next = new URLSearchParams(query); next.set("scope", value); return <Link key={value} aria-current={scope.flowScope === value ? "page" : undefined} className={scope.flowScope === value ? "font-semibold text-primary" : "text-muted-foreground"} href={`/email/workflows?${next}`}>{value === "email" ? "This email address" : "This company"}</Link>; })}
      </nav>
    </div>
    <div className="min-h-0 flex-1">
      <FlowBuilder schedule={{ timezone: settings.timezone, businessHours: settings.businessHours }} key={query.toString()} initialFlows={flows} liveSendingEnabled={!env.flowDryRun} viewerId={viewer.id} isAdmin={viewer.role === "admin"}
        initialFlowId={typeof params.flow === "string" ? params.flow : flows[0]?.id}
        initialDraft={{ ...defaultFlowInput, name: `${scope.scopeLabel} workflow`.slice(0, 160), triggerType: "email_received", triggerConfig: scope,
          steps: defaultFlowInput.steps.map((step) => ({ ...step, config: { ...step.config, ...(step.type === "send_email" && selectedMailbox ? { mailboxId: selectedMailbox.id } : {}) } })) }}
        scopedContext={{ config: scope, refreshUrl: `/api/email/flows?${query}`, returnHref: `/email?${returnQuery}` }}
        canEdit={viewer.role !== "viewer"} mailboxOptions={flowMailboxOptions(mailboxes)}
        memberOptions={members} filterOptions={filterOptions} />
    </div>
  </div>;
}
