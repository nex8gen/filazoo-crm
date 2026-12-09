import "server-only";
import { getWorkspaceSettings } from "./workspace-settings.ts";
import { requireAiAutomation } from "./ai-settings.ts";
import { requireWorkspaceMember } from "../auth.ts";
import { createHash, randomUUID } from "node:crypto";
import { uploadFlowAttachment } from "../attachment-upload.ts";
import { submitFlowEmail } from "../flow-smtp.ts";
import { reserveWorkflowEmail, finishWorkflowEmail, workflowEmailNotSubmitted } from "../billing/workflow-email.ts";
import { buildFlowEmail } from "../flow-tracking.ts";
import { emailTemplates, renderFlowTemplate as renderTemplate } from "../flow-templates.ts";

import { allFlowActions, calculateWaitUntil, conditionMatches, triggerMatches, matchesFlowCustomer, matchesFlowScope, matchesProfileFilters, flowConversationPath, nextBusinessWindow, type FlowFacts, type TriggerEvent } from "../flow-engine.ts";
import { flowEmailStatus, flowInputSchema, flowLeadListForSource, hasRetiredSalesConfig, retiredSalesMessage, type FlowInput, type FlowStep, type JsonConfig, type TriggerType } from "../flows.ts";
import { env } from "../env.ts";
import { sendMailboxEmail, verifyMailboxSmtp } from "../mailer.ts";
import { getUserEmailFooter, prepareUserEmail } from "./email-footers.ts";
import { removeStandardSignoff } from "../email-footer.ts";
import { normalizeMailboxRows } from "../mailbox-utils.ts";
import { resolveFlowSender } from "../flow-mailboxes.ts";
import { evaluateSend } from "../outreach-policy.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { isCustomerTag, emailTagMessageKey } from "../customer-tags.ts";
import { saveSharedEmailTag } from "./customer-tags.ts";
import { syncFlowMailboxMessages } from "./flow-mail-sync.ts";
import { isAutoReplySchemaMissing } from "../email-auto-reply.ts";
import { hasFlowReplyProvider, prepareFlowAiReply, prepareFlowTemplateCatalog } from "./flow-ai-reply.ts";
import { matchesSegment, segmentRulesSchema } from "../segments.ts";
import { FlowPreparationRetry, flowPreparationError, workflowErrorMessage } from "../flow-execution-errors.ts";
import { resolveGatewayTokenAsync } from "../ai/provider-credentials.ts";
import { verifyGatewayAccess } from "../ai/gateway-health.ts";
import { requireFreshFlowMailbox } from "./flow-mail-context.ts";
import { normalizeMessageId } from "../email-threading.ts";
import { FlowReplyNotNeeded, flowCatalogAttached } from "../ai/flow-reply.ts";
import { flowRecoveryState, flowRunActionId } from "../flow-recovery.ts";
import { assignedCustomerSender, validateAssignedCustomerSending } from "./flow-sender.ts";
import { workspaceAllowsFlowRuntime } from "./workflow-access.ts";
import { isActiveDormantAudienceAdmin } from "./flow-audience.ts";

type RunRow = {
  id: string;
  flow_id: string;
  conversation_id: string;
  contact_id: string | null;
  company_id: string | null;
  current_step: number;
  status: "active" | "done" | "cancelled" | "failed";
  next_run_at: string | null;
  started_at: string;
  context: JsonConfig | null;
};

type FlowRow = { id: string; user_id: string; trigger_type: TriggerType; trigger_config: JsonConfig; status: string };
type ContactRow = { id: string; company_id: string; name: string | null; email: string; unsubscribed: boolean; verification_status: string; consent_source: string | null };
type DormantRun = Pick<RunRow, "company_id" | "context">;
class DormantContextRevoked extends Error {}

export { emailTemplates } from "../flow-templates.ts";

async function dormantFlowRunEligible(flow: FlowRow, run: DormantRun) {
  if (flow.trigger_type !== "dormant_customer") return false;
  const ownerId = run.context?.dormantOwnerId;
  const workspaceWide = ownerId === null || typeof ownerId === "string";
  if (workspaceWide && (flow.trigger_config.dormantAudience !== "workspace" || !await isActiveDormantAudienceAdmin(flow.user_id))) return false;
  if (!workspaceWide) {
    const { data: owner } = await createSupabaseAdmin().from("workspace_members").select("role,activated_at")
      .eq("user_id", flow.user_id).maybeSingle().throwOnError();
    if (!owner?.activated_at || owner.role === "viewer") return false;
  }
  const { dormantRunEligible } = await import("./dormant-customers.ts");
  return dormantRunEligible(flow.user_id, Number(flow.trigger_config.inactivityMonths || 1), run.company_id,
    String(run.context?.dormantBaseline || run.context?.replySince || ""), { workspaceWide, ownerId: workspaceWide ? ownerId : undefined });
}

async function currentDormantFlowRunEligible(flow: FlowRow, run: RunRow) {
  const db = createSupabaseAdmin();
  const [{ data: current }, { data: savedRun }, contact] = await Promise.all([
    db.from("flows").select("id,user_id,trigger_type,trigger_config,status").eq("id", flow.id).maybeSingle().throwOnError(),
    db.from("flow_runs").select("status").eq("id", run.id).maybeSingle().throwOnError(),
    getContact(run.contact_id),
  ]);
  if (!current || current.user_id !== flow.user_id || savedRun?.status !== "active" || !contact || contact.company_id !== run.company_id) return false;
  if (current.status !== "live") throw new FlowPreparationRetry("Workflow paused before sending. Resume it to recheck this action.", 60_000, "configuration");
  return dormantFlowRunEligible(current as FlowRow, run);
}

async function requireFreshDormantCompanyMail(companyId: string) {
  const projection = await syncFlowMailboxMessages({ companyId, deadline: Date.now() + 15_000 })
    .catch(cause => { throw new FlowPreparationRetry(`Incoming mail could not be checked for inactive follow-up: ${workflowErrorMessage(cause)}`, 60_000, "provider"); });
  if (!projection.fresh) throw new FlowPreparationRetry("The workflow is waiting for fresh receiving mail across the workspace before following up.", 60_000, "provider");
}

async function resolveCompanyId(contactId?: string | null, companyId?: string | null) {
  if (companyId) return companyId;
  if (!contactId) return null;
  const { data } = await createSupabaseAdmin().from("contacts").select("company_id").eq("id", contactId).maybeSingle().throwOnError();
  return data?.company_id ?? null;
}

export async function loadFlowFacts({ userId, contactId, companyId, messageKey, lookbackDays = 365, conversationId, since: sinceDate, runId, fallbackCategory, savedSegmentId }: { userId: string; contactId?: string | null; companyId?: string | null; messageKey?: string | null; lookbackDays?: number; conversationId?: string; since?: string; runId?: string; fallbackCategory?: string | null; savedSegmentId?: string }): Promise<FlowFacts> {
  const admin = createSupabaseAdmin();
  const resolvedCompanyId = await resolveCompanyId(contactId, companyId);
  const since = new Date(Math.max(Date.now() - lookbackDays * 86_400_000, sinceDate ? Date.parse(sinceDate) : 0)).toISOString();
  let replyQuery = admin.from("emails").select("id", { count: "exact", head: true }).eq("contact_id", contactId || "00000000-0000-0000-0000-000000000000").eq("direction", "received").or(`owner_id.is.null,owner_id.eq.${userId}`).gt("created_at", since);
  if (conversationId && !/^(company:|shopify:)/.test(conversationId)) replyQuery = replyQuery.eq("thread_id", conversationId);
  const engagement = runId ? await admin.from("flow_run_logs").select("result").eq("run_id", runId).gte("created_at", since).in("result->>action", ["email_opened", "link_clicked"]).throwOnError() : { data: [] };
  const [companyResult, profileResult, replyResult, categoryResult, tagResult, conversationTagResult] = await Promise.all([
    resolvedCompanyId ? admin.from("companies").select("segment,country,status").eq("id", resolvedCompanyId).maybeSingle().throwOnError() : Promise.resolve({ data: null }),
    resolvedCompanyId ? admin.from("company_profiles").select("fit_score").eq("company_id", resolvedCompanyId).maybeSingle().throwOnError() : Promise.resolve({ data: null }),
    contactId ? replyQuery.throwOnError() : Promise.resolve({ count: 0 }),
    messageKey ? admin.from("email_inbox_state").select("category").eq("user_id", userId).eq("message_key", messageKey).maybeSingle().throwOnError() : Promise.resolve({ data: null }),
    messageKey ? admin.from("crm_email_tags").select("tag").eq("message_key", emailTagMessageKey({ id: messageKey })).maybeSingle().throwOnError() : Promise.resolve({ data: null }),
    conversationId ? admin.from("crm_email_tags").select("tag").eq("message_key", `conversation:${conversationId}`).maybeSingle().throwOnError() : Promise.resolve({ data: null }),
  ]);
  const savedSegmentIds: string[] = [];
  if (savedSegmentId && resolvedCompanyId) {
    for await (const member of flowSegmentMembers({ savedSegmentId }, resolvedCompanyId)) {
      if (member.companyId === resolvedCompanyId) savedSegmentIds.push(savedSegmentId);
    }
  }
  return {
    ...(savedSegmentId ? { savedSegmentIds } : {}),
    customerReplied: Boolean(replyResult.count), openedEmail: Boolean(engagement.data?.some((log) => log.result?.action === "email_opened")), clickedLink: Boolean(engagement.data?.some((log) => log.result?.action === "link_clicked")),
    category: conversationTagResult.data ? conversationTagResult.data.tag : tagResult.data ? tagResult.data.tag : categoryResult.data ? categoryResult.data.category : fallbackCategory ?? null,
    segment: companyResult.data?.segment ?? null,
    country: companyResult.data?.country ?? null,
    companyStatus: companyResult.data?.status ?? null,
    pipelineStage: null,
    fitScore: profileResult.data?.fit_score == null ? null : Number(profileResult.data.fit_score),
  };
}

function loadRunFacts(run: RunRow, flow: FlowRow, lookbackDays = 365) {
  const replyOwner = typeof run.context?.lastSenderUserId === "string" ? run.context.lastSenderUserId : flow.user_id;
  return loadFlowFacts({ userId: replyOwner, contactId: run.contact_id, companyId: run.company_id,
    messageKey: String(run.context?.messageKey || "") || run.conversation_id, lookbackDays,
    conversationId: String(run.context?.emailThreadId || run.conversation_id), since: String(run.context?.replySince || run.started_at),
    runId: run.id, fallbackCategory: typeof run.context?.category === "string" ? run.context.category : null,
    savedSegmentId: typeof flow.trigger_config.savedSegmentId === "string" ? flow.trigger_config.savedSegmentId : undefined });
}

// A compound condition can contain different engagement windows. Loading one
// facts object from the enclosing split silently ignored these saved settings.
async function matchesRunCondition(config: JsonConfig, run: RunRow, flow: FlowRow, facts: FlowFacts, cache = new Map<number, Promise<FlowFacts>>()): Promise<boolean> {
  if (Array.isArray(config.rules)) {
    const rules = config.rules as JsonConfig[];
    const results = await Promise.all(rules.map(rule => matchesRunCondition(rule, run, flow, facts, cache)));
    return results.length > 0 && (config.match === "any" ? results.some(Boolean) : results.every(Boolean));
  }
  if (typeof config.lookbackDays !== "number" || !["customer_replied", "opened_email", "clicked_link"].includes(String(config.field))) return conditionMatches(config, facts);
  if (!cache.has(config.lookbackDays)) cache.set(config.lookbackDays, loadRunFacts(run, flow, config.lookbackDays));
  return conditionMatches(config, await cache.get(config.lookbackDays)!);
}

// Resolve current segment membership for both saved audiences and business
// segments. Deleted saved segments fail closed and rule edits take effect.
async function* flowSegmentMembers(config: JsonConfig, companyId?: string) {
  const admin = createSupabaseAdmin();
  let rules;
  if (typeof config.savedSegmentId === "string") {
    const { data: segment } = await admin.from("company_segments").select("rules").eq("id", config.savedSegmentId).maybeSingle().throwOnError();
    if (!segment) throw new FlowPreparationRetry("The workflow's saved segment no longer exists. Restore or choose its audience before this journey can continue.", 3_600_000, "configuration");
    rules = segmentRulesSchema.parse(segment.rules);
  } else {
    if (config.segmentAudience !== true) return;
    rules = segmentRulesSchema.parse({ businessSegment: config.segment });
  }
  for (let offset = 0; ; offset += 500) {
    let query = admin.from("companies").select("id,name,segment,country,source,company_profiles(fit_score),contacts(id,email)")
      .or("source.is.null,source.neq.sample_seed").order("id").range(offset, offset + 499);
    if (companyId) query = query.eq("id", companyId);
    const { data } = await query.throwOnError();
    for (const row of data ?? []) {
      const profile = Array.isArray(row.company_profiles) ? row.company_profiles[0] : row.company_profiles;
      const contact = row.contacts?.[0];
      if (matchesSegment({ id: row.id, name: row.name, segment: row.segment || "Unclassified", country: row.country || "Unknown", source: row.source || "imported", sourceLabel: "", fitScore: profile?.fit_score ?? 0, hasEmail: Boolean(contact?.email?.trim()) }, rules)) {
        yield { companyId: row.id as string, contactId: contact?.id as string | undefined };
      }
    }
    if (!data || data.length < 500) break;
  }
}

async function logRun(runId: string, step: FlowStep | string | null, result?: Record<string, unknown>, error?: string) {
  const stepId = typeof step === "object" ? step?.id ?? null : step;
  const performanceId = step && typeof step === "object" ? String(step.config.performanceId || step.id) : undefined;
  await createSupabaseAdmin().from("flow_run_logs").insert({ run_id: runId, result: result ? { ...result, stepId, ...(performanceId ? { performanceId } : {}) } : null, error: error ?? null }).throwOnError();
}

async function finishRun(runId: string, status: "done" | "cancelled" | "failed", error?: string) {
  await createSupabaseAdmin().from("flow_runs").update({ status, next_run_at: null, locked_at: null, finished_at: new Date().toISOString() }).eq("id", runId).throwOnError();
  if (error) await logRun(runId, null, undefined, error);
}

async function getContact(contactId: string | null) {
  if (!contactId) return null;
  const { data, error } = await createSupabaseAdmin().from("contacts").select("id,company_id,name,email,unsubscribed,verification_status,consent_source").eq("id", contactId).maybeSingle();
  if (error) throw error;
  return data as ContactRow | null;
}

// Stable primary keys let interrupted CRM actions resume without duplicating
// tasks, notifications, or timeline events. Never use this to replay SMTP.
async function insertActionOnce(table: "crm_tasks" | "internal_notifications" | "events", run: RunRow, step: FlowStep, row: Record<string, unknown>) {
  const hex = createHash("sha256").update(`${run.id}:${step.id}:${table}`).digest("hex").slice(0, 32);
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
  const admin = createSupabaseAdmin();
  const { error } = await admin.from(table).insert({ ...row, id });
  if (!error) return;
  if (error.code === "23505") {
    const { data } = await admin.from(table).select("id").eq("id", id).maybeSingle().throwOnError();
    if (data) return;
  }
  throw error;
}

async function requireActionMember(userId: string, task = false) {
  const { data } = await createSupabaseAdmin().from("workspace_members").select("user_id,activated_at,role").eq("user_id", userId).maybeSingle().throwOnError();
  if (!data?.activated_at || task && data.role === "viewer") throw new FlowPreparationRetry("The action's assigned member is unavailable. Choose an active workspace member to resume.", 3_600_000, "data");
}

async function getMailbox(flow: FlowRow, mailboxId: unknown) {
  const admin = createSupabaseAdmin();
  const { data } = await admin.from("workspace_mailboxes").select("*")
    .or(`type.eq.workspace,user_id.eq.${flow.user_id}`).order("created_at", { ascending: false }).throwOnError();
  const mailbox = resolveFlowSender(normalizeMailboxRows(data), flow.user_id, mailboxId);
  return mailbox?.isActive ? mailbox : null;
}

// Real delivery tests resolve the sender with the same rules as live flows.
export async function getFlowTestMailbox(userId: string, mailboxId: unknown, triggerConfig: JsonConfig = {}) {
  if (triggerConfig.senderRouting === "assigned_user_or_team") return (await assignedCustomerSender(userId, null)).mailbox;
  return getMailbox({ id: "", user_id: userId, trigger_type: "new_lead", trigger_config: {}, status: "draft" }, mailboxId);
}

/** Saving a workflow never grants access to another member's private sender. */
export async function validateFlowSenderAccess(viewerId: string, input: FlowInput, ownerId = viewerId) {
  const actions = allFlowActions(input.steps).filter(step => step.type === "send_email" || step.type === "ai_auto_reply" || step.type === "internal_alert" && step.config.channel === "email");
  if (!actions.length) return;
  const assignedRouting = input.triggerConfig.senderRouting === "assigned_user_or_team";
  if (assignedRouting && actions.some(step => step.type === "send_email" || step.type === "ai_auto_reply")) {
    await validateAssignedCustomerSending(viewerId, typeof input.triggerConfig.scopeCompanyId === "string" ? input.triggerConfig.scopeCompanyId : undefined);
    if (ownerId !== viewerId) await validateAssignedCustomerSending(ownerId, typeof input.triggerConfig.scopeCompanyId === "string" ? input.triggerConfig.scopeCompanyId : undefined);
  }
  const { data } = await createSupabaseAdmin().from("workspace_mailboxes").select("id,user_id,type,email,is_default,is_active")
    .or(`type.eq.workspace,user_id.eq.${ownerId}`).order("created_at", { ascending: false }).throwOnError();
  const mailboxes = normalizeMailboxRows(data);
  for (const step of actions) {
    if (assignedRouting && (step.type === "send_email" || step.type === "ai_auto_reply")) continue;
    const choice = step.config.mailboxId;
    const mailbox = resolveFlowSender(mailboxes, ownerId, choice);
    // Disconnected defaults can still be saved as drafts and fixed in Settings.
    if (!mailbox && viewerId === ownerId && (choice == null || ["default", "owner", "workspace"].includes(String(choice)))) continue;
    if (!mailbox || mailbox.type === "personal" && mailbox.userId !== viewerId) {
      throw new Error("Choose your own email account or a shared team email. Other members' personal email accounts cannot be used.");
    }
  }
}

export async function validateFlowResources(userId: string, input: FlowInput) {
  if ((env.flowDryRun ?? env.dryRun) && allFlowActions(input.steps).some(step => step.type === "send_email" && flowEmailStatus(step.config) === "live" || step.type === "ai_auto_reply" || step.type === "internal_alert" && step.config.channel === "email")) {
    throw new Error("Email delivery is temporarily unavailable. Your workflow can be saved as a draft. Please try again later or contact support.");
  }
  const admin = createSupabaseAdmin();
  const connectionChecks = new Map<string, () => Promise<unknown>>();
  if (input.triggerConfig.senderRouting === "assigned_user_or_team") await validateAssignedCustomerSending(userId, typeof input.triggerConfig.scopeCompanyId === "string" ? input.triggerConfig.scopeCompanyId : undefined);
  const checkSender = (mailbox: NonNullable<Awaited<ReturnType<typeof getMailbox>>>) => {
    if (!connectionChecks.has(mailbox.id)) connectionChecks.set(mailbox.id, () => verifyMailboxSmtp({ host: mailbox.smtpHost, port: mailbox.smtpPort, user: mailbox.smtpUsername, pass: mailbox.smtpPassword, from: mailbox.email }, { timeoutMs: 3_500 }));
  };
  if (input.triggerConfig.savedSegmentId) {
    const { data } = await admin.from("company_segments").select("rules").eq("id", input.triggerConfig.savedSegmentId).maybeSingle().throwOnError();
    if (!data) throw new Error("The saved segment no longer exists. Choose another segment before enabling this workflow.");
    segmentRulesSchema.parse(data.rules);
  }
  if (input.triggerType === "email_received" && input.triggerConfig.receivingMailboxId) {
    const { data } = await admin.from("workspace_mailboxes").select("id,type,user_id,is_active").eq("id", input.triggerConfig.receivingMailboxId).maybeSingle().throwOnError();
    if (!data?.is_active || data.type === "personal" && data.user_id !== userId) throw new Error("Choose an active receiving mailbox owned by this workflow's sender or a shared team mailbox.");
  }
  for (const step of allFlowActions(input.steps)) {
    if ((step.type === "send_email" || step.type === "ai_auto_reply") && flowEmailStatus(step.config) !== "live") continue;
    if (step.type === "internal_alert" && step.config.channel === "email") {
      const mailbox = await getMailbox({ id: "", user_id: userId, trigger_type: input.triggerType, trigger_config: input.triggerConfig, status: input.status }, step.config.mailboxId);
      if (!mailbox?.smtpHost || !mailbox.smtpUsername || !mailbox.smtpPassword) throw new Error("Connect a sending email account before enabling email alerts.");
      checkSender(mailbox);
    }
    if (step.type === "send_email" || step.type === "ai_auto_reply") {
      const mailbox = input.triggerConfig.senderRouting === "assigned_user_or_team" ? (await assignedCustomerSender(userId, null)).mailbox : await getMailbox({ id: "", user_id: userId, trigger_type: input.triggerType, trigger_config: input.triggerConfig, status: input.status }, step.config.mailboxId);
      if (!mailbox?.smtpHost || !mailbox.smtpUsername || !mailbox.smtpPassword) throw new Error("Connect a sending email account before turning on this workflow.");
      checkSender(mailbox);
      if (step.type === "ai_auto_reply") {
        if (!hasFlowReplyProvider() && !await resolveGatewayTokenAsync()) throw new Error("Configure a valid, unexpired AI provider before enabling AI auto-reply.");
        await requireAiAutomation(["sending", ...(step.config.attachCatalog ? ["catalogs"] as const : [])], ["emails", "customers", "team", ...(step.config.nurture ? ["billing"] as const : []), ...(step.config.useProducts || step.config.attachCatalog ? ["products"] as const : [])]);
        if (!connectionChecks.has("ai-gateway")) connectionChecks.set("ai-gateway", () => verifyGatewayAccess());
      }
      if ((step.type === "ai_auto_reply" && step.config.attachCatalog) || (step.type === "send_email" && step.config.templateId === "send_catalog")) {
        const { count } = await admin.from("products").select("sku", { count: "exact", head: true }).eq("active", true).not("sku", "like", "SAMPLE-%").not("name", "ilike", "[sample]%").throwOnError();
        if (!count) throw new Error("Add active products before attaching an AI reply catalog.");
      }
    }
    const memberId = step.type === "create_task" && step.config.assigneeType === "user" ? step.config.assigneeId : step.type === "internal_alert" && step.config.userId !== "owner" ? step.config.userId : null;
    if (memberId) {
      const { data } = await admin.from("workspace_members").select("user_id,role").eq("user_id", memberId).not("activated_at", "is", null).maybeSingle().throwOnError();
      if (!data) throw new Error("Choose an active workspace member for tasks and alerts.");
      if (step.type === "create_task" && data.role === "viewer") throw new Error("Choose a workspace member who can manage tasks, rather than a read-only viewer.");
    }
  }
  await Promise.all([...connectionChecks.values()].map(check => check()));
}

async function currentEmailStatus(flowId: string, step: FlowStep) {
  const { data } = await createSupabaseAdmin().from("flow_steps").select("id,type,config").eq("flow_id", flowId).throwOnError();
  const identity = String(step.config.performanceId || step.id);
  const current = allFlowActions((data ?? []) as FlowStep[]).find(action => action.type === step.type && (String(action.config.performanceId || action.id) === identity || action.id === step.id));
  // Removing an email also stops queued snapshots from sending it.
  return current ? flowEmailStatus(current.config) : "draft";
}

async function executeEmail(run: RunRow, flow: FlowRow, step: FlowStep, facts: FlowFacts) {
  const workflowAuthorId = flow.user_id;
  const performanceId = String(step.config.performanceId || step.id);
  const logEmail = (result: JsonConfig) => logRun(run.id, step, { ...result, performanceId });
  if (step.type === "send_email" || step.type === "ai_auto_reply") {
    const status = await currentEmailStatus(flow.id, step);
    if (status === "draft") { await logEmail({ action: "email_skipped", reason: "This email is draft or was removed from the workflow." }); return; }
  }
  if (step.config.mailboxId === "assigned_owner" && flow.trigger_config.senderRouting !== "assigned_user_or_team") {
    throw new FlowPreparationRetry("Choose your own email account or a shared team email. Assigned-salesperson sending is no longer available.", 3_600_000, "configuration");
  }
  if (!matchesProfileFilters(flow.trigger_config, facts) || (step.config.filters && !await matchesRunCondition(step.config.filters as JsonConfig, run, flow, facts))) {
    await logEmail({ action: "email_skipped", reason: "Profile or message filters no longer match." });
    return;
  }
  const stopsOnReply = step.type === "send_email" && step.config.stopOnReply !== false || step.config.stopOnReply === true || run.context?.noReplyGuard === true;
  if (stopsOnReply && facts.customerReplied) {
    await logEmail({ action: "cancelled", reason: "Customer replied" });
    await finishRun(run.id, "cancelled");
    return "terminal" as const;
  }
  let contact = await getContact(run.contact_id);
  if (!contact && run.company_id) {
    // An audience company may gain its first contact during a wait. Resolve
    // only an unambiguous address; never pick an arbitrary person to email.
    let query = createSupabaseAdmin().from("contacts").select("id,company_id,name,email,unsubscribed,verification_status,consent_source").eq("company_id", run.company_id).not("email", "is", null).neq("email", "");
    if (typeof flow.trigger_config.scopeContactId === "string") query = query.eq("id", flow.trigger_config.scopeContactId);
    if (Array.isArray(flow.trigger_config.contactIds)) query = query.in("id", flow.trigger_config.contactIds);
    const { data } = await query.order("id").limit(2).throwOnError();
    if (data && data.length > 1) throw new FlowPreparationRetry("More than one contact is available. Select the intended customer in this workflow to resume the email action.", 3_600_000, "data");
    if (data?.length === 1) {
      contact = data[0] as ContactRow;
      run.contact_id = contact.id;
      await createSupabaseAdmin().from("flow_runs").update({ contact_id: contact.id }).eq("id", run.id).throwOnError();
    }
  }
  if (!contact) throw new FlowPreparationRetry("Email action is waiting for a CRM contact. Add a contact with an email to this company; this run will resume automatically.", 3_600_000, "data");
  if (run.company_id && contact.company_id !== run.company_id) {
    await logEmail({ action: "cancelled", reason: "The contact moved to another company during this workflow." });
    await finishRun(run.id, "cancelled");
    return "terminal" as const;
  }
  if (!matchesFlowCustomer(flow.trigger_config ?? {}, contact.id) || !matchesFlowScope(flow.trigger_config ?? {}, contact.company_id, contact.id)) {
    await logEmail({ action: "cancelled", reason: "Customer is no longer selected for this workflow." });
    await finishRun(run.id, "cancelled");
    return "terminal" as const;
  }
  const admin = createSupabaseAdmin();
  const routedSender = flow.trigger_config.senderRouting === "assigned_user_or_team" ? await assignedCustomerSender(workflowAuthorId, contact.company_id) : null;
  if (routedSender) flow = { ...flow, user_id: routedSender.actorId };
  const senderChoice = routedSender?.mailbox.id ?? step.config.mailboxId;
  const automatedMailbox = routedSender?.mailbox ?? await getMailbox(flow, senderChoice);
  if (Number(step.config.smartSendingHours) > 0) {
    const since = new Date(Date.now() - Number(step.config.smartSendingHours) * 3_600_000).toISOString();
    const { count } = await admin.from("mailbox_sent_messages").select("id", { count: "exact", head: true }).eq("user_id", flow.user_id).eq("to_email", contact.email.toLowerCase()).gte("sent_at", since).throwOnError();
    if (count) { await logEmail({ action: "email_skipped", reason: "Smart Sending: this customer was emailed recently." }); return; }
  }
  const { data: conversationAutomation, error: automationError } = await admin.from("email_auto_replies").select("id").eq("recipient", contact.email.toLowerCase())
    .eq("mailbox_id", run.context?.receivingMailboxId || automatedMailbox?.id || "00000000-0000-0000-0000-000000000000")
    .eq("thread_key", String(run.context?.emailThreadId || run.conversation_id)).eq("enabled", true).limit(1).maybeSingle();
  if (automationError && !isAutoReplySchemaMissing(automationError)) throw automationError;
  if (conversationAutomation) {
    await logEmail({ action: "cancelled", reason: "Conversation AI auto-reply is handling this customer." });
    await finishRun(run.id, "cancelled");
    return "terminal" as const;
  }
  if (step.config.sendWindow === "business_hours") {
    const resumeAt = nextBusinessWindow(new Date(), await getWorkspaceSettings());
    if (resumeAt) {
      await Promise.all([
        admin.from("flow_runs").update({ next_run_at: resumeAt.toISOString(), locked_at: null }).eq("id", run.id).throwOnError(),
        logRun(run.id, step, { action: "waiting_for_send_window", nextRunAt: resumeAt.toISOString() }),
      ]);
      return "waiting" as const;
    }
  }
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const { count } = await admin.from("mailbox_sent_messages").select("id", { count: "exact", head: true }).eq("user_id", flow.user_id).gte("sent_at", today.toISOString()).throwOnError();
  const { count: suppressed } = await admin.from("suppression").select("email", { count: "exact", head: true }).eq("email", contact.email).throwOnError();
  // Form inquiries and received customer emails can be answered without a
  // third-party address check. Never relabel those contacts as verified.
  const formInquiry = ["shopify_b2b_form", "shopify_b2b_form_opt_in", "meta_lead_ads"].includes(contact.consent_source ?? "");
  const { count: inboundCount } = !formInquiry && contact.verification_status !== "valid"
    ? await admin.from("emails").select("id", { count: "exact", head: true }).eq("contact_id", contact.id).eq("direction", "received").or(`owner_id.is.null,owner_id.eq.${flow.user_id}`).throwOnError()
    : { count: 0 };
  const inquiryResponse = ["unverified", "unknown"].includes(contact.verification_status) && (formInquiry || Boolean(inboundCount));
  const decision = evaluateSend({ email: contact.email, verified: contact.verification_status === "valid", inquiryResponse, unsubscribed: contact.unsubscribed, suppressed: Boolean(suppressed), sentToday: count ?? 0, dailyLimit: env.DAILY_SEND_LIMIT, bounceRate: 0, bouncePausePercent: env.BOUNCE_PAUSE_PERCENT, dryRun: (env.flowDryRun ?? env.dryRun) });
  if (!decision.allowed) {
    if (decision.reason === "Daily mailbox limit reached") {
      const tomorrow = new Date(today); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      throw new FlowPreparationRetry(decision.reason, tomorrow.getTime() - Date.now(), "daily_limit");
    }
    if (decision.reason === "Address is not verified" && ["unverified", "unknown"].includes(contact.verification_status)) throw new FlowPreparationRetry("Address is not verified and no customer inquiry is available yet. Verify the contact or restore its incoming message; this action will recheck automatically.", 60_000, "data");
    await logEmail({ action: "email_skipped", reason: decision.reason });
    return;
  }
  const template = emailTemplates[String(step.config.templateId)];
  if (step.type === "send_email" && !template && step.config.templateId !== "custom") throw new Error("The selected email template is unavailable.");
  let subject = step.type === "ai_auto_reply" ? "AI personalized reply" : renderTemplate(String(step.config.subject || template?.subject || ""), contact);
  let body = step.type === "ai_auto_reply" ? "" : renderTemplate(String(step.config.body || template?.body || ""), contact);
  if (decision.mode === "dry-run") {
    await logEmail({ action: "email_dry_run", to: contact.email, subject, aiGenerated: step.type === "ai_auto_reply", catalogRequested: step.config.attachCatalog === true, reason: decision.reason });
    return "continue" as const;
  }
  const mailbox = routedSender?.mailbox ?? await getMailbox(flow, senderChoice);
  if (!mailbox?.smtpHost || !mailbox.smtpUsername || !mailbox.smtpPassword) throw new FlowPreparationRetry("The selected sender mailbox is unavailable or incomplete. Reconnect it to resume this action.", 3_600_000, "configuration");
  const receivingMailboxId = typeof run.context?.receivingMailboxId === "string" ? run.context.receivingMailboxId : mailbox.id;
  const receivingActorId = typeof run.context?.lastSenderUserId === "string" ? run.context.lastSenderUserId : flow.user_id;
  const dormant = flow.trigger_type === "dormant_customer";
  const workspaceDormant = dormant && Object.hasOwn(run.context ?? {}, "dormantOwnerId");
  await requireFreshFlowMailbox(receivingMailboxId, receivingActorId);
  if (workspaceDormant) await requireFreshDormantCompanyMail(contact.company_id);
  const stillDormant = () => currentDormantFlowRunEligible({ ...flow, user_id: workflowAuthorId }, run);
  if (dormant && !await stillDormant()) {
    await logEmail({ action: "cancelled", reason: "Customer is no longer eligible for inactive follow-up." });
    await finishRun(run.id, "cancelled");
    return "terminal" as const;
  }
  const origin = run.context?.inquiryOrigin;
  const aiReply = step.type === "ai_auto_reply" ? await prepareFlowAiReply({ userId: flow.user_id, contextUserId: workflowAuthorId, contactId: contact.id, companyId: contact.company_id, conversationId: String(run.context?.emailThreadId || run.conversation_id), config: step.config,
    onGeneration: generation => logEmail({ action: "ai_usage", ...generation, costUsd: null }),
    authorizeContext: dormant ? async () => {
      if (!await stillDormant()) throw new DormantContextRevoked("Inactive follow-up authorization changed during preparation.");
    } : undefined,
    inquiryBefore: dormant ? undefined : run.started_at, inquiryOrigin: origin && typeof origin === "object" && !Array.isArray(origin) && typeof origin.source === "string" && typeof origin.id === "string" ? { source: origin.source, id: origin.id } : undefined }).catch(cause => { throw flowPreparationError(cause); }) : null;
  let attachments = aiReply?.attachments ?? (step.config.templateId === "send_catalog" ? await prepareFlowTemplateCatalog(flow.user_id) : []);
  // Capture the actual catalog before footer preparation adds inline images.
  const catalogAttached = flowCatalogAttached(attachments);
  if (aiReply) { subject = aiReply.subject; body = aiReply.body; }
  const conversationId = String(run.context?.emailThreadId || run.conversation_id);
  const { data: previous } = step.config.replyInThread !== false
    ? await admin.from("emails").select("message_id").eq("contact_id", contact.id).eq("thread_id", conversationId).or(`owner_id.is.null,owner_id.eq.${flow.user_id}`).not("message_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle().throwOnError()
    : { data: null };
  const inReplyTo = aiReply?.inReplyTo || previous?.message_id;
  const threadId = step.config.replyInThread === false ? `flow:${randomUUID()}` : aiReply?.threadId || conversationId;
  const replyHeaders = inReplyTo ? { inReplyTo, references: [inReplyTo] } : {};
  const footer = await getUserEmailFooter(flow.user_id);
  if (footer?.html) body = removeStandardSignoff(body);
  const content = await prepareUserEmail(flow.user_id, { ...buildFlowEmail({ body, config: step.config, contact, runId: run.id, stepId: performanceId, flowId: flow.id, appUrl: env.NEXT_PUBLIC_APP_URL, secret: env.supabaseSecretKey! }), attachments }, false, footer);
  attachments = content.attachments as typeof attachments;
  body = content.text;
  const sentRecordId = randomUUID();
  const storedAttachments: Array<{ filename: string; contentType: string; size: number; path: string; cid?: string }> = [];
  const uploadPaths: string[] = [];
  let sent;
  let submissionStarted = false;
  let emailReserved = false;
  let responseClaimId: string | null = null;
  try {
    for (const [index, attachment] of attachments.entries()) {
      const path = `${flow.user_id}/${sentRecordId}/${index}`;
      uploadPaths.push(path);
      await uploadFlowAttachment((options) => admin.storage.from("mailbox-attachments").upload(path, attachment.content, { contentType: attachment.contentType, ...options }));
      storedAttachments.push({ filename: attachment.filename, contentType: attachment.contentType, size: attachment.content.length, path, ...( "cid" in attachment ? { cid: attachment.cid as string } : {}) });
    }
    if (aiReply) await requireAiAutomation(["sending", ...(step.config.attachCatalog ? ["catalogs"] as const : [])], ["emails", "customers", "team", ...(step.config.nurture ? ["billing"] as const : []), ...(step.config.useProducts || step.config.attachCatalog ? ["products"] as const : [])]);
    // Preparation can take minutes. Re-read live restrictions at the final boundary.
    const { data: currentFlow } = await admin.from("flows").select("id,user_id,trigger_type,status,trigger_config").eq("id", flow.id).maybeSingle().throwOnError();
    if (!currentFlow || currentFlow.status !== "live") throw new FlowPreparationRetry("Workflow paused or stopped before sending. Resume it to recheck this action.", 60_000, "configuration");
    if ((currentFlow.trigger_config?.senderRouting ?? "step") !== (flow.trigger_config.senderRouting ?? "step"))
      throw new FlowPreparationRetry("Workflow sender settings changed during preparation. The email will be prepared again using the current sender rule.", 1_000, "data");
    if (workspaceDormant) await requireFreshDormantCompanyMail(contact.company_id);
    else {
      const projection = await syncFlowMailboxMessages({ mailboxId: receivingMailboxId, contactId: contact.id, deadline: Date.now() + 15_000 })
        .catch(cause => { throw new FlowPreparationRetry(`Incoming mail could not be checked before sending: ${workflowErrorMessage(cause)}`, 60_000, "provider"); });
      if (projection && !projection.complete) throw new FlowPreparationRetry("Incoming mail is still being synchronized. This action will recheck before sending.", 60_000, "provider");
    }
    await requireFreshFlowMailbox(receivingMailboxId, receivingActorId);
    const latestContact = await getContact(contact.id);
    if (dormant) {
      const { data: currentRun } = await admin.from("flow_runs").select("status").eq("id", run.id).maybeSingle().throwOnError();
      if (currentRun?.status !== "active" || currentFlow.user_id !== workflowAuthorId || !await dormantFlowRunEligible(currentFlow as FlowRow, run)) {
        if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
        await logEmail({ action: "cancelled", reason: "Customer is no longer eligible for inactive follow-up." });
        await finishRun(run.id, "cancelled");
        return "terminal" as const;
      }
    }
    if (!latestContact || latestContact.email !== contact.email || latestContact.company_id !== contact.company_id) throw new FlowPreparationRetry("The recipient changed during preparation. Review the current contact before sending.", 60_000, "data");
    if (latestContact.verification_status !== contact.verification_status || latestContact.consent_source !== contact.consent_source) throw new FlowPreparationRetry("Recipient eligibility changed during preparation. This action will re-evaluate the current contact.", 60_000, "data");
    const latestFacts = await loadRunFacts(run, { ...flow, trigger_config: currentFlow.trigger_config });
    const currentFiltersMatch = matchesFlowCustomer(currentFlow.trigger_config, latestContact.id) && matchesFlowScope(currentFlow.trigger_config, latestContact.company_id, latestContact.id)
      && matchesProfileFilters(currentFlow.trigger_config, latestFacts) && (!step.config.filters || await matchesRunCondition(step.config.filters as JsonConfig, run, flow, latestFacts));
    if (!currentFiltersMatch || stopsOnReply && latestFacts.customerReplied) {
      await logEmail({ action: "email_skipped", reason: latestFacts.customerReplied ? "Customer replied during preparation." : "Audience filters changed during preparation." });
      if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
      if (stopsOnReply && latestFacts.customerReplied) { await finishRun(run.id, "cancelled"); return "terminal" as const; }
      return "continue" as const;
    }
    const { count: latestSuppressed } = await admin.from("suppression").select("email", { count: "exact", head: true }).eq("email", latestContact.email).throwOnError();
    if (latestContact.unsubscribed || latestSuppressed) {
      await logEmail({ action: "email_skipped", reason: latestContact.unsubscribed ? "Contact unsubscribed during preparation." : "Contact was suppressed during preparation." });
      if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
      await finishRun(run.id, "cancelled");
      return "terminal" as const;
    }
    let inboundQuery = admin.from("emails").select("message_id,automatic_response").eq("contact_id", contact.id).eq("direction", "received")
      .or(`owner_id.is.null,owner_id.eq.${flow.user_id}`);
    const currentThread = String(run.context?.emailThreadId || run.conversation_id);
    if (!/^(company:|shopify:|lead:)/.test(currentThread)) inboundQuery = inboundQuery.eq("thread_id", currentThread);
    const { data: latestInbound } = await inboundQuery.order("created_at", { ascending: false }).limit(1).maybeSingle().throwOnError();
    if (flow.trigger_type === "email_received" && latestInbound?.automatic_response) {
      await logEmail({ action: "email_skipped", reason: "Automatic response detected. No reply sent." });
      if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
      return "continue" as const;
    }
    if (aiReply && (latestInbound?.message_id ?? null) !== (aiReply.contextMessageId ?? null)) throw new FlowPreparationRetry("A new customer message arrived during preparation. The reply will be regenerated from the latest context.", 1_000, "provider");
    const [{ data: outbound }, { data: ownSends }] = await Promise.all([
      admin.from("mailbox_sent_messages").select("message_id").eq("to_email", contact.email.toLowerCase()).eq("status", "sent")
        .gt("sent_at", String(run.context?.replySince || run.started_at)).order("sent_at", { ascending: false }).limit(20).throwOnError(),
      admin.from("flow_run_logs").select("result").eq("run_id", run.id).eq("result->>action", "email_sent").throwOnError(),
    ]);
    const ownMessageIds = new Set((ownSends ?? []).map(log => log.result?.messageId));
    if ((outbound ?? []).some(message => !ownMessageIds.has(message.message_id))) {
      await logEmail({ action: "email_skipped", reason: "A teammate already replied after this action was triggered." });
      if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
      await finishRun(run.id, "cancelled");
      return "terminal" as const;
    }
    if (step.type === "send_email" || step.type === "ai_auto_reply") {
      const status = await currentEmailStatus(flow.id, step);
      if (status !== "live") {
        if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
        await logEmail({ action: "email_skipped", reason: "This email was made draft or removed during preparation." });
        return "continue" as const;
      }
    }
    // A receipt can match multiple live flows. Claim its response atomically;
    // per-flow enrollment deduplication alone does not prevent two replies.
    if (flow.trigger_type === "new_lead" || flow.trigger_type === "email_received" && latestInbound?.message_id) {
      const firstLeadReply = flow.trigger_type === "new_lead" && !(ownSends || []).length;
      const claimKey = latestInbound?.message_id && (flow.trigger_type === "email_received" || firstLeadReply)
        ? `response:${contact.id}:${normalizeMessageId(latestInbound.message_id)}` : `new-lead:${contact.id}:${(ownSends || []).length}`;
      const hash = createHash("sha256").update(claimKey).digest("hex");
      responseClaimId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
      const { error: claimError } = await admin.from("flow_run_logs").insert({ id: responseClaimId, run_id: run.id, result: { action: "response_claimed", claimStepId: step.id, messageId: latestInbound?.message_id || null } });
      if (claimError) {
        if (claimError.code !== "23505") throw claimError;
        const { data: claim } = await admin.from("flow_run_logs").select("run_id,result").eq("id", responseClaimId).single().throwOnError();
        responseClaimId = null;
        if (claim.run_id !== run.id || (claim.result?.claimStepId || claim.result?.stepId) !== step.id) {
          await logEmail({ action: "email_skipped", reason: "Another workflow has already claimed the response to this message." });
          if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
          await finishRun(run.id, "cancelled");
          return "terminal" as const;
        }
      }
    }
    if (routedSender) {
      const [{ data: latestFlow }, currentSender] = await Promise.all([
        admin.from("flows").select("status,trigger_config").eq("id", flow.id).maybeSingle().throwOnError(),
        assignedCustomerSender(workflowAuthorId, contact.company_id),
      ]);
      if (latestFlow?.status !== "live" || latestFlow.trigger_config?.senderRouting !== "assigned_user_or_team"
        || currentSender.assignedUserId !== routedSender.assignedUserId || currentSender.actorId !== routedSender.actorId || currentSender.mailbox.id !== mailbox.id)
        throw new FlowPreparationRetry("The customer's assigned user or available sender changed during preparation. The email will be prepared again before sending.", 1_000, "data");
    }
    if (!await reserveWorkflowEmail(run.id, step.id)) {
      if (uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
      await logEmail({ action: "email_skipped", reason: "This workflow email was already sent." });
      return "continue" as const;
    }
    emailReserved = true;
    run.context = { ...run.context, executionCheckpoint: { stepId: step.id, type: step.type, phase: "submitting" } };
    await admin.from("flow_runs").update({ context: run.context }).eq("id", run.id).throwOnError();
    submissionStarted = true;
    try {
      sent = await submitFlowEmail(() => sendMailboxEmail({ host: mailbox.smtpHost, port: mailbox.smtpPort, user: mailbox.smtpUsername, pass: mailbox.smtpPassword, from: mailbox.email }, { to: contact.email, subject, ...content, ...replyHeaders, attachments }));
    } catch (cause) {
      if (!workflowEmailNotSubmitted(cause)) await finishWorkflowEmail(run.id, step.id, "uncertain");
      const error = cause as { code?: string; command?: string };
      const authFailure = /^AUTH(?:\s|$)/.test(error.command || "") && error.code === "EAUTH";
      if (/^SMTP connection failed before submission:/.test(workflowErrorMessage(cause)) || authFailure) {
        submissionStarted = false;
        run.context = { ...run.context, executionCheckpoint: { stepId: step.id, type: step.type, phase: "preparing" } };
        await admin.from("flow_runs").update({ context: run.context }).eq("id", run.id).throwOnError();
        throw new FlowPreparationRetry(workflowErrorMessage(cause), authFailure ? 3_600_000 : 60_000, authFailure ? "configuration" : "provider");
      }
      throw cause;
    }
  } catch (error) {
    if (emailReserved && (!submissionStarted || workflowEmailNotSubmitted(error))) await finishWorkflowEmail(run.id, step.id, "released");
    if (!submissionStarted && uploadPaths.length) await admin.storage.from("mailbox-attachments").remove(uploadPaths);
    if (!submissionStarted && responseClaimId) await admin.from("flow_run_logs").delete().eq("id", responseClaimId).eq("run_id", run.id).throwOnError();
    throw error;
  }
  run.context = { ...run.context, emailThreadId: threadId, replySince: new Date().toISOString(),
    ...(routedSender ? { lastSenderUserId: flow.user_id, receivingMailboxId: mailbox.id } : {}),
    executionCheckpoint: { stepId: step.id, type: step.type, phase: "accepted", messageId: sent.messageId || null } };
  // These tables' triggers update the same customer-tag facts in different
  // orders. Parallel requests deadlocked after SMTP had already accepted mail.
  // Save the accepted checkpoint first, then persist each projection in order.
  // Database-only rollback retries must never encompass SMTP submission.
  await admin.from("flow_runs").update({ context: run.context }).eq("id", run.id).throwOnError();
  await finishWorkflowEmail(run.id, step.id, "sent");
  await admin.from("mailbox_sent_messages").insert({ id: sentRecordId, user_id: flow.user_id, mailbox_id: mailbox.id, message_id: sent.messageId || null, thread_key: threadId, in_reply_to: inReplyTo || null, reference_ids: inReplyTo ? [inReplyTo] : [], from_email: mailbox.email, to_email: contact.email, subject, body, body_html: content.html || null, status: "sent", attachments: storedAttachments }).throwOnError();
  await admin.from("emails").insert({ contact_id: contact.id, direction: "sent", subject, body, thread_id: threadId, owner_id: flow.user_id, message_id: sent.messageId || null, status: "sent", step: run.current_step + 1, sent_at: new Date().toISOString() }).throwOnError();
  await logEmail({ action: "email_sent", to: contact.email, subject, messageId: sent.messageId || null, aiGenerated: Boolean(aiReply), catalogAttached });
  return "continue" as const;
}

async function executeAction(run: RunRow, flow: FlowRow, step: FlowStep, facts: FlowFacts) {
  const admin = createSupabaseAdmin();
  if (step.type === "send_email" || step.type === "ai_auto_reply") return executeEmail(run, flow, step, facts);
  if (step.type === "create_task") {
    const { data: pipeline } = run.company_id && step.config.assigneeType !== "user" ? await admin.from("pipeline").select("owner_id").eq("company_id", run.company_id).maybeSingle().throwOnError() : { data: null };
    const assignee = String(step.config.assigneeType === "user" ? step.config.assigneeId : pipeline?.owner_id || flow.user_id);
    await requireActionMember(assignee, true);
    await insertActionOnce("crm_tasks", run, step, { flow_run_id: run.id, company_id: run.company_id, contact_id: run.contact_id, assigned_to: assignee, follows_company_owner: step.config.assigneeType !== "user", title: step.config.title, notes: step.config.notes || null, priority: step.config.priority || "normal", due_at: new Date(Date.now() + Number(step.config.dueInDays || 0) * 86_400_000).toISOString() });
    await logRun(run.id, step, { action: "task_created", title: step.config.title });
  } else if (step.type === "change_category") {
    const messageKey = String(run.context?.messageKey || run.conversation_id);
    if (isCustomerTag(step.config.category)) {
      const { data: contact } = run.contact_id ? await admin.from("contacts").select("email").eq("id", run.contact_id).maybeSingle().throwOnError() : { data: null };
      const saved = await saveSharedEmailTag({ messageKey, tag: step.config.category, companyId: run.company_id, contactEmail: contact?.email, source: "flow",
        ...(!/^(company:|shopify:)/.test(run.conversation_id) ? { conversationKeys: [`conversation:${run.conversation_id}`] } : {}) });
      await logRun(run.id, step, { action: "category_changed", category: step.config.category, reason: step.config.reason || null });
      if (saved.categoryChanged) await enrollAllowedFlows({ type: "category_changed", conversationId: run.conversation_id, messageKey,
        contactId: run.contact_id, companyId: run.company_id, category: step.config.category, eventKey: `category:${run.id}:${step.id}` }, { deferExecution: true });
      return;
    }
    const { data: previous } = await admin.from("email_inbox_state").select("category").eq("user_id", flow.user_id).eq("message_key", messageKey).maybeSingle().throwOnError();
    await admin.from("email_inbox_state").upsert({ user_id: flow.user_id, message_key: messageKey, category: step.config.category, updated_at: new Date().toISOString() }, { onConflict: "user_id,message_key", ignoreDuplicates: false }).throwOnError();
    await logRun(run.id, step, { action: "category_changed", category: step.config.category, reason: step.config.reason || null });
    if (previous?.category !== step.config.category) await enrollAllowedFlows({ type: "category_changed", conversationId: run.conversation_id, messageKey,
      contactId: run.contact_id, companyId: run.company_id, category: String(step.config.category), eventKey: `category:${run.id}:${step.id}` }, { deferExecution: true });
  } else if (step.type === "update_company") {
    if (!run.company_id) throw new Error("Update company requires a company-backed workflow run.");
    const { data: previous } = await admin.from("companies").select("segment").eq("id", run.company_id).maybeSingle().throwOnError();
    if (!previous) throw new Error("The workflow company no longer exists.");
    const writes = [];
    if (step.config.companyStatus || step.config.segment) writes.push(admin.from("companies").update({
      ...(step.config.companyStatus ? { status: step.config.companyStatus } : {}),
      ...(step.config.segment ? { segment: step.config.segment } : {}),
    }).eq("id", run.company_id));
    const results = await Promise.all(writes);
    const failed = results.find((result) => result.error);
    if (failed?.error) throw failed.error;
    await insertActionOnce("events", run, step, { company_id: run.company_id, actor_id: flow.user_id, type: "flow_company_updated", data: { summary: step.config.note || "Company fields updated by automation.", flow_id: flow.id } });
    await logRun(run.id, step, { action: "company_updated", companyStatus: step.config.companyStatus || null, segment: step.config.segment || null });
    if (step.config.segment && previous.segment !== step.config.segment) await enrollAllowedFlows({
      type: "company_segment_changed", conversationId: run.conversation_id, contactId: run.contact_id, companyId: run.company_id,
      segment: String(step.config.segment), eventKey: `segment:${run.id}:${step.id}`,
    }, { deferExecution: true });
  } else if (step.type === "internal_alert") {
    const { data: pipeline } = run.company_id ? await admin.from("pipeline").select("owner_id").eq("company_id", run.company_id).maybeSingle().throwOnError() : { data: null };
    const userId = String(step.config.userId === "owner" ? pipeline?.owner_id || flow.user_id : step.config.userId);
    await requireActionMember(userId);
    await insertActionOnce("internal_notifications", run, step, { flow_run_id: run.id, user_id: userId, channel: step.config.channel || "in_app", message: step.config.message, conversation_id: run.conversation_id, include_thread_link: step.config.includeThreadLink !== false });
    let delivery = "in_app";
    if (step.config.channel === "email") {
      if ((env.flowDryRun ?? env.dryRun)) delivery = "email_dry_run";
      else {
        const [{ data: recipient }, mailbox] = await Promise.all([admin.auth.admin.getUserById(userId), getMailbox(flow, step.config.mailboxId)]);
        if (!recipient.user?.email || !mailbox) throw new FlowPreparationRetry("The alert recipient or sender mailbox is unavailable.", 3_600_000, "configuration");
        run.context = { ...run.context, executionCheckpoint: { stepId: step.id, type: step.type, phase: "submitting" } };
        await admin.from("flow_runs").update({ context: run.context }).eq("id", run.id).throwOnError();
        await submitFlowEmail(() => sendMailboxEmail({ host: mailbox.smtpHost, port: mailbox.smtpPort, user: mailbox.smtpUsername, pass: mailbox.smtpPassword, from: mailbox.email }, { to: recipient.user.email!, subject: `Filazoo CRM alert · ${flow.id.slice(0, 8)}`, text: `${step.config.message}${step.config.includeThreadLink !== false ? `\n\n${env.NEXT_PUBLIC_APP_URL}${flowConversationPath(String(run.context?.emailThreadId || run.conversation_id))}` : ""}` }));
        delivery = "email_sent";
      }
    }
    await logRun(run.id, step, { action: "alert_created", delivery });
  }
  return "continue" as const;
}

export async function processFlowRun(runId: string, options: { deadline?: number } = {}) {
  if (!await workspaceAllowsFlowRuntime()) return { status: "plan_blocked", processed: 0 };
  return processAllowedFlowRun(runId, options);
}

async function processAllowedFlowRun(runId: string, options: { deadline?: number } = {}) {
  const admin = createSupabaseAdmin();
  const { data: runData, error: runError } = await admin.from("flow_runs").select("id,flow_id,conversation_id,contact_id,company_id,current_step,status,next_run_at,started_at,context").eq("id", runId).maybeSingle();
  if (runError || !runData) throw new Error(runError?.message || "Workflow run not found.");
  let run = runData as RunRow;
  if (run.status !== "active" || (run.next_run_at && Date.parse(run.next_run_at) > Date.now())) return { status: run.status, processed: 0 };
  const [{ data: flowData, error: flowError }, { data: stepRows, error: stepError }] = await Promise.all([
    admin.from("flows").select("id,user_id,trigger_type,trigger_config,status").eq("id", run.flow_id).maybeSingle(),
    admin.from("flow_steps").select("id,flow_id,position,type,config").eq("flow_id", run.flow_id).order("position"),
  ]);
  if (flowError || !flowData || stepError) throw new Error(flowError?.message || stepError?.message || "Workflow definition is unavailable.");
  const flow = flowData as FlowRow;
  if (flow.status === "paused") return { status: "paused", processed: 0 };
  if (flow.status !== "live") { await finishRun(run.id, "cancelled"); return { status: "cancelled", processed: 0 }; }
  const { data: claimed } = await admin.from("flow_runs").update({ locked_at: new Date().toISOString() }).eq("id", run.id).eq("status", "active").is("locked_at", null)
    .or(`next_run_at.is.null,next_run_at.lte.${new Date().toISOString()}`)
    .select("id,flow_id,conversation_id,contact_id,company_id,current_step,status,next_run_at,started_at,context").maybeSingle().throwOnError();
  if (!claimed) return { status: "locked", processed: 0 };
  // Another worker may have advanced to a wait between the read and claim.
  // Only the atomically claimed row is an authoritative execution cursor.
  run = claimed as RunRow;
  let index = run.current_step;
  let processed = 0;
  let currentStep: FlowStep | undefined;
  try {
    if (flow.trigger_type === "dormant_customer" || run.context?.automationKind === "dormant_customer" || Object.hasOwn(run.context ?? {}, "dormantOwnerId")) {
      if (!await dormantFlowRunEligible(flow, run)) {
        await logRun(run.id, null, { action: "cancelled", reason: "Customer activity, order, ownership or manual follow-up changed. Inactive follow-up stopped." });
        await finishRun(run.id, "cancelled");
        return { status: "cancelled", processed: 0 };
      }
    }
    if (flow.trigger_config.flowScope) {
      const contact = run.contact_id ? await getContact(run.contact_id) : null;
      const currentCompanyId = run.contact_id ? contact?.company_id : run.company_id;
      if (!matchesFlowScope(flow.trigger_config, currentCompanyId, contact?.id)) {
        await logRun(run.id, null, { action: "cancelled", reason: "Contact no longer matches this email or company workflow." });
        await finishRun(run.id, "cancelled");
        return { status: "cancelled", processed: 0 };
      }
    }
    const snapshot = typeof run.context?.definition === "string" ? JSON.parse(run.context.definition) as FlowStep[] : stepRows;
    const savedSteps = (snapshot ?? []) as FlowStep[];
    if (hasRetiredSalesConfig({ triggerType: flow.trigger_type, triggerConfig: flow.trigger_config, steps: savedSteps })) {
      await logRun(run.id, null, { action: "cancelled", reason: retiredSalesMessage });
      await finishRun(run.id, "cancelled");
      return { status: "cancelled", processed: 0 };
    }
    const validated = flowInputSchema.parse({ name: "Runtime validation", triggerType: flow.trigger_type, triggerConfig: flow.trigger_config, status: "live", steps: savedSteps });
    const steps = savedSteps.map((step, index) => ({ ...step, config: validated.steps[index].config }));
    while (index < steps.length) {
      const step = steps[index]!;
      const providerAction = step.type === "ai_auto_reply" || step.type === "send_email" || step.type === "internal_alert" && step.config.channel === "email";
      // Yield only between saved actions. Never abandon a pending SMTP send.
      if (options.deadline && Date.now() > options.deadline - (providerAction ? 210_000 : 2_000)) {
        await admin.from("flow_runs").update({ current_step: index, locked_at: null, next_run_at: new Date().toISOString() }).eq("id", run.id).throwOnError();
        return { status: "deferred", processed };
      }
      currentStep = step;
      const { data: liveState } = await admin.from("flows").select("status").eq("id", flow.id).maybeSingle().throwOnError();
      if (liveState?.status !== "live") throw new FlowPreparationRetry("Workflow paused or stopped. This action is waiting for it to resume.", 60_000, "configuration");
      run.context = { ...run.context, executionCheckpoint: { stepId: step.id, performanceId: String(step.config.performanceId || step.id), type: step.type, phase: "preparing" } };
      await admin.from("flow_runs").update({ context: run.context }).eq("id", run.id).throwOnError();
      const facts = await loadRunFacts(run, flow);
      if (step.type === "split") {
        const paths = Array.isArray(step.config.paths) ? step.config.paths : [];
        let selected: (typeof paths)[number] | undefined;
        const cache = new Map<number, Promise<FlowFacts>>();
        for (const path of paths) {
          if (path && typeof path === "object" && !Array.isArray(path) && (path.condition === null || await matchesRunCondition(path.condition as JsonConfig, run, flow, facts, cache))) { selected = path; break; }
        }
        const selectedPath = selected && typeof selected === "object" && !Array.isArray(selected) ? selected : null;
        const nested = selectedPath && Array.isArray(selectedPath.steps) ? selectedPath.steps as unknown as FlowStep[] : [];
        const expanded = [...steps.slice(0, index), ...nested, ...steps.slice(index + 1)];
        run.context = { ...(run.context ?? {}), definition: JSON.stringify(expanded) };
        await Promise.all([
          admin.from("flow_runs").update({ context: run.context, current_step: index, next_run_at: null }).eq("id", run.id).throwOnError(),
          logRun(run.id, step, { action: "split_evaluated", pathId: selectedPath?.id || null, pathName: selectedPath?.name || "Everyone else" }),
        ]);
        steps.splice(0, steps.length, ...expanded);
        processed += 1;
        continue;
      }
      if (step.type === "wait") {
        // The first delay starts at intake/receipt, including scanner recovery.
        const firstEventAt = new Date(String(flow.trigger_type === "no_reply" ? run.started_at : step.config.anchor === "trigger" ? run.context?.triggerAt || run.started_at : run.context?.replySince || run.started_at));
        const waitFrom = (index === 0 || step.config.anchor === "trigger") && Number.isFinite(firstEventAt.getTime())
          ? new Date(Math.min(firstEventAt.getTime(), Date.now())) : new Date();
        const nextRunAt = calculateWaitUntil(step.config, waitFrom);
        await Promise.all([
          admin.from("flow_runs").update({ current_step: index + 1, next_run_at: nextRunAt.toISOString(), locked_at: null }).eq("id", run.id).throwOnError(),
          logRun(run.id, step, { action: "waiting", nextRunAt: nextRunAt.toISOString() }),
        ]);
        return { status: "waiting", processed: processed + 1, nextRunAt: nextRunAt.toISOString() };
      }
      if (step.type === "if_condition") {
        const matched = await matchesRunCondition(step.config, run, flow, facts);
        const action = String(matched ? step.config.action || "continue" : step.config.unmatchedAction || "continue");
        await logRun(run.id, step, { action: "condition_evaluated", matched, branch: action });
        processed += 1;
        if (action === "stop_flow") { await finishRun(run.id, "done"); return { status: "done", processed }; }
        if (step.config.field === "customer_replied" && !matched && step.config.action === "stop_flow") run.context = { ...run.context, noReplyGuard: true };
        if (action === "skip_next" && steps[index + 1]) await logRun(run.id, steps[index + 1], { action: "action_skipped", reason: "Skipped by the preceding condition." });
        index += action === "skip_next" ? 2 : 1;
        await admin.from("flow_runs").update({ current_step: index, next_run_at: null, context: run.context }).eq("id", run.id).throwOnError();
        continue;
      }
      if (step.type === "stop") {
        await logRun(run.id, step, { action: "stopped", reason: step.config.reason || null });
        await finishRun(run.id, step.config.outcome === "cancelled" ? "cancelled" : "done");
        return { status: step.config.outcome === "cancelled" ? "cancelled" : "done", processed: processed + 1 };
      }
      run.current_step = index;
      const result = await executeAction(run, flow, step, facts);
      processed += 1;
      if (result === "terminal") return { status: "cancelled", processed };
      if (result === "waiting") return { status: "waiting", processed };
      index += 1;
      const cleanContext = { ...run.context };
      delete cleanContext.executionCheckpoint;
      delete cleanContext.preparationRetry;
      delete cleanContext.executionState;
      delete cleanContext.emailPausedStepId;
      run.context = cleanContext;
      await admin.from("flow_runs").update({ current_step: index, next_run_at: null, context: run.context }).eq("id", run.id).throwOnError();
    }
    await finishRun(run.id, "done");
    return { status: "done", processed };
  } catch (error) {
    const message = workflowErrorMessage(error);
    const checkpoint = run.context?.executionCheckpoint;
    const safe = checkpoint && typeof checkpoint === "object" && !Array.isArray(checkpoint) && checkpoint.phase === "preparing";
    if (safe && error instanceof DormantContextRevoked) {
      await logRun(run.id, currentStep ?? null, { action: "cancelled", reason: message });
      await finishRun(run.id, "cancelled");
      return { status: "cancelled", processed };
    }
    if (safe && error instanceof FlowReplyNotNeeded) {
      await logRun(run.id, currentStep ?? null, { action: "email_skipped", reason: message });
      await finishRun(run.id, "done");
      return { status: "done", processed };
    }
    const recovery = error instanceof FlowPreparationRetry ? error : safe ? flowPreparationError(error) : error;
    const step = currentStep;
    const previous = run.context?.preparationRetry;
    const retry = previous && typeof previous === "object" && !Array.isArray(previous) && previous.stepId === step?.id ? Number(previous.attempt || 0) : 0;
    if (recovery instanceof FlowPreparationRetry) {
      const attempt = retry + 1;
      const delay = recovery.category === "daily_limit" || recovery.category === "monthly_limit" ? recovery.delayMs : Math.min(recovery.delayMs * 2 ** Math.min(retry, 16), 6 * 3_600_000);
      const nextRunAt = new Date(Date.now() + delay).toISOString();
      const blocked = recovery.category === "configuration" || recovery.category === "data" || attempt > 5;
      run.context = { ...run.context, executionState: blocked ? "blocked" : "retrying", preparationRetry: { stepId: step?.id ?? null, attempt, reason: message, category: recovery.category, nextRunAt } };
      await admin.from("flow_runs").update({ current_step: index, status: "active", next_run_at: nextRunAt, locked_at: null, context: run.context }).eq("id", run.id).throwOnError();
      await logRun(run.id, step ?? null, { action: blocked ? "action_blocked" : "retry_scheduled", attempt, reason: message, nextRunAt, category: recovery.category });
      return { status: "retrying", processed, error: message, nextRunAt };
    }
    await finishRun(run.id, "failed", message);
    return { status: "failed", processed, error: message };
  }
}

export async function enrollMatchingFlows(event: TriggerEvent, options: { deferExecution?: boolean } = {}) {
  if (!await workspaceAllowsFlowRuntime()) return [];
  return enrollAllowedFlows(event, options);
}

async function enrollAllowedFlows(event: TriggerEvent, options: { deferExecution?: boolean; dormantWorkspaceOwner?: string | null } = {}) {
  const admin = createSupabaseAdmin();
  let flowQuery = admin.from("flows").select("id,user_id,trigger_type,trigger_config,status").eq("status", "live").eq("trigger_type", event.type);
  if (event.type === "new_lead" || event.type === "lead_added_to_list") {
    if (!event.contactId) throw new Error("New-lead enrollment requires a CRM contact.");
    const { data: contact } = await admin.from("contacts").select("id,company_id,created_at,consent_source").eq("id", event.contactId).maybeSingle().throwOnError();
    if (!contact) throw new Error("New-lead contact was not found.");
    // Direct intake and the recovery scanner must share the same activation
    // boundary and event key, including when an existing contact submits again.
    flowQuery = flowQuery.lte("lead_enrollment_started_at", contact.created_at);
    const listId = event.type === "lead_added_to_list" ? flowLeadListForSource(contact.consent_source) : null;
    if (event.type === "lead_added_to_list" && (!listId || event.listId !== listId)) return [];
    event = { ...event, companyId: contact.company_id, conversationId: `company:${contact.company_id}:lead:${contact.id}`,
      occurredAt: contact.created_at, eventKey: listId ? `list:${listId}:${contact.id}` : `new_lead:${contact.id}` };
  }
  if (event.flowId) flowQuery = flowQuery.eq("id", event.flowId);
  if (event.type === "email_received") {
    if (!event.occurredAt) throw new Error("Email enrollment requires the message receipt time.");
    flowQuery = flowQuery.lte("email_enrollment_started_at", event.occurredAt);
  }
  const { data: flowRows, error } = await flowQuery;
  if (error) throw new Error(`Unable to load matching workflows: ${error.message}`);
  const companyId = await resolveCompanyId(event.contactId, event.companyId);
  event = { ...event, companyId };
  const eventKey = event.eventKey || `${event.type}:${event.conversationId}:${randomUUID()}`;
  const results: Array<{ flowId: string; runId?: string; enrolled: boolean; reason?: string; failed?: boolean }> = [];
  for (const row of (flowRows ?? []) as FlowRow[]) {
    try {
    if (event.type === "dormant_customer" && (row.trigger_config.dormantAudience === "workspace") !== (options.dormantWorkspaceOwner !== undefined)) continue;
    let contactId = event.contactId;
    // Company changes are emitted with a representative contact. An email-only
    // flow must instead enroll its own saved contact at that same company.
    if (["company_segment_changed", "pipeline_stage_changed"].includes(event.type) && row.trigger_config?.flowScope === "email" && row.trigger_config.scopeCompanyId === companyId) {
      const contact = await getContact(String(row.trigger_config.scopeContactId || ""));
      contactId = contact && contact.company_id === companyId ? contact.id : null;
    }
    const scopedEvent = { ...event, contactId };
    const facts = await loadFlowFacts({ userId: row.user_id, contactId, companyId, messageKey: event.messageKey, savedSegmentId: typeof row.trigger_config.savedSegmentId === "string" ? row.trigger_config.savedSegmentId : undefined });
    if (!triggerMatches(row.trigger_type, row.trigger_config ?? {}, scopedEvent, facts)) { results.push({ flowId: row.id, enrolled: false, reason: "Trigger filters did not match" }); continue; }
    const reentryMode = String(row.trigger_config?.reentryMode || "every_event");
    if (reentryMode !== "every_event") {
      let previousQuery = admin.from("flow_runs").select("id").eq("flow_id", row.id);
      if ((row.trigger_config.savedSegmentId || row.trigger_config.segmentAudience) && event.type === "company_segment_changed" && companyId) previousQuery = previousQuery.eq("company_id", companyId);
      else if (contactId) previousQuery = previousQuery.eq("contact_id", contactId);
      else if (companyId) previousQuery = previousQuery.eq("company_id", companyId);
      else previousQuery = previousQuery.eq("conversation_id", event.conversationId);
      if (reentryMode === "after_period") {
        const amount = Number(row.trigger_config?.reentryAfterAmount || 1);
        const milliseconds = amount * (row.trigger_config?.reentryAfterUnit === "hours" ? 3_600_000 : 86_400_000);
        previousQuery = previousQuery.gt("started_at", new Date(Date.now() - milliseconds).toISOString());
      }
      const { data: previous } = await previousQuery.limit(1).maybeSingle().throwOnError();
      if (previous) { results.push({ flowId: row.id, enrolled: false, reason: reentryMode === "no_reentry" ? "Customer already entered this workflow" : "Customer is still in the re-entry waiting period" }); continue; }
    }
    const { data: definition } = await admin.from("flow_steps").select("id,position,type,config").eq("flow_id", row.id).order("position").throwOnError();
    flowInputSchema.parse({ name: "Enrollment validation", triggerType: row.trigger_type, triggerConfig: row.trigger_config, status: "live", steps: definition });
    const enrollmentEventKey = event.type !== "company_segment_changed" ? eventKey
      : row.trigger_config.savedSegmentId ? `saved-segment:${row.trigger_config.savedSegmentId}:${companyId}`
      : row.trigger_config.segmentAudience ? `segment-audience:${row.trigger_config.segment}:${companyId}` : eventKey;
    const dormantContext = event.type === "dormant_customer" ? {
      automationKind: "dormant_customer", dormantBaseline: event.inactivitySince || event.occurredAt || "",
      ...(options.dormantWorkspaceOwner !== undefined ? { dormantOwnerId: options.dormantWorkspaceOwner } : {}),
    } : {};
    const { data: run, error: insertError } = await admin.from("flow_runs").insert({ flow_id: row.id, conversation_id: event.conversationId, event_key: enrollmentEventKey, contact_id: contactId ?? null, company_id: companyId, current_step: 0, status: "active", next_run_at: new Date().toISOString(), context: { triggerAt: event.occurredAt ?? new Date().toISOString(), messageKey: event.messageKey ?? null, category: event.category ?? null, listId: event.listId ?? null, segment: event.segment ?? null, stage: event.stage ?? null, replySince: event.occurredAt ?? new Date().toISOString(), definition: JSON.stringify(definition), ...dormantContext, ...(event.inquiryId && event.inquirySource ? { inquiryOrigin: { source: event.inquirySource, id: event.inquiryId } } : {}), ...(event.mailboxId ? { receivingMailboxId: event.mailboxId } : {}) } }).select("id").single();
    if (insertError) {
      if (insertError.code === "23505") results.push({ flowId: row.id, enrolled: false, reason: "Conversation already has an active run" });
      else results.push({ flowId: row.id, enrolled: false, reason: insertError.message, failed: true });
      continue;
    }
    await logRun(run.id, null, { action: "enrolled", trigger: event.type });
    const execution = options.deferExecution ? { status: "queued" } : await processAllowedFlowRun(run.id);
    results.push({ flowId: row.id, runId: run.id, enrolled: true, reason: execution.status });
    } catch (error) {
      results.push({ flowId: row.id, enrolled: false, reason: workflowErrorMessage(error), failed: true });
    }
  }
  return results;
}

// Intake succeeds even if automation fails; the scanner can recover missed
// enrollment using the same durable contact ID without duplicate deliveries.
export async function enrollNewLeadFlows(contactId: string, origin?: { source: "shopify" | "meta"; id: string }, options: { deferExecution?: boolean } = {}) {
  try {
    if (!await workspaceAllowsFlowRuntime()) return [];
    const results = await enrollAllowedFlows({ type: "new_lead", contactId, conversationId: "", inquirySource: origin?.source, inquiryId: origin?.id }, options);
    const { data: contact } = await createSupabaseAdmin().from("contacts").select("consent_source").eq("id", contactId).maybeSingle().throwOnError();
    const listId = flowLeadListForSource(contact?.consent_source);
    if (listId) results.push(...await enrollAllowedFlows({ type: "lead_added_to_list", contactId, listId, conversationId: "", inquirySource: origin?.source, inquiryId: origin?.id }, options));
    return results;
  } catch (error) {
    console.error("Lead saved, but new-lead flow enrollment failed:", error);
    return [];
  }
}

export async function scanTimeBasedFlowTriggers(flowId?: string, onError?: (failure: { flowId: string; error: string }) => void, options: { deadline?: number; deferExecution?: boolean } = {}) {
  if (!await workspaceAllowsFlowRuntime()) return 0;
  return scanAllowedFlowTriggers(flowId, onError, options);
}

async function scanAllowedFlowTriggers(flowId?: string, onError?: (failure: { flowId: string; error: string }) => void, options: { deadline?: number; deferExecution?: boolean; skipDormant?: boolean; skipWorkspaceDormant?: boolean } = {}) {
  const admin = createSupabaseAdmin();
  let query = admin.from("flows").select("id,user_id,trigger_type,trigger_config,status,lead_enrollment_started_at,email_enrollment_started_at").eq("status", "live").in("trigger_type", ["new_lead", "lead_added_to_list", "email_received", "no_reply", "company_segment_changed", "dormant_customer"]);
  if (flowId) query = query.eq("id", flowId);
  const { data: flows, error } = await query;
  if (error) throw new Error(`Unable to scan workflow triggers: ${error.message}`);
  // A large segment/history scan can consume a whole scheduler slice. Rotate
  // a stable ordering so a later workflow gets the first slot on another tick.
  const scheduled = [...(flows ?? [])];
  if (!flowId && options.deadline && scheduled.length > 1) {
    scheduled.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const offset = Math.floor(Date.now() / 60_000) % scheduled.length;
    scheduled.push(...scheduled.splice(0, offset));
    // New receipts are latency-sensitive; inspect them before historical
    // segment/no-reply backfills. Stable sort preserves rotation in each group.
    scheduled.sort((a, b) => Number(b.trigger_type === "email_received") - Number(a.trigger_type === "email_received"));
  }
  let enrolled = 0;
  const expired = () => Boolean(options.deadline && Date.now() >= options.deadline);
  const enroll = (event: TriggerEvent) => enrollAllowedFlows(event, options);
  for (const flow of scheduled as (FlowRow & { lead_enrollment_started_at: string | null; email_enrollment_started_at: string | null })[]) {
    if (expired()) break;
    try {
    if (flow.trigger_type === "dormant_customer") {
      if (options.skipDormant) continue;
      const { dormantCustomers } = await import("./dormant-customers.ts");
      const workspaceWide = flow.trigger_config.dormantAudience === "workspace";
      if (workspaceWide && options.skipWorkspaceDormant) continue;
      const activeAdmin = !workspaceWide || await isActiveDormantAudienceAdmin(flow.user_id);
      if (activeAdmin) {
        let after: string | undefined;
        for (;;) {
          if (expired()) return enrolled;
          const customers = await dormantCustomers(flow.user_id, Number(flow.trigger_config.inactivityMonths || 1), { after, workspaceWide });
          const candidates = customers.filter(customer => customer.eligible && (!workspaceWide || customer.owner_id !== undefined))
            .map(customer => ({ customer, eventKey: `dormant:${customer.company_id}:${customer.last_activity_at}` }));
          for (let offset = 0; offset < candidates.length; offset += 25) {
            if (expired()) return enrolled;
            const batch = candidates.slice(offset, offset + 25);
            const { data: existing } = await admin.from("flow_runs").select("event_key").eq("flow_id", flow.id)
              .in("event_key", batch.map(candidate => candidate.eventKey)).throwOnError();
            const existingKeys = new Set((existing ?? []).map(run => run.event_key));
            const pending = batch.filter(candidate => !existingKeys.has(candidate.eventKey));
            for (let index = 0; index < pending.length; index += 4) {
              if (expired()) return enrolled;
              const results = await Promise.all(pending.slice(index, index + 4).map(({ customer, eventKey }) => enrollAllowedFlows({
                type: "dormant_customer", flowId: flow.id, contactId: customer.contact_id, companyId: customer.company_id,
                conversationId: `company:${customer.company_id}`, occurredAt: new Date().toISOString(), inactivitySince: customer.last_activity_at, eventKey,
              }, { deferExecution: options.deferExecution, dormantWorkspaceOwner: workspaceWide ? customer.owner_id : undefined })));
              for (const result of results.flat()) {
                if (result.enrolled) enrolled++;
                if (result.failed) {
                  const diagnostic = { flowId: flow.id, error: result.reason || "Inactive customer enrollment failed." };
                  console.error("Workflow enrollment failed:", diagnostic);
                  onError?.(diagnostic);
                }
              }
            }
          }
          if (customers.length < 100) break;
          after = customers.at(-1)!.company_id;
        }
      }
      // Replies and manual takeovers end a cycle even during a months-long wait.
      let waitingAfter: string | undefined;
      for (;;) {
        let waitingQuery = admin.from("flow_runs").select("id,company_id,context").eq("flow_id", flow.id).eq("status", "active").order("id").limit(100);
        if (waitingAfter) waitingQuery = waitingQuery.gt("id", waitingAfter);
        const { data: waiting } = await waitingQuery.throwOnError();
        for (const run of waiting || []) {
          if (expired()) return enrolled;
          const pinnedWorkspace = Object.hasOwn(run.context ?? {}, "dormantOwnerId");
          if (pinnedWorkspace && !activeAdmin || !await dormantFlowRunEligible(flow, run)) {
            await logRun(run.id, null, { action: "cancelled", reason: "New activity or manual takeover ended inactive follow-up." });
            await finishRun(run.id, "cancelled");
          }
        }
        if (!waiting || waiting.length < 100) break;
        waitingAfter = waiting.at(-1)!.id;
      }
    } else if (flow.trigger_type === "company_segment_changed") {
      if (typeof flow.trigger_config.savedSegmentId !== "string" && flow.trigger_config.segmentAudience !== true) continue;
      const enteredCompanies = new Set<string>();
      for (let offset = 0; ; offset += 1000) {
        if (expired()) return enrolled;
        const { data: runs } = await admin.from("flow_runs").select("company_id").eq("flow_id", flow.id).order("id").range(offset, offset + 999).throwOnError();
        for (const run of runs ?? []) if (run.company_id) enteredCompanies.add(run.company_id);
        if (!runs || runs.length < 1000) break;
      }
      for await (const member of flowSegmentMembers(flow.trigger_config)) {
        if (expired()) return enrolled;
        if (enteredCompanies.has(member.companyId)) continue;
        const result = await enroll({ type: "company_segment_changed", flowId: flow.id, ...member,
          conversationId: `company:${member.companyId}` });
        enrolled += result.filter((item) => item.enrolled).length;
      }
    } else if (flow.trigger_type === "new_lead" || flow.trigger_type === "lead_added_to_list") {
      // The activation timestamp excludes existing leads and leads added while paused.
      if (!flow.lead_enrollment_started_at) continue;
      for (let offset = 0; ; offset += 500) {
        if (expired()) return enrolled;
        const { data: contacts } = await admin.from("contacts").select("id,company_id,created_at,consent_source")
          .gte("created_at", flow.lead_enrollment_started_at).order("created_at").order("id").range(offset, offset + 499).throwOnError();
        const eventKey = (id: string) => flow.trigger_type === "new_lead" ? `new_lead:${id}` : `list:${flow.trigger_config.listId}:${id}`;
        const eventKeys = (contacts ?? []).map((contact) => eventKey(contact.id));
        const { data: existingRuns } = eventKeys.length ? await admin.from("flow_runs").select("event_key")
          .eq("flow_id", flow.id).in("event_key", eventKeys).throwOnError() : { data: [] };
        const enrolledKeys = new Set((existingRuns ?? []).map((run) => run.event_key));
        for (const contact of contacts ?? []) {
          if (expired()) return enrolled;
          if (enrolledKeys.has(eventKey(contact.id))) continue;
          if (flow.trigger_type === "lead_added_to_list" && flowLeadListForSource(contact.consent_source) !== flow.trigger_config.listId) continue;
          const result = await enroll({ type: flow.trigger_type, listId: flow.trigger_type === "lead_added_to_list" ? String(flow.trigger_config.listId) : undefined, flowId: flow.id, contactId: contact.id, companyId: contact.company_id,
            conversationId: `company:${contact.company_id}:lead:${contact.id}`, occurredAt: contact.created_at, eventKey: `new_lead:${contact.id}` });
          enrolled += result.filter((item) => item.enrolled).length;
        }
        if (!contacts || contacts.length < 500) break;
      }
    } else if (flow.trigger_type === "email_received") {
      if (!flow.email_enrollment_started_at) continue;
      for (let offset = 0; ; offset += 500) {
        if (expired()) return enrolled;
        let inboundQuery = admin.from("emails").select("id,contact_id,thread_id,message_id,created_at,mailbox_id,contacts(company_id)").eq("direction", "received").neq("automatic_response", true).or(`owner_id.is.null,owner_id.eq.${flow.user_id}`).gte("created_at", flow.email_enrollment_started_at);
        if (flow.trigger_config.receivingMailboxId) inboundQuery = inboundQuery.eq("mailbox_id", flow.trigger_config.receivingMailboxId);
        const { data: inbound } = await inboundQuery.order("created_at").order("id").range(offset, offset + 499).throwOnError();
        const eventKeys = (inbound ?? []).map((email) => `email_received:${email.id}`);
        const { data: existingRuns } = eventKeys.length ? await admin.from("flow_runs").select("event_key").eq("flow_id", flow.id).in("event_key", eventKeys).throwOnError() : { data: [] };
        const enrolledKeys = new Set((existingRuns ?? []).map((run) => run.event_key));
        for (const email of inbound ?? []) {
          if (expired()) return enrolled;
          if (enrolledKeys.has(`email_received:${email.id}`)) continue;
          const relation = email.contacts as unknown as { company_id?: string } | Array<{ company_id?: string }> | null;
          const contactCompanyId = Array.isArray(relation) ? relation[0]?.company_id : relation?.company_id;
          const result = await enroll({ type: "email_received", flowId: flow.id, conversationId: email.thread_id || email.message_id || `email:${email.id}`, messageKey: email.message_id ? `imap-${email.message_id}` : undefined, occurredAt: email.created_at, eventKey: `email_received:${email.id}`, contactId: email.contact_id, companyId: contactCompanyId ?? null, mailboxId: email.mailbox_id ?? undefined });
          enrolled += result.filter((item) => item.enrolled).length;
        }
        if (!inbound || inbound.length < 500) break;
      }
    } else {
      const ownRunIds: string[] = [];
      for (let offset = 0; ; offset += 500) {
        if (expired()) return enrolled;
        const { data: runs } = await admin.from("flow_runs").select("id").eq("flow_id", flow.id).order("id").range(offset, offset + 499).throwOnError();
        ownRunIds.push(...(runs ?? []).map(run => run.id));
        if (!runs || runs.length < 500) break;
      }
      const seen = new Set<string>();
      for (let offset = 0; ; offset += 500) {
        if (expired()) return enrolled;
        const { data: outbound } = await admin.from("emails").select("id,contact_id,thread_id,message_id,sent_at,created_at,contacts(company_id)").eq("direction", "sent").eq("status", "sent").or(`owner_id.is.null,owner_id.eq.${flow.user_id}`).order("sent_at", { ascending: false }).order("id").range(offset, offset + 499).throwOnError();
        const automatedIds = new Set<string>();
        const messageIds = (outbound ?? []).flatMap(email => email.message_id ? [email.message_id] : []);
        for (let index = 0; messageIds.length && index < ownRunIds.length; index += 500) {
          const { data: logs } = await admin.from("flow_run_logs").select("result").in("run_id", ownRunIds.slice(index, index + 500)).eq("result->>action", "email_sent").in("result->>messageId", messageIds).throwOnError();
          for (const log of logs ?? []) if (typeof log.result?.messageId === "string") automatedIds.add(log.result.messageId);
        }
        for (const email of outbound ?? []) {
          if (expired()) return enrolled;
          const conversationId = email.thread_id || email.message_id || `email:${email.id}`;
          const key = `${email.contact_id}:${conversationId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const sentAt = email.sent_at || email.created_at;
          if (calculateWaitUntil(flow.trigger_config, new Date(sentAt)).getTime() > Date.now()) continue;
          if (email.message_id && automatedIds.has(email.message_id)) continue;
          let repliesQuery = admin.from("emails").select("id", { count: "exact", head: true }).eq("contact_id", email.contact_id).eq("direction", "received").or(`owner_id.is.null,owner_id.eq.${flow.user_id}`).gt("created_at", sentAt);
          if (email.thread_id) repliesQuery = repliesQuery.eq("thread_id", email.thread_id);
          const { count: replies } = await repliesQuery.throwOnError();
          if (replies) continue;
          const relation = email.contacts as unknown as { company_id?: string } | Array<{ company_id?: string }> | null;
          const contactCompanyId = Array.isArray(relation) ? relation[0]?.company_id : relation?.company_id;
          const result = await enroll({ type: "no_reply", flowId: flow.id, conversationId, occurredAt: sentAt, eventKey: `no_reply:${email.id}`, contactId: email.contact_id, companyId: contactCompanyId ?? null });
          enrolled += result.filter((item) => item.enrolled).length;
        }
        if (!outbound || outbound.length < 500) break;
      }
    }
    } catch (error) {
      const failure = { flowId: flow.id, error: error instanceof Error ? error.message : "Unable to scan workflow triggers." };
      console.error("Workflow trigger scan failed:", failure);
      onError?.(failure);
    }
  }
  return enrolled;
}

export async function processDueFlowRuns(limit = 50, options: { syncMailbox?: boolean; budgetMs?: number; actionDeadline?: number; scanTriggers?: boolean } = {}) {
  const deadline = options.budgetMs === undefined ? undefined : Date.now() + options.budgetMs;
  // A fair per-workspace slice may be shorter than one email action. Reserve
  // provider time against the invocation deadline, not that scheduling slice.
  const actionDeadline = options.actionDeadline ?? (deadline ? Date.now() + 240_000 : undefined);
  const admin = createSupabaseAdmin();
  const results: Array<Record<string, unknown>> = [];
  let projectionIncomplete = false;
  let staleReceiving = false;
  const scanTriggers = async () => {
    if (options.scanTriggers === false) return;
    try { await scanAllowedFlowTriggers(undefined, failure => results.push({ ...failure, phase: "trigger_scan", status: "error" }), { deadline,
      deferExecution: deadline !== undefined || projectionIncomplete, skipDormant: projectionIncomplete, skipWorkspaceDormant: staleReceiving }); }
    catch (error) { results.push({ phase: "trigger_scan", status: "error", error: error instanceof Error ? error.message : "Unable to scan workflow triggers." }); }
  };
  // Receipts must be visible before a waiting action checks whether somebody replied.
  if (options.syncMailbox !== false) {
    try {
      const projection = await syncFlowMailboxMessages({ deadline: Math.min(deadline ?? Infinity, Date.now() + 20_000) });
      staleReceiving = projection?.fresh === false;
      if (projection && !projection.complete) {
        projectionIncomplete = true;
        // Intake only creates deferred runs from receipts already persisted.
        // A large import must not prevent those receipts from ever enrolling.
        // Resume/action workers still require complete, fresh facts to send.
        results.push(projection.mailboxError ? { phase: "mailbox_sync", status: "error", error: projection.mailboxError }
          : { phase: "mailbox_sync", status: "deferred", reason: "Receipt projection has more work; sending waits for fresh facts." });
      }
    } catch (error) {
      projectionIncomplete = true;
      results.push({ phase: "mailbox_sync", status: "error", error: workflowErrorMessage(error) });
    }
  }
  // The intake projection also feeds customer email history in the CRM.
  if (!await workspaceAllowsFlowRuntime()) return results;
  // Intake never executes actions. Leave interrupted/due-run reads to resume
  // so they cannot consume the short slice reserved for receipt enrollment.
  if (limit === 0) { await scanTriggers(); return results; }
  const { data: interrupted } = await admin.from("flow_runs").select("id,context").eq("status", "active").lt("locked_at", new Date(Date.now() - 15 * 60000).toISOString()).throwOnError();
  for (const run of interrupted ?? []) {
    const checkpoint = run.context?.executionCheckpoint;
    if (checkpoint?.phase === "preparing") {
      await admin.from("flow_runs").update({ locked_at: null, next_run_at: new Date().toISOString() }).eq("id", run.id).eq("status", "active").throwOnError();
      await logRun(run.id, checkpoint.stepId || null, { action: "interrupted_preparation_recovered", reason: "The worker stopped before email submission. Saved work is queued again." });
    } else await finishRun(run.id, "failed", "Execution was interrupted. Delivery may have started. Review Sent and the last action before restarting to avoid duplicates.");
  }
  // Paused journeys cannot occupy the whole due-run batch and starve live work.
  const { data, error } = await admin.from("flow_runs").select("id,context,contact_id,flows!inner(status,user_id)").eq("flows.status", "live").eq("status", "active").is("locked_at", null).or(`next_run_at.is.null,next_run_at.lte.${new Date().toISOString()}`).order("next_run_at").limit(limit);
  if (error) throw new Error(`Unable to load due workflow runs: ${error.message}`);
  for (const run of data ?? []) {
    if ((deadline && Date.now() >= deadline) || (actionDeadline && Date.now() > actionDeadline - 210_000)) break;
    if (projectionIncomplete) {
      const mailboxId = run.context?.receivingMailboxId;
      const relation = run.flows as unknown as { user_id: string } | Array<{ user_id: string }> | null;
      const owner = typeof run.context?.lastSenderUserId === "string" ? run.context.lastSenderUserId : Array.isArray(relation) ? relation[0]?.user_id : relation?.user_id;
      // Unbound journeys still wait for the complete workspace scan. A bound
      // receipt can advance only after its own full contact projection AND a
      // fresh authorized receiving snapshot; unrelated imports cannot starve it.
      if (typeof mailboxId !== "string" || !run.contact_id || !owner) continue;
      try {
        const targeted = await syncFlowMailboxMessages({ mailboxId, contactId: run.contact_id, deadline: Date.now() + 15_000 });
        if (!targeted.complete) continue;
        await requireFreshFlowMailbox(mailboxId, owner);
      } catch (cause) {
        results.push({ runId: run.id, status: "deferred", error: workflowErrorMessage(cause) });
        continue;
      }
    }
    try { results.push({ runId: run.id, ...(await processAllowedFlowRun(run.id, { deadline: actionDeadline })) }); }
    catch (error) { results.push({ runId: run.id, status: "error", error: error instanceof Error ? error.message : "Unable to process this run." }); }
  }
  await scanTriggers();
  return results;
}

export async function listFlowRunInsights(flowId: string, options: { status?: "active" | "done" | "cancelled" | "failed"; page?: number } = {}) {
  const viewer = await requireWorkspaceMember();
  const admin = createSupabaseAdmin();
  const { data: flow, error: flowError } = await admin.from("flows").select("id,user_id,trigger_config").eq("id", flowId).maybeSingle();
  if (flowError) throw new Error(`Unable to load workflow: ${flowError.message}`);
  if (!flow) throw new Error("Workflow not found.");
  const page = options.page ?? 0;
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000) throw new Error("Invalid run history page.");
  let query = admin.from("flow_runs").select("id,status,current_step,started_at,finished_at,next_run_at,conversation_id,context,locked_at,flow_run_logs(id,step_id,result,error,created_at)").eq("flow_id", flowId);
  if (options.status) query = query.eq("status", options.status);
  // One extra row tells the client whether another page exists.
  const { data, error } = await query.order("started_at", { ascending: false }).order("id").range(page * 25, page * 25 + 25);
  if (error) throw new Error(`Unable to load workflow insights: ${error.message}`);
  return (data ?? []).map(run => {
    const { context, locked_at, ...visible } = run;
    const recovery = flowRecoveryState(run);
    const canManage = viewer.role === "admin" || viewer.id === flow.user_id;
    return { ...visible, currentActionId: flowRunActionId(run), retry: context?.preparationRetry ?? null,
      retryable: canManage && !locked_at && recovery.retryable, uncertain: recovery.uncertain,
      canCancel: canManage && !locked_at && ["active", "failed"].includes(run.status),
      sentCount: (run.flow_run_logs ?? []).filter(log => log.result?.action === "email_sent").length,
      skippedCount: (run.flow_run_logs ?? []).filter(log => log.result?.action === "email_skipped").length };
  });
}
