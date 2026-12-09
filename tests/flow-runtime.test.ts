import { policyTestDependency } from "./helpers/ai-policy.ts";
import { defaultWorkspaceSettings } from "../lib/workspace-settings.ts";
import assert from "node:assert/strict";
import * as customerTags from "../lib/customer-tags.ts";
import { customerTagDataFixture } from "./helpers/customer-tags.ts";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as engine from "../lib/flow-engine.ts";
import * as flows from "../lib/flows.ts";
import * as segments from "../lib/segments.ts";
import * as policy from "../lib/outreach-policy.ts";
import * as templates from "../lib/flow-templates.ts";
import * as tracking from "../lib/flow-tracking.ts";
import * as autoReply from "../lib/email-auto-reply.ts";
import * as attachmentUpload from "../lib/attachment-upload.ts";
import * as flowSmtp from "../lib/flow-smtp.ts";
import * as executionErrors from "../lib/flow-execution-errors.ts";
import * as mailboxUtils from "../lib/mailbox-utils.ts";
import * as flowMailboxes from "../lib/flow-mailboxes.ts";
import * as recovery from "../lib/flow-recovery.ts";
import * as threading from "../lib/email-threading.ts";
import { createFlowRecipe } from "../lib/flow-recipes.ts";
import { newEmailDesign } from "../lib/email-design.ts";
import { applyFlowEmailTemplate } from "../lib/flow-email-editor.ts";
import { FlowReplyNotNeeded, flowCatalogAttached } from "../lib/ai/flow-reply.ts";

type Row = Record<string, unknown>;
const require = createRequire(import.meta.url);
const code = ts.transpileModule(readFileSync(new URL("../lib/data/flow-runtime.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

// Execute the real enrollment and email runtime against an in-memory database.
// SMTP is intercepted even when testing live-send mode.
function runtime(options: { starter?: boolean; quotaError?: unknown; dormantState?: { eligible: boolean; baseline: string }; footerImages?: boolean; businessWindow?: Date | null; beforeQuery?: (table: string, operation: string) => Promise<void>; aiReplyError?: unknown; smtpError?: unknown; onAiPrepare?: () => Promise<void>; onAiContextRead?: () => void; projectionError?: Error; projectionComplete?: boolean; projectionFresh?: boolean; targetedProjectionComplete?: boolean; targetedProjectionError?: Error; freshnessError?: Error } = {}) {
  const contactId = randomUUID(), companyId = randomUUID(), flowId = randomUUID();
  const createdAt = new Date().toISOString();
  const quotaEvents: string[] = [];
  const db: Record<string, Row[]> = {
    contacts: [{ id: contactId, company_id: companyId, created_at: createdAt, name: "Test", email: "lead@example.com", verification_status: "valid", unsubscribed: false }],
    companies: [{ id: companyId, segment: "Shopify B2B lead", country: "US", status: "new" }],
    pipeline: [{ company_id: companyId, stage: "new", owner_id: "sales-owner" }],
    workspace_members: [{ user_id: "owner", role: "admin", activated_at: createdAt }, { user_id: "sales-owner", role: "bd_manager", activated_at: createdAt }, { user_id: "specific-user", role: "bd_manager", activated_at: createdAt }],
    flows: [{ id: flowId, user_id: "owner", status: "live", trigger_type: "new_lead", trigger_config: {}, lead_enrollment_started_at: new Date(Date.now() - 60_000).toISOString() }],
    flow_steps: [{ ...flows.blankStep("send_email"), id: randomUUID(), flow_id: flowId, position: 0, config: { ...flows.blankStep("send_email").config, templateId: "welcome_intro", sendWindow: "anytime" } }],
    workspace_mailboxes: [{ id: "sender", type: "workspace", is_default: true, is_active: true, email: "sales@example.com", smtpHost: "smtp.example.com", smtpPort: 465, smtpUsername: "sales", smtpPassword: "test" }],
  };
  let delivered = 0;
  const deliveries: Array<{ mailbox: Row; mail: Row }> = [];
  const aiCalls: Row[] = [];
  const failures = { ai: options.aiReplyError, smtp: options.smtpError };
  const valueAt = (row: Row, key: string) => key === "flows.status" ? db.flows.find(flow => flow.id === row.flow_id)?.status : key.includes("->>") ? (row[key.split("->>")[0]] as Row)?.[key.split("->>")[1]] : row[key];
  const env = { DAILY_SEND_LIMIT: 20, BOUNCE_PAUSE_PERCENT: 3, dryRun: false, NEXT_PUBLIC_APP_URL: "https://crm.example.com", supabaseSecretKey: "test" };
  function from(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let operation = "select", payload: Row | Row[] = {}, single = false, head = false;
    let conflict = "id", maximum = Infinity;
    const order: Array<{ key: string; ascending: boolean }> = [];
    let range: [number, number] | null = null;
    const query = {
      select(_columns?: string, options?: { head?: boolean }) { head = options?.head ?? false; return query; },
      eq(key: string, value: unknown) { filters.push((row) => valueAt(row, key) === value); return query; },
      neq(key: string, value: unknown) { filters.push((row) => valueAt(row, key) !== value); return query; },
      is(key: string, value: unknown) { filters.push((row) => (row[key] ?? null) === value); return query; },
      lte(key: string, value: string) { filters.push((row) => row[key] != null && String(row[key]) <= value); return query; },
      lt(key: string, value: string) { filters.push((row) => row[key] != null && String(row[key]) < value); return query; },
      gt(key: string, value: string) { filters.push((row) => String(row[key]) > value); return query; },
      gte(key: string, value: string) { filters.push((row) => String(row[key]) >= value); return query; },
      in(key: string, values: unknown[]) { filters.push((row) => values.includes(valueAt(row, key))); return query; },
      not(key: string, _operator: string, value: unknown) { filters.push((row) => (row[key] ?? null) !== value); return query; },
      or(expression: string) { filters.push(row => expression.split(",").some(part => {
        const [, key, op, value] = /^([^.]+)\.(is|eq|lte|lt)\.(.*)$/.exec(part) ?? [];
        if (op === "is") return (row[key] ?? null) === (value === "null" ? null : value);
        if (op === "eq") return row[key] === value;
        return row[key] != null && (op === "lt" ? String(row[key]) < value : String(row[key]) <= value);
      })); return query; },
      order(key: string, options?: { ascending?: boolean }) { order.push({ key, ascending: options?.ascending !== false }); return query; },
      limit(value: number) { maximum = value; return query; },
      range(from: number, to: number) { range = [from, to]; return query; },
      insert(value: Row | Row[]) { operation = "insert"; payload = value; return query; },
      upsert(value: Row, options: { onConflict: string }) { operation = "upsert"; payload = value; conflict = options.onConflict; return query; },
      update(value: Row) { operation = "update"; payload = value; return query; },
      delete() { operation = "delete"; return query; },
      single() { single = true; return query; }, maybeSingle() { single = true; return query; }, throwOnError() { return query; },
      async then(resolve: (result: unknown) => unknown) {
        await options.beforeQuery?.(table, operation);
        const rows = db[table] ??= [];
        let selected = rows.filter((row) => filters.every((filter) => filter(row)));
        selected.sort((a, b) => { for (const { key, ascending } of order) { const result = String(a[key] ?? "").localeCompare(String(b[key] ?? "")); if (result) return ascending ? result : -result; } return 0; });
        if (range) selected = selected.slice(range[0], range[1] + 1);
        selected = selected.slice(0, maximum);
        if (operation === "insert") {
          const inputs = Array.isArray(payload) ? payload : [payload];
          if (inputs.some(input => input.id && rows.some(row => row.id === input.id))) return Promise.resolve({ data: null, error: { code: "23505" } }).then(resolve);
          if (table === "flow_runs" && inputs.some((input) => rows.some((row) => row.flow_id === input.flow_id && (row.event_key === input.event_key || (row.status === "active" && input.status === "active" && row.conversation_id === input.conversation_id))))) {
            return Promise.resolve({ data: null, error: { code: "23505" } }).then(resolve);
          }
          selected = inputs.map((input) => ({ id: randomUUID(), created_at: new Date().toISOString(), started_at: new Date().toISOString(), locked_at: null, ...input }));
          rows.push(...selected);
        } else if (operation === "delete") { db[table] = rows.filter(row => !selected.includes(row)); }
        else if (operation === "update") selected.forEach((row) => Object.assign(row, payload));
        else if (operation === "upsert") {
          for (const input of Array.isArray(payload) ? payload : [payload]) {
            const existing = rows.find(row => conflict.split(",").every(key => row[key] === input[key]));
            if (existing) Object.assign(existing, input);
            else rows.push({ id: randomUUID(), ...input });
          }
        }
        return Promise.resolve({ data: structuredClone(head ? null : single ? selected[0] ?? null : selected), count: selected.length, error: null }).then(resolve);
      },
    };
    return query;
  }
  const senderExports: Record<string, unknown> = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../lib/data/flow-sender.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports: senderExports, require: (name: string) => ({
      "server-only": {}, "../supabase/admin.ts": { createSupabaseAdmin: () => ({ from }) }, "../flow-execution-errors.ts": executionErrors,
      "../mailbox-utils.ts": { normalizeMailboxRows: (rows: Row[]) => mailboxUtils.normalizeMailboxRows(rows.map(row => ({ ...row, smtp_host: row.smtpHost ?? row.smtp_host, smtp_username: row.smtpUsername ?? row.smtp_username, smtp_password: row.smtpPassword ?? row.smtp_password }))) },
      "../flow-mailboxes.ts": flowMailboxes,
    })[name],
  });
  const dependencies: Record<string, unknown> = {
    "./workflow-access.ts": { workspaceAllowsFlowRuntime: async () => !options.starter },
    "./flow-audience.ts": { isActiveDormantAudienceAdmin: async (id: string) => db.workspace_members.some(member => member.user_id === id && member.role === "admin" && member.activated_at) },
    "../billing/workflow-email.ts": {
      reserveWorkflowEmail: async () => { quotaEvents.push("reserved"); if (options.quotaError) throw options.quotaError; return true; },
      finishWorkflowEmail: async (_run: string, _step: string, outcome: string) => { quotaEvents.push(outcome); },
      workflowEmailNotSubmitted: (error: unknown) => /^SMTP connection failed before submission:/.test(executionErrors.workflowErrorMessage(error)) || (error as { code?: string })?.code === "EAUTH",
    },
    "./workspace-settings.ts": { getWorkspaceSettings: async () => ({ ...defaultWorkspaceSettings, timezone: "UTC" }) },
    "../ai/flow-reply.ts": { FlowReplyNotNeeded, flowCatalogAttached },
    "./dormant-customers.ts": {
      dormantCustomers: async (_user: string, _months: number, input: { after?: string; workspaceWide?: boolean }) => input.after ? [] : [{ company_id: companyId, contact_id: contactId, last_activity_at: options.dormantState?.baseline, eligible: options.dormantState?.eligible,
        ...(input.workspaceWide ? { owner_id: db.pipeline.find(row => row.company_id === companyId)?.owner_id ?? null } : {}) }],
      dormantRunEligible: async (_user: string, _months: number, _company: string, baseline: string, input: { workspaceWide?: boolean; ownerId?: string | null }) => options.dormantState?.eligible && baseline === options.dormantState.baseline
        && (!input.workspaceWide || input.ownerId === (db.pipeline.find(row => row.company_id === companyId)?.owner_id ?? null)),
    },
    "../flow-recovery.ts": recovery,
    "../email-threading.ts": threading,
    "../segments.ts": segments,
    "../customer-tags.ts": customerTags,
    "./customer-tags.ts": customerTagDataFixture(() => ({ from })),
    "../attachment-upload.ts": attachmentUpload,
    "../flow-smtp.ts": flowSmtp,
    "../flow-execution-errors.ts": executionErrors,
    "../ai/gateway-health.ts": { verifyGatewayAccess: async () => { if (failures.ai) throw failures.ai; } },
    "./email-footers.ts": { getUserEmailFooter: async () => null, prepareUserEmail: async (_userId: string, input: unknown) => input },
    "../email-footer.ts": { removeStandardSignoff: (text: string) => text },
    "../email-auto-reply.ts": autoReply,
    "server-only": {}, "../auth.ts": { requireWorkspaceMember: async () => ({ id: "owner" }) },
    "../flow-engine.ts": { ...engine, ...(Object.hasOwn(options, "businessWindow") ? { nextBusinessWindow: () => options.businessWindow } : {}) }, "../flows.ts": flows, "../outreach-policy.ts": policy, "../flow-templates.ts": templates,
    "../env.ts": { env },
    "../supabase/admin.ts": { createSupabaseAdmin: () => ({
      from,
      auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } },
      storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
    }) },
    "../mailbox-utils.ts": { ...mailboxUtils, normalizeMailboxRows: (rows: Row[]) => mailboxUtils.normalizeMailboxRows(rows.map((row) => ({ ...row, smtp_host: row.smtpHost as string, smtp_port: row.smtpPort as number, smtp_username: row.smtpUsername as string, smtp_password: row.smtpPassword as string }))) },
    "../flow-mailboxes.ts": flowMailboxes,
    "../flow-tracking.ts": tracking,
    "./email-footers.ts": { getUserEmailFooter: async () => null, prepareUserEmail: async (_id: string, mail: Row) => options.footerImages ? { ...mail, attachments: [...((mail.attachments as Row[] | undefined) ?? []), { filename: "footer.png", contentType: "image/png", content: Buffer.from("image"), cid: "footer" }] } : mail },
    "../email-footer.ts": { removeStandardSignoff: (text: string) => text },
    "../mailer.ts": { verifyMailboxSmtp: async () => { if (failures.smtp) throw failures.smtp; }, sendMailboxEmail: async (mailbox: Row, mail: Row) => { if (failures.smtp) throw failures.smtp; delivered++; deliveries.push({ mailbox, mail }); return { messageId: `<test-${delivered}@example.com>` }; } },
    "./flow-mail-sync.ts": { syncFlowMailboxMessages: async (input?: { mailboxId?: string }) => {
      const error = input?.mailboxId ? options.targetedProjectionError : options.projectionError;
      if (error) throw error;
      const complete = input?.mailboxId ? (options.targetedProjectionComplete ?? options.projectionComplete) !== false : options.projectionComplete !== false;
      return { complete, fresh: complete && options.projectionFresh !== false, projected: 0 };
    } },
    "./flow-mail-context.ts": { requireFreshFlowMailbox: async () => { if (options.freshnessError) throw options.freshnessError; } },
    "./flow-sender.ts": { ...senderExports, assignedFlowActor: async (_author: string, company: string, pinned?: string) => {
      const owner = db.pipeline.find(row => row.company_id === company)?.owner_id;
      if (!owner || pinned && pinned !== owner) throw new executionErrors.FlowPreparationRetry("Assigned salesperson changed or missing", 60_000, "data");
      return owner;
    }, assignedFlowCandidates: async () => ["sales-owner"] },
    "./flow-ai-reply.ts": { hasFlowReplyProvider: () => true, prepareFlowAiReply: async (input: Row) => {
      const authorizeContext = input.authorizeContext as (() => Promise<void>) | undefined;
      const inbound = (db.emails ?? []).filter(row => row.contact_id === input.contactId && row.direction === "received" && (/^(company:|shopify:|lead:)/.test(String(input.conversationId)) || row.thread_id === input.conversationId)
        && (!authorizeContext || (!row.owner_id || row.owner_id === input.userId) && (!input.inquiryBefore || String(row.created_at) >= String(input.inquiryBefore)))).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
      options.onAiContextRead?.();
      await authorizeContext?.();
      aiCalls.push(input); if (options.onAiPrepare) await options.onAiPrepare(); if (failures.ai) throw failures.ai;
      return { subject: "AI reply", body: "Synthetic provider reply", attachments: [], contextMessageId: inbound?.message_id ?? null };
    }, prepareFlowTemplateCatalog: async () => [{ filename: "Filazoo-product-catalog.pdf", content: Buffer.from("test catalog"), contentType: "application/pdf" }] },
  };
  const exports = {} as {
    enrollNewLeadFlows: (id: string) => Promise<Array<{ enrolled: boolean; reason: string }>>;
    enrollMatchingFlows: (event: engine.TriggerEvent) => Promise<Array<{ enrolled: boolean; reason: string }>>;
    processFlowRun: (id: string, options?: { deadline?: number }) => Promise<{ status: string }>;
    validateFlowResources: (userId: string, input: flows.FlowInput) => Promise<void>;
    validateFlowSenderAccess: (userId: string, input: flows.FlowInput, ownerId?: string) => Promise<void>;
    getFlowTestMailbox: (userId: string, choice: unknown) => Promise<Row | null>;
    processDueFlowRuns: (limit: number, options: { syncMailbox: boolean; budgetMs?: number; actionDeadline?: number }) => Promise<unknown[]>;
    scanTimeBasedFlowTriggers: (id?: string, onError?: unknown, options?: { deadline?: number; deferExecution?: boolean }) => Promise<number>;
  };
  vm.runInNewContext(code, { exports, require: (name: string) => policyTestDependency(name) ?? (dependencies[name] ?? require(name)), Date, console });
  return { db, env, contactId, companyId, flowId, exports, deliveries, aiCalls, failures, quotaEvents, delivered: () => delivered };
}

test("Starter skips saved workflow enrollment, scans and execution", async () => {
  const reads: string[] = [];
  const app = runtime({ starter: true, beforeQuery: async table => { reads.push(table); } });
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal((await app.exports.enrollMatchingFlows({ type: "new_lead", contactId: app.contactId, conversationId: "" })).length, 0);
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(app.flowId), 0);
  assert.equal((await app.exports.processDueFlowRuns(10, { syncMailbox: true })).length, 0);
  assert.equal((await app.exports.processFlowRun("previously-saved-run")).status, "plan_blocked");
  assert.equal(app.delivered(), 0);
  assert.deepEqual(reads, []);
});

test("workflow workers check the trusted workspace and resolve unscoped legacy intake", async () => {
  let scope: string | undefined;
  let viewer: { workspaceId: string } | null = { workspaceId: "paid-workspace" };
  let legacyError: { code: string } | null = null;
  const checked: string[] = [];
  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "../auth.ts": { getWorkspaceViewer: async () => viewer },
    "../billing/feature-access.ts": { workspaceHasFeature: async (id: string, feature: string) => { assert.equal(feature, "workflow"); checked.push(id); return id !== "starter-workspace"; } },
    "../workspace-context.ts": { currentWorkspaceContext: () => scope && { workspaceId: scope } },
    "../supabase/control.ts": { createSupabaseControl: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "starter-workspace" }, error: legacyError }) }) }) }) }) },
  };
  const exports = {} as { workspaceAllowsFlowRuntime: () => Promise<boolean> };
  const source = readFileSync(new URL("../lib/data/workflow-access.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: (name: string) => dependencies[name], Error });
  scope = "starter-workspace";
  assert.equal(await exports.workspaceAllowsFlowRuntime(), false);
  scope = undefined;
  assert.equal(await exports.workspaceAllowsFlowRuntime(), true);
  viewer = null;
  assert.equal(await exports.workspaceAllowsFlowRuntime(), false);
  legacyError = { code: "PGRST205" };
  assert.equal(await exports.workspaceAllowsFlowRuntime(), true);
  legacyError = { code: "unexpected" };
  await assert.rejects(exports.workspaceAllowsFlowRuntime(), /Unable to verify/);
  assert.deepEqual(checked, ["starter-workspace", "paid-workspace", "starter-workspace", "legacy"]);
});

test("monthly workflow email limits pause before SMTP and resume at the quota reset", async () => {
  const app = runtime({ quotaError: new executionErrors.FlowPreparationRetry('Monthly workflow email allowance reached', 10 * 86_400_000, 'monthly_limit') });
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  const run = app.db.flow_runs[0];
  assert.equal(run.status, 'active');
  assert.equal((run.context as Row).executionCheckpoint && ((run.context as Row).executionCheckpoint as Row).phase, 'preparing');
  assert.equal(((run.context as Row).preparationRetry as Row).category, 'monthly_limit');
  assert.ok(Date.parse(String(run.next_run_at)) > Date.now() + 9 * 86_400_000);
  assert.deepEqual(app.quotaEvents, ['reserved']);
});

test("accepted workflow emails settle their allowance once", async () => {
  const app = runtime();
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  assert.deepEqual(app.quotaEvents, ['reserved', 'sent']);
  await app.exports.processFlowRun(String(app.db.flow_runs[0].id));
  assert.equal(app.delivered(), 1);
  assert.deepEqual(app.quotaEvents, ['reserved', 'sent']);
});

test("accepted email records persist sequentially without trigger lock collisions or duplicate SMTP", async () => {
  let writing = false;
  const app: ReturnType<typeof runtime> = runtime({ beforeQuery: async (table, operation) => {
    if (!app.delivered() || operation === "select" || !["flow_runs", "mailbox_sent_messages", "emails", "flow_run_logs"].includes(table)) return;
    if (writing) throw { code: "40P01", message: "deadlock detected" };
    writing = true;
    await new Promise(resolve => setTimeout(resolve, 1));
    writing = false;
  } });
  await app.exports.enrollMatchingFlows({ type: "new_lead", contactId: app.contactId, companyId: app.companyId, conversationId: "accepted-email-fixture" }, { deferExecution: true });
  const run = app.db.flow_runs[0];
  await app.exports.processFlowRun(String(run.id));
  assert.equal(run.status, "done");
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.mailbox_sent_messages.length, 1);
  assert.equal(app.db.emails.length, 1);
  assert.equal(app.db.flow_run_logs.filter(log => (log.result as Row)?.action === "email_sent").length, 1);
});

test("a no-reply-needed AI decision completes without SMTP, attachments or retrying the acknowledgment", async () => {
  const app = runtime({ aiReplyError: new FlowReplyNotNeeded() });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.db.flow_runs[0].status, "done");
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.mailbox_sent_messages.length, 0);
  assert.ok(app.db.flow_run_logs.some(log => (log.result as Row)?.action === "email_skipped"));
});

test("signature image parts never set the catalog-attached delivery flag", async () => {
  const app = runtime({ footerImages: true });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  assert.equal((app.db.mailbox_sent_messages[0].attachments as Row[])[0].filename, "footer.png");
  const sent = app.db.flow_run_logs.find(log => (log.result as Row)?.action === "email_sent")!;
  assert.equal((sent.result as Row).catalogAttached, false);
});

test("trigger routing sends customer email as the assigned user and prepares AI with that user's identity", async () => {
  const app = runtime();
  app.db.flows[0].trigger_config = { senderRouting: "assigned_user_or_team" };
  app.db.workspace_mailboxes.push({ ...app.db.workspace_mailboxes[0], id: "assigned-personal", type: "personal", user_id: "sales-owner", email: "assigned@example.com" });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1, JSON.stringify(app.db.flow_run_logs));
  assert.equal(app.deliveries[0].mailbox.from, "assigned@example.com");
  assert.equal(app.db.mailbox_sent_messages[0].mailbox_id, "assigned-personal");
  assert.equal(app.db.mailbox_sent_messages[0].user_id, "sales-owner");
  assert.equal(app.aiCalls[0].userId, "sales-owner");
});

test("trigger routing falls back to the team for missing, stopped or incomplete personal mailboxes and unassigned customers", async () => {
  for (const state of ["missing", "stopped", "incomplete", "unassigned", "inactive-assignee"]) {
    const app = runtime();
    app.db.flows[0].trigger_config = { senderRouting: "assigned_user_or_team" };
    if (state !== "missing") app.db.workspace_mailboxes.push({ ...app.db.workspace_mailboxes[0], id: "assigned-personal", type: "personal", user_id: "sales-owner", email: "assigned@example.com", is_active: state !== "stopped", smtpPassword: state === "incomplete" ? "" : "test" });
    if (state === "unassigned") app.db.pipeline[0].owner_id = null;
    if (state === "inactive-assignee") app.db.workspace_members[1].activated_at = null;
    steps(app, [flows.blankStep("ai_auto_reply")]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), 1, state + JSON.stringify(app.db.flow_run_logs));
    assert.equal(app.deliveries[0].mailbox.from, "sales@example.com", state);
  }
});

test("reassignment or mailbox changes during AI preparation stop submission and queue preparation again", async () => {
  for (const change of ["owner", "mailbox", "mode"]) {
    const app = runtime({ onAiPrepare: async () => {
      if (change === "owner") app.db.pipeline[0].owner_id = "specific-user";
      if (change === "mailbox") app.db.workspace_mailboxes[1].is_active = false;
      if (change === "mode") app.db.flows[0].trigger_config = { senderRouting: "step" };
    } });
    app.db.flows[0].trigger_config = { senderRouting: "assigned_user_or_team" };
    app.db.workspace_mailboxes.push({ ...app.db.workspace_mailboxes[0], id: "assigned-personal", type: "personal", user_id: "sales-owner", email: "assigned@example.com" });
    steps(app, [flows.blankStep("ai_auto_reply")]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), 0, change);
    assert.equal(app.db.flow_runs[0].status, "active", change);
    assert.ok(app.db.flow_run_logs.some(log => ["action_blocked", "retry_scheduled"].includes(String((log.result as Row)?.action))), change);
  }
});

test("workspace routing permission does not allow a BD user to use another member's personal sender", async () => {
  const app = runtime();
  app.db.workspace_members[0].role = "bd_manager";
  app.db.flows[0].trigger_config = { senderRouting: "assigned_user_or_team" };
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flow_runs[0].status, "active");
  const input = flows.flowInputSchema.parse({ ...flows.defaultFlowInput, triggerConfig: { ...flows.defaultFlowInput.triggerConfig, senderRouting: "assigned_user_or_team" } });
  await assert.rejects(app.exports.validateFlowSenderAccess("owner", input), /administrator or operator/);
  app.db.pipeline[0].owner_id = "owner";
  const scoped = { ...input, triggerConfig: { ...input.triggerConfig, scopeCompanyId: app.companyId } };
  await app.exports.validateFlowSenderAccess("owner", scoped);
});

test("template emails honor trigger routing and unavailable senders wait without submission", async () => {
  for (const ready of [true, false]) {
    const app = runtime();
    app.db.flows[0].trigger_config = { senderRouting: "assigned_user_or_team" };
    app.db.workspace_mailboxes[0].is_active = ready;
    const action = flows.blankStep("send_email"); action.config.templateId = "welcome_intro";
    steps(app, [action]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), ready ? 1 : 0);
    assert.equal(app.db.flow_runs[0].status, ready ? "done" : "active");
    if (ready) assert.equal(app.deliveries[0].mailbox.from, "sales@example.com");
  }
});

test("a customer reply to the assigned user's personal mailbox stops the next follow-up", async () => {
  const app = runtime();
  app.db.flows[0].trigger_config = { senderRouting: "assigned_user_or_team" };
  app.db.workspace_mailboxes.push({ ...app.db.workspace_mailboxes[0], id: "assigned-personal", type: "personal", user_id: "sales-owner", email: "assigned@example.com" });
  const followup = flows.blankStep("send_email"); followup.config.templateId = "welcome_intro";
  steps(app, [flows.blankStep("ai_auto_reply"), { type: "wait", config: { amount: 1, unit: "minutes" } }, followup]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  const run = app.db.flow_runs[0];
  const context = run.context as Row;
  assert.equal(context.receivingMailboxId, "assigned-personal");
  assert.equal(context.lastSenderUserId, "sales-owner");
  app.db.emails.push({ id: "personal-reply", contact_id: app.contactId, direction: "received", owner_id: "sales-owner", thread_id: context.emailThreadId, created_at: new Date(Date.now() + 1000).toISOString() });
  run.next_run_at = new Date(Date.now() - 1000).toISOString();
  await app.exports.processFlowRun(String(run.id));
  assert.equal(app.delivered(), 1);
  assert.equal(run.status, "cancelled");
});

test("30 overlapping workflow processors claim one run and submit only one email", async () => {
  const app = runtime();
  await app.exports.enrollMatchingFlows({ type: "new_lead", contactId: app.contactId, companyId: app.companyId, conversationId: "concurrent-processors-fixture" }, { deferExecution: true });
  const run = app.db.flow_runs[0];
  await Promise.all(Array.from({ length: 30 }, () => app.exports.processFlowRun(String(run.id))));
  assert.equal(run.status, "done");
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.mailbox_sent_messages.length, 1);
});

test("inactive customer cycles enroll once, keep cumulative milestones, and stop during a wait after new activity", async () => {
  const state = { eligible: true, baseline: new Date(Date.now() - 45 * 86400_000).toISOString() };
  const app = runtime({ dormantState: state, businessWindow: null });
  const definition = createFlowRecipe("dormant");
  app.db.flows[0].trigger_type = "dormant_customer";
  app.db.flows[0].trigger_config = definition.triggerConfig;
  app.db.flow_steps = definition.steps.map((step, position) => ({ ...step, flow_id: app.flowId, position }));
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  assert.equal(app.db.flow_runs.length, 1);
  const run = app.db.flow_runs[0];
  await app.exports.processFlowRun(String(run.id));
  run.next_run_at = null;
  await app.exports.processFlowRun(String(run.id));
  assert.equal(app.delivered(), 1);
  assert.equal(run.next_run_at, engine.calculateWaitUntil({ amount: 3, unit: "months", businessDays: true, resumeAt: "09:00" }, new Date(String((run.context as Row).triggerAt))).toISOString());
  state.eligible = false;
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  assert.equal(run.status, "cancelled");
  assert.equal(app.delivered(), 1);
});

test("inactive customer eligibility is checked again after AI preparation and before SMTP", async () => {
  const state = { eligible: true, baseline: new Date(Date.now() - 45 * 86400_000).toISOString() };
  const app = runtime({ dormantState: state, businessWindow: null, onAiPrepare: async () => { state.eligible = false; } });
  const definition = createFlowRecipe("dormant");
  app.db.flows[0].trigger_type = "dormant_customer"; app.db.flows[0].trigger_config = definition.triggerConfig;
  app.db.flow_steps = definition.steps.map((step, position) => ({ ...step, flow_id: app.flowId, position }));
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  const run = app.db.flow_runs[0];
  await app.exports.processFlowRun(String(run.id)); run.next_run_at = null;
  await app.exports.processFlowRun(String(run.id));
  assert.equal(run.status, "cancelled"); assert.equal(app.delivered(), 0);
});

test("manually stopping an inactive-customer run during AI preparation prevents delivery", async () => {
  const state = { eligible: true, baseline: new Date(Date.now() - 45 * 86400_000).toISOString() };
  const app = runtime({ dormantState: state, businessWindow: null, onAiPrepare: async () => { app.db.flow_runs[0].status = "cancelled"; } });
  const definition = createFlowRecipe("dormant");
  app.db.flows[0].trigger_type = "dormant_customer"; app.db.flows[0].trigger_config = definition.triggerConfig;
  app.db.flow_steps = definition.steps.map((step, position) => ({ ...step, flow_id: app.flowId, position }));
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  const run = app.db.flow_runs[0];
  await app.exports.processFlowRun(String(run.id)); run.next_run_at = null;
  await app.exports.processFlowRun(String(run.id));
  assert.equal(run.status, "cancelled"); assert.equal(app.delivered(), 0);
});

function setWorkspaceDormantFlow(app: ReturnType<typeof runtime>) {
  const definition = createFlowRecipe("dormant");
  app.db.flows[0].trigger_type = "dormant_customer";
  app.db.flows[0].trigger_config = { ...definition.triggerConfig, dormantAudience: "workspace", senderRouting: "assigned_user_or_team" };
  app.db.flow_steps = definition.steps.map((step, position) => ({ ...step, flow_id: app.flowId, position }));
}

test("workspace dormancy uses the assigned sender or the admin for unassigned customers and keeps historical reply context", async () => {
  for (const ownerId of ["sales-owner", null]) {
    const baseline = new Date(Date.now() - 45 * 86400_000).toISOString();
    const app = runtime({ dormantState: { eligible: true, baseline }, businessWindow: null });
    setWorkspaceDormantFlow(app);
    app.db.pipeline[0].owner_id = ownerId;
    app.db.emails = [{ id: "old-reply", contact_id: app.contactId, direction: "received", owner_id: ownerId, message_id: "<old@buyer.example>", created_at: baseline }];
    assert.equal(await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true }), 1);
    const run = app.db.flow_runs[0];
    assert.equal((run.context as Row).dormantOwnerId, ownerId);
    await app.exports.processFlowRun(String(run.id));
    run.next_run_at = null;
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), 1);
    assert.equal(app.aiCalls[0].userId, ownerId ?? "owner");
    assert.equal(app.aiCalls[0].inquiryBefore, undefined);
  }
});

test("active workspace dormancy stops when assignment, admin authorization or the trigger changes", async () => {
  for (const change of ["assignment", "admin role", "trigger"]) {
    const baseline = new Date(Date.now() - 45 * 86400_000).toISOString();
    const app = runtime({ dormantState: { eligible: true, baseline }, businessWindow: null });
    setWorkspaceDormantFlow(app);
    assert.equal(await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true }), 1);
    const run = app.db.flow_runs[0];
    await app.exports.processFlowRun(String(run.id));
    if (change === "assignment") app.db.pipeline[0].owner_id = "specific-user";
    if (change === "admin role") app.db.workspace_members[0].role = "operator";
    if (change === "trigger") app.db.flows[0].trigger_type = "new_lead";
    run.next_run_at = null;
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, "cancelled");
    assert.equal(app.aiCalls.length, 0);
    assert.equal(app.delivered(), 0);
  }
  const unauthorized = runtime({ dormantState: { eligible: true, baseline: new Date(Date.now() - 45 * 86400_000).toISOString() } });
  setWorkspaceDormantFlow(unauthorized);
  unauthorized.db.workspace_members[0].role = "operator";
  assert.equal(await unauthorized.exports.scanTimeBasedFlowTriggers(), 0);
});

test("admin demotion while dormant reply context loads prevents its submission to the model", async () => {
  const baseline = new Date(Date.now() - 45 * 86400_000).toISOString();
  const app = runtime({ dormantState: { eligible: true, baseline }, businessWindow: null, onAiContextRead: () => { app.db.workspace_members[0].role = "operator"; } });
  setWorkspaceDormantFlow(app);
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  const run = app.db.flow_runs[0];
  await app.exports.processFlowRun(String(run.id));
  run.next_run_at = null;
  assert.equal((await app.exports.processFlowRun(String(run.id))).status, "cancelled");
  assert.equal(app.aiCalls.length, 0);
  assert.equal(app.delivered(), 0);
});

test("workspace dormancy queues customers when all receiving snapshots recover", async () => {
  const baseline = new Date(Date.now() - 45 * 86400_000).toISOString();
  const options = { dormantState: { eligible: true, baseline }, projectionFresh: false };
  const app = runtime(options);
  setWorkspaceDormantFlow(app);
  await app.exports.processDueFlowRuns(0, { syncMailbox: true, budgetMs: 30_000 });
  assert.equal(app.db.flow_runs?.length ?? 0, 0);
  options.projectionFresh = true;
  await app.exports.processDueFlowRuns(0, { syncMailbox: true, budgetMs: 30_000 });
  assert.equal(app.db.flow_runs.length, 1);
});

test("budgeted recovery queues enrollment without sending and resumes it once on the next tick", async () => {
  const app = runtime();
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180_000 });
  assert.equal(app.db.flow_runs.length, 1);
  assert.equal(app.db.flow_runs[0].status, "active");
  assert.equal(app.delivered(), 0);
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180_000 });
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180_000 });
  assert.equal(app.delivered(), 1);
});

test("intake enrolls saved receipts during an incomplete import while sending stays deferred", async () => {
  const app = runtime({ projectionComplete: false });
  const results = await app.exports.processDueFlowRuns(0, { syncMailbox: true, budgetMs: 30_000 });
  assert.equal(app.db.flow_runs.length, 1);
  assert.equal(app.db.flow_runs[0].status, "active");
  assert.equal(app.delivered(), 0);
  assert.equal((results[0] as { status: string }).status, "deferred");
  await app.exports.processDueFlowRuns(50, { syncMailbox: true, budgetMs: 30_000 });
  assert.equal(app.delivered(), 0, "Incomplete imports must still block the sending worker");
});

test("a receipt-bound run requires complete targeted projection and a fresh mailbox during a large import", async () => {
  for (const scenario of ["fresh", "incomplete", "stale"]) {
    const app = runtime({ projectionComplete: false, targetedProjectionComplete: scenario !== "incomplete",
      freshnessError: scenario === "stale" ? new Error("Receiving is behind") : undefined });
    await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
    const run = app.db.flow_runs[0];
    (run.context as Row).receivingMailboxId = randomUUID();
    run.flows = { user_id: "owner" };
    await app.exports.processDueFlowRuns(50, { syncMailbox: true, budgetMs: 180_000 });
    assert.equal(app.delivered(), scenario === "fresh" ? 1 : 0);
    assert.equal(run.status, scenario === "fresh" ? "done" : "active");
  }
});

test("an expired run budget releases its lock without failing or delivering the saved action", async () => {
  const app = runtime();
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  const id = String(app.db.flow_runs[0].id);
  assert.equal((await app.exports.processFlowRun(id, { deadline: Date.now() })).status, "deferred");
  assert.equal(app.db.flow_runs[0].status, "active");
  assert.equal(app.db.flow_runs[0].locked_at, null);
  assert.equal(app.db.flow_runs[0].current_step, 0);
  assert.equal(app.delivered(), 0);
  assert.equal((await app.exports.processFlowRun(id)).status, "done");
  assert.equal(app.delivered(), 1);
});

test("an expired trigger scan creates no work and can recover it on a later tick", async () => {
  const app = runtime();
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deadline: Date.now() - 1, deferExecution: true }), 0);
  assert.equal(app.db.flow_runs?.length ?? 0, 0);
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true }), 1);
  assert.equal(app.delivered(), 0);
});

test("business segment launches enroll existing companies and new matches once without requiring a segment change", async () => {
  const app = runtime();
  Object.assign(app.db.companies[0], { segment: "Historical email lead", contacts: [{ id: app.contactId, email: "lead@example.com" }] });
  Object.assign(app.db.flows[0], { trigger_type: "company_segment_changed", trigger_config: { segment: "Historical email lead", segmentAudience: true, reentryMode: "no_reentry" } });
  app.db.flows[0].status = "draft";
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  app.db.flows[0].status = "live";
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 1);
  assert.equal(app.delivered(), 1);
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  const otherCompanyId = randomUUID(), otherContactId = randomUUID();
  app.db.companies.push({ id: otherCompanyId, segment: "Wholesale", country: "US", contacts: [{ id: otherContactId, email: "other@example.com" }] });
  app.db.contacts.push({ ...app.db.contacts[0], id: otherContactId, company_id: otherCompanyId, email: "other@example.com" });
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  app.db.companies[1].segment = "Historical email lead";
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 1);
  assert.equal(app.delivered(), 2);
  assert.equal((await app.exports.enrollMatchingFlows({ type: "company_segment_changed", companyId: otherCompanyId, contactId: otherContactId, segment: "Historical email lead", conversationId: `company:${otherCompanyId}` }))[0].enrolled, false);
  assert.equal(app.delivered(), 2);
});

test("saved segment checks enroll current members once and follow later audience edits", async () => {
  const app = runtime();
  const segmentId = randomUUID();
  app.db.company_segments = [{ id: segmentId, rules: { country: "GB" } }];
  Object.assign(app.db.companies[0], { contacts: [{ id: app.contactId, email: "lead@example.com" }] });
  Object.assign(app.db.flows[0], { trigger_type: "company_segment_changed", trigger_config: { segment: "Priority audience", savedSegmentId: segmentId, reentryMode: "no_reentry" } });
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  assert.equal(app.delivered(), 0);
  app.db.company_segments[0].rules = { country: "US" };
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 1);
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.flow_runs[0].event_key, `saved-segment:${segmentId}:${app.companyId}`);
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  const event = { type: "company_segment_changed", companyId: app.companyId, contactId: app.contactId, conversationId: `company:${app.companyId}`, segment: "Shopify B2B lead" } as const;
  assert.equal((await app.exports.enrollMatchingFlows(event))[0].enrolled, false);
  assert.equal(app.delivered(), 1);
});

test("manual saved segment membership and deletion never broaden enrollment", async () => {
  const app = runtime();
  const segmentId = randomUUID();
  app.db.company_segments = [{ id: segmentId, rules: { companyIds: [randomUUID()] } }];
  Object.assign(app.db.companies[0], { contacts: [{ id: app.contactId, email: "lead@example.com" }] });
  Object.assign(app.db.flows[0], { trigger_type: "company_segment_changed", trigger_config: { segment: "Manual audience", savedSegmentId: segmentId, reentryMode: "no_reentry" } });
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  app.db.company_segments[0].rules = { companyIds: [app.companyId] };
  // Drafts and paused flows cannot enroll even when membership matches.
  app.db.flows[0].status = "draft";
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  app.db.flows[0].status = "live";
  app.db.company_segments = [];
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 0);
  app.db.company_segments = [{ id: segmentId, rules: { companyIds: [app.companyId] } }];
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(), 1);
  assert.equal(app.delivered(), 1);
});

test("a saved new lead immediately executes email and scanner retries cannot send twice", async () => {
  const app = runtime();
  assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "done", JSON.stringify(app.db.flow_run_logs));
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.emails.length, 1);
  assert.equal(app.db.mailbox_sent_messages.length, 1);
  assert.equal(app.db.flow_runs[0].event_key, `new_lead:${app.contactId}`);
  assert.equal(app.db.flow_runs[0].conversation_id, `company:${app.companyId}:lead:${app.contactId}`);
  const retry = await app.exports.enrollMatchingFlows({ type: "new_lead", contactId: app.contactId, conversationId: "different", eventKey: "different" });
  assert.equal(retry[0]?.enrolled, false);
  assert.equal(app.delivered(), 1);
});

test("queued legacy sales actions cancel before sending or changing account data", async () => {
  const app = runtime();
  const mail = app.db.flow_steps[0];
  steps(app, [{ type: "wait", config: { amount: 1, unit: "minutes" } }, { type: "send_email", config: mail.config }]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0];
  const context = run.context as Record<string, unknown>;
  const definition = JSON.parse(String(context.definition));
  definition[1] = { ...definition[1], type: "update_company", config: { pipelineStage: "won" } };
  context.definition = JSON.stringify(definition);
  run.next_run_at = new Date(Date.now() - 1).toISOString();
  assert.equal((await app.exports.processFlowRun(String(run.id))).status, "cancelled");
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.pipeline[0].stage, "new");
});

test("nested live branches resume from waits, reread CRM changes and execute every action once", async () => {
  for (const country of ["US", "GB"]) {
    const app = runtime();
    app.db.companies[0].country = country;
    const makeSplit = (id: string, condition: Row, yes: Row[], no: Row[]) => ({ id, type: "split", config: { name: id, paths: [
      { id: `${id}-yes`, name: "Match", condition, steps: yes }, { id: `${id}-no`, name: "Everyone else", condition: null, steps: no },
    ] } });
    const mail = app.db.flow_steps[0];
    const inner = makeSplit("inner", { field: "company_status_is", companyStatus: "qualified" }, [
      { ...flows.blankStep("ai_auto_reply"), id: "ai" },
      { ...flows.blankStep("create_task"), id: "task" },
      { ...flows.blankStep("internal_alert"), id: "alert" },
    ], [{ ...flows.blankStep("stop"), id: "unexpected-stop" }]);
    const outer = makeSplit("outer", { field: "country_is", value: "US" }, [
      { ...flows.blankStep("wait"), id: "wait", config: { amount: 1, unit: "minutes" } }, inner,
    ], [{ ...mail, id: "fallback-email" }]);
    app.db.flow_steps = [{ ...outer, flow_id: app.flowId, position: 0 },
      { ...flows.blankStep("change_category"), id: "category", flow_id: app.flowId, position: 1 },
      { ...flows.blankStep("update_company"), id: "company", config: { companyStatus: "qualified", segment: "Qualified" }, flow_id: app.flowId, position: 2 },
      { ...flows.blankStep("stop"), id: "end", flow_id: app.flowId, position: 3 }];
    const first = await app.exports.enrollNewLeadFlows(app.contactId);
    if (country === "US") {
      assert.equal(first[0]?.reason, "waiting");
      app.db.companies[0].status = "qualified";
      app.db.flow_runs[0].next_run_at = new Date(Date.now() - 1).toISOString();
      assert.equal((await app.exports.processFlowRun(String(app.db.flow_runs[0].id))).status, "done");
      assert.equal(app.aiCalls.length, 1);
      assert.equal(app.db.crm_tasks.length, 1);
      assert.equal(app.db.internal_notifications.length, 1);
    } else {
      assert.equal(first[0]?.reason, "done");
      assert.equal(app.aiCalls.length, 0);
      assert.equal(app.db.crm_tasks?.length ?? 0, 0);
    }
    assert.equal(app.db.pipeline[0].stage, "new", "account follow-ups must not mutate retired stages");
    assert.equal(app.db.companies[0].segment, "Qualified");
    assert.equal(app.db.crm_email_tags[0].tag, "Quotation Follow-up");
    const logs = app.db.flow_run_logs.length;
    await app.exports.processFlowRun(String(app.db.flow_runs[0].id));
    assert.equal(app.db.flow_run_logs.length, logs);
    assert.equal(app.delivered(), 1);
  }
});

test("a live split expands only the first matching path and executes its saved actions", async () => {
  const app = runtime();
  const splitId = randomUUID();
  app.db.flow_steps = [{ id: splitId, flow_id: app.flowId, position: 0, type: "split", config: {
    name: "Qualification",
    paths: [
      { id: "qualified", name: "Qualified", condition: { field: "fit_score_at_least", fitScore: 7, lookbackDays: 7 }, steps: [{ id: "qualified-task", type: "create_task", config: flows.blankStep("create_task").config }] },
      { id: "otherwise", name: "Everyone else", condition: null, steps: [{ id: "fallback-email", type: "send_email", config: { ...flows.blankStep("send_email").config, templateId: "welcome_intro", sendWindow: "anytime" } }] },
    ],
  } }];
  const result = await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(result[0]?.reason, "done", JSON.stringify(app.db.flow_run_logs));
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.crm_tasks?.length ?? 0, 0);
  assert.equal((app.db.flow_run_logs.find((log) => (log.result as Row)?.action === "split_evaluated")?.result as Row)?.pathId, "otherwise");
  assert.ok(String((app.db.flow_runs[0].context as Row).definition).includes("send_email"));
});

test("trigger re-entry rules block repeat customers or enforce a cooldown", async () => {
  for (const mode of ["no_reentry", "after_period"] as const) {
    const app = runtime();
    Object.assign(app.db.flows[0], { trigger_type: "category_changed", trigger_config: { category: "Interested", reentryMode: mode, ...(mode === "after_period" ? { reentryAfterAmount: 30, reentryAfterUnit: "days" } : {}) } });
    const event = { type: "category_changed" as const, contactId: app.contactId, companyId: app.companyId, conversationId: `company:${app.companyId}`, category: "Interested" };
    assert.equal((await app.exports.enrollMatchingFlows({ ...event, eventKey: `${mode}-first` }))[0]?.enrolled, true);
    const repeat = await app.exports.enrollMatchingFlows({ ...event, eventKey: `${mode}-second` });
    assert.equal(repeat[0]?.enrolled, false);
    assert.match(String(repeat[0]?.reason), mode === "no_reentry" ? /already entered/ : /waiting period/);
    assert.equal(app.delivered(), 1);
  }
});

test("send-time profile filters, message filters and Smart Sending skip one email while later CRM actions continue", async () => {
  for (const reason of ["profile", "message", "frequency"]) {
    const app = runtime();
    const email = app.db.flow_steps[0];
    if (reason === "profile") app.db.flows[0].trigger_config = { companyStatus: "new" };
    if (reason === "message") (email.config as Row).filters = { field: "country_is", value: "GB" };
    if (reason === "frequency") {
      (email.config as Row).smartSendingHours = 16;
      app.db.mailbox_sent_messages = [{ user_id: "owner", to_email: "lead@example.com", sent_at: new Date().toISOString() }];
    }
    app.db.flow_steps = [{ ...flows.blankStep("wait"), id: randomUUID(), flow_id: app.flowId, position: 0 }, { ...email, position: 1 }, { ...flows.blankStep("create_task"), id: randomUUID(), flow_id: app.flowId, position: 2 }];
    assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "waiting");
    if (reason === "profile") app.db.companies[0].status = "engaged";
    const run = app.db.flow_runs[0]; run.next_run_at = new Date(Date.now() - 1).toISOString();
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
    assert.equal(app.delivered(), 0);
    assert.equal(app.db.crm_tasks.length, 1);
    assert.ok(app.db.flow_run_logs.some((row) => (row.result as Row)?.action === "email_skipped"));
  }
});

test("individual email/company automations send only to eligible contacts and preserve wait/pause/resume", async () => {
  for (const flowScope of ["email", "company"]) {
    const app = runtime();
    const sibling = { ...app.db.contacts[0], id: randomUUID(), email: "sibling@example.com" };
    const outsider = { ...app.db.contacts[0], id: randomUUID(), company_id: randomUUID(), email: "outsider@example.com" };
    app.db.contacts.push(sibling, outsider);
    Object.assign(app.db.flows[0], { trigger_type: "email_received", email_enrollment_started_at: new Date(Date.now() - 60_000).toISOString(), trigger_config: { flowScope, scopeCompanyId: app.companyId, ...(flowScope === "email" ? { scopeContactId: app.contactId } : {}) } });
    app.db.flow_steps = [{ id: randomUUID(), flow_id: app.flowId, position: 0, type: "wait", config: { amount: 1, unit: "minutes" } }, ...app.db.flow_steps.map((step) => ({ ...step, position: 1 }))];
    for (const contact of app.db.contacts) {
      await app.exports.enrollMatchingFlows({ type: "email_received", contactId: String(contact.id), conversationId: String(contact.id), occurredAt: new Date().toISOString(), eventKey: String(contact.id) });
    }
    assert.equal(app.db.flow_runs.length, flowScope === "email" ? 1 : 2);
    assert.equal(app.delivered(), 0);
    app.db.flows[0].status = "paused";
    for (const run of app.db.flow_runs) {
      run.next_run_at = new Date(Date.now() - 1).toISOString();
      assert.equal((await app.exports.processFlowRun(String(run.id))).status, "paused");
    }
    app.db.flows[0].status = "live";
    for (const run of app.db.flow_runs) {
      assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
      await app.exports.processFlowRun(String(run.id));
    }
    assert.equal(app.delivered(), flowScope === "email" ? 1 : 2);
    assert.ok(app.deliveries.every(({ mail }) => mail.to !== "outsider@example.com"));
  }
});

test("a company contact moved during a wait cannot receive queued actions", async () => {
  for (const type of ["send_email", "ai_auto_reply", "create_task"] as const) {
    const app = runtime();
    app.db.flows[0].trigger_config = { flowScope: "company", scopeCompanyId: app.companyId };
    app.db.flow_steps = [{ id: randomUUID(), flow_id: app.flowId, position: 0, type: "wait", config: { amount: 1, unit: "minutes" } }, { ...flows.blankStep(type), id: randomUUID(), flow_id: app.flowId, position: 1, config: type === "send_email" ? app.db.flow_steps[0].config : flows.blankStep(type).config }];
    await app.exports.enrollNewLeadFlows(app.contactId);
    app.db.contacts[0].company_id = randomUUID();
    app.db.flow_runs[0].next_run_at = new Date(Date.now() - 1).toISOString();
    assert.equal((await app.exports.processFlowRun(String(app.db.flow_runs[0].id))).status, "cancelled");
    assert.equal(app.delivered(), 0);
    assert.equal(app.aiCalls.length, 0);
    assert.equal(app.db.crm_tasks?.length ?? 0, 0);
  }
});

test("company segment changes enroll the email flow's contact even when another contact represents the company", async () => {
  for (const type of ["company_segment_changed"] as const) {
    const app = runtime();
    const representativeId = randomUUID();
    app.db.contacts.push({ ...app.db.contacts[0], id: representativeId, email: "representative@example.com" });
    Object.assign(app.db.flows[0], { trigger_type: type, trigger_config: { flowScope: "email", scopeCompanyId: app.companyId, scopeContactId: app.contactId, ...(type === "company_segment_changed" ? { segment: "Shopify B2B lead" } : { stage: "new" }) } });
    const result = await app.exports.enrollMatchingFlows({ type, contactId: representativeId, companyId: app.companyId, conversationId: `company:${app.companyId}`, segment: "Shopify B2B lead", stage: "new" });
    assert.equal(result[0].enrolled, true);
    assert.equal(app.db.flow_runs[0].contact_id, app.contactId);
    assert.equal(app.delivered(), 1);
    assert.equal(app.deliveries[0].mail.to, "lead@example.com");
  }
});

test("selected customers receive flow emails while other contacts at the same company do not enroll", async () => {
  const app = runtime();
  const otherId = randomUUID();
  app.db.contacts.push({ ...app.db.contacts[0], id: otherId, email: "other@example.com" });
  app.db.flows[0].trigger_config = { contactIds: [app.contactId] };
  const excluded = await app.exports.enrollNewLeadFlows(otherId);
  assert.equal(excluded[0]?.enrolled, false);
  assert.equal(app.delivered(), 0);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  assert.equal(app.deliveries[0].mail.to, "lead@example.com");
});

test("multiple selected customers each receive their own flow email", async () => {
  const app = runtime();
  const otherId = randomUUID();
  app.db.contacts.push({ ...app.db.contacts[0], id: otherId, email: "other@example.com" });
  app.db.flows[0].trigger_config = { contactIds: [app.contactId, otherId] };
  await app.exports.enrollNewLeadFlows(app.contactId);
  await app.exports.enrollNewLeadFlows(otherId);
  assert.equal(app.delivered(), 2);
  assert.deepEqual(app.deliveries.map((delivery) => delivery.mail.to).sort(), ["lead@example.com", "other@example.com"]);
});

test("removing a selected customer cancels their waiting email for both email action types", async () => {
  for (const type of ["send_email", "ai_auto_reply"] as const) {
    const app = runtime();
    const config = type === "send_email" ? { ...app.db.flow_steps[0].config as flows.JsonConfig } : { ...flows.blankStep(type).config };
    steps(app, [{ type: "wait", config: { amount: 1, unit: "hours" } }, { type, config }]);
    app.db.flows[0].trigger_config = { contactIds: [app.contactId] };
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.db.flow_runs[0].status, "active");
    app.db.flows[0].trigger_config = { contactIds: [randomUUID()] };
    app.db.flow_runs[0].next_run_at = null;
    const result = await app.exports.processFlowRun(String(app.db.flow_runs[0].id));
    assert.equal(result.status, "cancelled");
    assert.equal(app.delivered(), 0);
    assert.equal(app.aiCalls.length, 0);
    assert.match(JSON.stringify(app.db.flow_run_logs), /no longer selected/);
  }
});

function steps(app: ReturnType<typeof runtime>, definitions: Array<{ type: flows.FlowStepType; config: flows.JsonConfig }>) {
  app.db.flow_steps = definitions.map((step, position) => ({ id: randomUUID(), flow_id: app.flowId, position, ...step }));
}

function route(condition: flows.JsonConfig, yes: flows.FlowInput["steps"], no: flows.FlowInput["steps"] = []) {
  const step = flows.blankStep("split");
  step.config.paths = [{ id: `${step.id}-yes`, name: "Match", condition, steps: yes }, { id: `${step.id}-no`, name: "Everyone else", condition: null, steps: no }] as unknown as flows.JsonConfig["paths"];
  return step;
}

test("AI lead starter waits one minute, sends one reminder and assigns replying customers to its chosen user", async () => {
  for (const replyAt of ["before-introduction", "after-introduction", "after-reminder", "never"]) {
    const app = runtime();
    const definition = createFlowRecipe("lead_ai_handoff", { assigneeId: "specific-user" });
    app.db.flows[0].trigger_config = definition.triggerConfig;
    steps(app, definition.steps);
    assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0].reason, "waiting");
    const run = app.db.flow_runs[0];
    const intakeAt = Date.parse(String(app.db.contacts[0].created_at));
    assert.equal(Date.parse(String(run.next_run_at)) - intakeAt, 60_000);
    const reply = () => app.db.emails.push({ contact_id: app.contactId, direction: "received", thread_id: (run.context as Row).emailThreadId || run.conversation_id, created_at: new Date(Date.now() + 10).toISOString() });
    if (replyAt === "before-introduction") reply();
    run.next_run_at = null;
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, replyAt === "before-introduction" ? "done" : "waiting");
    if (replyAt !== "before-introduction") {
      assert.ok(Date.parse(String(run.next_run_at)) - Date.now() > 23.9 * 3_600_000);
      if (replyAt === "after-introduction") reply();
      run.next_run_at = null;
      assert.equal((await app.exports.processFlowRun(String(run.id))).status, replyAt === "after-introduction" ? "done" : "waiting");
      if (replyAt !== "after-introduction") {
        if (replyAt === "after-reminder") reply();
        run.next_run_at = null;
        assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
      }
    }
    const expectedSends = replyAt === "before-introduction" ? 0 : replyAt === "after-introduction" ? 1 : 2;
    assert.equal(app.delivered(), expectedSends, replyAt);
    assert.equal(app.aiCalls.length, expectedSends);
    assert.equal(app.db.crm_tasks?.length ?? 0, replyAt === "never" ? 0 : 1);
    if (replyAt !== "never") {
      assert.equal(app.db.crm_tasks[0].assigned_to, "specific-user");
      assert.equal(app.db.crm_tasks[0].follows_company_owner, false);
      assert.equal(app.db.internal_notifications[0].user_id, "specific-user");
      assert.equal(app.db.internal_notifications[0].include_thread_link, true);
    }
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), expectedSends, "A finished run cannot send again");
    assert.equal(app.db.crm_tasks?.length ?? 0, replyAt === "never" ? 0 : 1, "A finished run cannot duplicate the handoff task");
  }
});

test("screenshot journey stops replies, resumes the other path and rechecks replies before the follow-up", async () => {
  for (const replyAt of ["never", "first-wait", "branch-wait"]) {
    const app = runtime();
    const mail = app.db.flow_steps[0];
    // This journey exercises two sends minutes apart; opt out of the new-email Smart Sending default.
    mail.config = { ...mail.config as flows.JsonConfig, smartSendingHours: 0 };
    steps(app, [mail as unknown as flows.FlowInput["steps"][number], { ...flows.blankStep("wait"), config: { amount: 5, unit: "minutes" } },
      route({ field: "customer_replied", lookbackDays: 7 }, [flows.blankStep("stop")], [
        { ...flows.blankStep("wait"), config: { amount: 2, unit: "minutes" } }, { ...flows.blankStep("send_email"), config: mail.config as flows.JsonConfig },
      ]), flows.blankStep("create_task")]);
    assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0].reason, "waiting");
    const run = app.db.flow_runs[0];
    const reply = () => app.db.emails.push({ contact_id: app.contactId, direction: "received", thread_id: (run.context as Row).emailThreadId, created_at: new Date(Date.now() + 10).toISOString() });
    if (replyAt === "first-wait") reply();
    run.next_run_at = null;
    const first = await app.exports.processFlowRun(String(run.id));
    assert.equal(first.status, replyAt === "first-wait" ? "done" : "waiting");
    if (replyAt !== "first-wait") {
      if (replyAt === "branch-wait") reply();
      run.next_run_at = null;
      assert.equal((await app.exports.processFlowRun(String(run.id))).status, replyAt === "never" ? "done" : "cancelled");
    }
    assert.equal(app.delivered(), replyAt === "never" ? 2 : 1);
    assert.equal(app.db.crm_tasks?.length ?? 0, replyAt === "never" ? 1 : 0);
  }
});

test("a selected library design survives validation and reaches SMTP as personalized HTML", async () => {
  const app = runtime();
  const design = newEmailDesign('<html><body><table><tr><td>Hello {{first_name}}<a href="https://example.com/catalog">View catalog</a></td></tr></table></body></html>', "html");
  app.db.flow_steps[0].config = applyFlowEmailTemplate(app.db.flow_steps[0].config as flows.JsonConfig, { id: "saved-template", name: "Library catalog", subject: "Your catalog", design });
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  const mail = app.deliveries[0].mail;
  assert.equal(mail.subject, "Your catalog");
  assert.match(String(mail.html), /<table>/);
  assert.match(String(mail.html), /Hello Test/);
  assert.doesNotMatch(String(mail.html), /\{\{first_name\}\}|&lt;table/);
});

test("workflow sends and tracking retain their performance identity after database action IDs change", async () => {
  const app = runtime();
  app.db.flow_steps[0].config = { ...app.db.flow_steps[0].config as flows.JsonConfig, performanceId: "persistent-email-action" };
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  const sent = app.db.flow_run_logs.find(event => (event.result as Row)?.action === "email_sent")!;
  assert.equal((sent.result as Row).performanceId, "persistent-email-action");
  assert.notEqual((sent.result as Row).stepId, "persistent-email-action");
  const src = /src="([^"]+\/api\/flows\/track[^\"]+)"/.exec(String(app.deliveries[0].mail.html))![1].replaceAll("&amp;", "&");
  const payload = tracking.verifyTracking(new URL(src).searchParams.get("token")!, "test");
  assert.equal(payload?.stepId, "persistent-email-action");
});

test("compound split and message criteria use each rule's own engagement lookback", async () => {
  for (const kind of ["split", "send_email"] as const) {
    const app = runtime();
    const rules = { match: "all", rules: [{ field: "opened_email", lookbackDays: 1, negate: true }, { field: "clicked_link", lookbackDays: 7 }] };
    const action = kind === "split" ? route(rules, [flows.blankStep("create_task")])
      : { ...flows.blankStep("send_email"), config: { ...app.db.flow_steps[0].config as flows.JsonConfig, filters: rules } };
    steps(app, [{ type: "wait", config: { amount: 1, unit: "minutes" } }, action]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    (run.context as Row).replySince = new Date(Date.now() - 10 * 86400000).toISOString();
    for (const action of ["email_opened", "link_clicked"]) app.db.flow_run_logs.push({ run_id: run.id, created_at: new Date(Date.now() - 3 * 86400000).toISOString(), result: { action } });
    run.next_run_at = null;
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
    assert.equal(kind === "split" ? app.db.crm_tasks?.length ?? 0 : app.delivered(), 1, kind);
  }
});

test("a delayed worker cannot replay an earlier action or bypass a newly scheduled wait", async () => {
  let reads = 0;
  let release!: () => void;
  let delayed!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const reached = new Promise<void>(resolve => { delayed = resolve; });
  let racing = false;
  const app = runtime({ beforeQuery: async (table, operation) => {
    if (racing && table === "flows" && operation === "select" && ++reads === 2) { delayed(); await gate; }
  } });
  steps(app, [{ type: "wait", config: { amount: 1, unit: "minutes" } }, flows.blankStep("create_task"),
    { type: "wait", config: { amount: 5, unit: "minutes" } }, flows.blankStep("internal_alert")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0]; run.next_run_at = null;
  racing = true;
  const first = app.exports.processFlowRun(String(run.id));
  const second = app.exports.processFlowRun(String(run.id));
  await reached;
  assert.equal((await first).status, "waiting");
  release();
  await second;
  assert.equal(app.db.crm_tasks.length, 1);
  assert.equal(app.db.internal_notifications?.length ?? 0, 0);
  assert.equal(run.current_step, 3);
});

test("property updates emit segment events once and start downstream segment workflows", async () => {
  const app = runtime();
  const downstream = randomUUID();
  app.db.flows.push({ ...app.db.flows[0], id: downstream, trigger_type: "company_segment_changed", trigger_config: { segment: "Wholesale" } });
  steps(app, [{ type: "update_company", config: { segment: "Wholesale" } }, { type: "update_company", config: { segment: "Wholesale" } }]);
  app.db.flow_steps.push({ ...flows.blankStep("create_task"), flow_id: downstream, position: 0 });
  assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0].reason, "done");
  assert.equal(app.db.crm_tasks?.length ?? 0, 0, "Downstream work is persisted without nesting provider lifetimes");
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  assert.equal(app.db.crm_tasks?.length ?? 0, 1);
});

test("one invalid matching definition does not prevent other workflows from enrolling", async () => {
  const app = runtime();
  const valid = randomUUID();
  app.db.flows.push({ ...app.db.flows[0], id: valid });
  app.db.flow_steps[0].config = { templateId: "missing" };
  app.db.flow_steps.push({ ...flows.blankStep("create_task"), flow_id: valid, position: 0 });
  const result = await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(result.find(row => row.enrolled)?.reason, "done");
  assert.equal(app.db.crm_tasks?.length ?? 0, 1);
});

test("mail synchronization failures block sending until receipt data can be trusted", async () => {
  const options = { projectionError: new Error("cache unavailable") as Error | undefined };
  const app = runtime(options);
  const result = await app.exports.processDueFlowRuns(50, { syncMailbox: true }) as Array<{ phase?: string; status: string }>;
  assert.equal(app.delivered(), 0);
  assert.ok(result.some(row => row.phase === "mailbox_sync" && row.status === "error"));
  options.projectionError = undefined;
  await app.exports.processDueFlowRuns(50, { syncMailbox: true });
  assert.equal(app.delivered(), 1);
});

test("a malformed saved audience cannot block recovery of an unrelated new-lead workflow", async () => {
  const app = runtime();
  const segmentId = randomUUID();
  app.db.company_segments = [{ id: segmentId, rules: { country: ["invalid"] } }];
  app.db.flows.unshift({ ...app.db.flows[0], id: randomUUID(), trigger_type: "company_segment_changed", trigger_config: { segment: "Broken audience", savedSegmentId: segmentId, reentryMode: "no_reentry" } });
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  assert.equal(app.delivered(), 1);
});

test("a no-reply trigger's first wait starts at enrollment, after the trigger delay", async () => {
  const app = runtime();
  app.db.flows[0].trigger_type = "no_reply";
  app.db.flows[0].trigger_config = { amount: 2, unit: "hours" };
  steps(app, [{ type: "wait", config: { amount: 5, unit: "minutes" } }, flows.blankStep("create_task")]);
  const before = Date.now();
  const result = await app.exports.enrollMatchingFlows({ type: "no_reply", contactId: app.contactId, companyId: app.companyId,
    conversationId: "old-unanswered-message", occurredAt: new Date(before - 3 * 3600000).toISOString() });
  assert.equal(result[0].reason, "waiting");
  assert.ok(Date.parse(String(app.db.flow_runs[0].next_run_at)) >= before + 300000, "The configured five-minute wait must not already be overdue");
});

test("near-deadline runs checkpoint and unlock without losing work, then resume on a later tick", async () => {
  const app = runtime();
  steps(app, [{ type: "wait", config: { amount: 1, unit: "minutes" } }, flows.blankStep("create_task"), flows.blankStep("internal_alert")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0]; run.next_run_at = null;
  assert.equal((await app.exports.processFlowRun(String(run.id), { deadline: Date.now() + 1000 })).status, "deferred");
  assert.equal(run.status, "active");
  assert.equal(run.locked_at, null);
  assert.equal(run.current_step, 1);
  assert.equal(app.db.crm_tasks?.length ?? 0, 0);
  run.next_run_at = null;
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180000 });
  assert.equal(run.status, "done");
  assert.equal(app.db.crm_tasks.length, 1);
  assert.equal(app.db.internal_notifications.length, 1);
});

test("scanner saves enrollment without provider work and a later budgeted worker delivers exactly once", async () => {
  const app = runtime();
  assert.equal(await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true }), 1);
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flow_runs[0].status, "active");
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180000 });
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.flow_runs[0].status, "done");
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180000 });
  assert.equal(app.delivered(), 1);
});

test("all 100 ordered action pairs execute like the preview through nested routes and durable waits", async () => {
  let checked = 0;
  for (const first of flows.stepTypes) for (const second of flows.stepTypes) for (const country of ["US", "GB"]) {
    const app = runtime();
    app.db.companies[0].country = country;
    const make = (type: flows.FlowStepType): flows.FlowInput["steps"][number] => {
      if (type === "split") return route({ field: "company_status_is", companyStatus: "qualified" }, [flows.blankStep("create_task")], [flows.blankStep("internal_alert")]);
      const step = flows.blankStep(type);
      if (type === "send_email") step.config = { ...step.config, templateId: "welcome_intro", sendWindow: "anytime" };
      if (type === "wait") step.config = { amount: 1, unit: "minutes" };
      if (type === "update_company") step.config = { companyStatus: "qualified" };
      if (type === "if_condition") step.config = { field: "country_is", value: "US", action: "skip_next", unmatchedAction: "continue" };
      return step;
    };
    const definition = flows.flowInputSchema.parse({ name: "Production combinations", triggerType: "new_lead", triggerConfig: {}, status: "live", steps: [
      route({ field: "country_is", value: "US" }, [route({ field: "company_status_is", companyStatus: "new" }, [make(first), make(second)])], [make(second), make(first)]), flows.blankStep("create_task"),
    ] });
    steps(app, definition.steps);
    const expected = engine.simulateFlow(definition, { customerReplied: false, openedEmail: false, clickedLink: false, category: null, country, segment: "Shopify B2B lead", companyStatus: "new", pipelineStage: null, fitScore: null }).trace
      .filter(entry => entry.status !== "skipped" && !(entry.type === "if_condition" && entry.status === "stopped"))
      .map(entry => engine.flowStepAtPath(definition, entry.stepPath!)!.id);
    const enrollment = await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    assert.ok(run, `${first} -> ${second}: ${JSON.stringify(enrollment)}`);
    let attempts = 0;
    while (run.status === "active" && attempts++ < 10) {
      run.next_run_at = null;
      await app.exports.processFlowRun(String(run.id));
    }
    assert.ok(["done", "cancelled"].includes(String(run.status)), `${first} -> ${second}: ${JSON.stringify(app.db.flow_run_logs)}`);
    const actual = app.db.flow_run_logs.filter(log => log.run_id === run.id && (log.result as Row)?.stepId && (log.result as Row)?.action !== "action_skipped").map(log => (log.result as Row).stepId);
    assert.deepEqual(actual, expected, `${country}: ${first} -> ${second}`);
    assert.equal(new Set(actual).size, actual.length, "No action may execute twice");
    const delivered = app.delivered();
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), delivered, "Terminal runs cannot send again");
    checked++;
  }
  assert.equal(checked, 200);
});

test("five nested splits retain the selected route across waits and produce working tracking links", async () => {
  const app = runtime();
  const email = { ...flows.blankStep("send_email"), id: "nested-email", config: { ...app.db.flow_steps[0].config as flows.JsonConfig, body: "Review https://example.com/catalog", trackClicks: true, trackOpens: true } };
  let nested = route({ field: "country_is", value: "US" }, [email, flows.blankStep("create_task")], [flows.blankStep("stop")]);
  for (let depth = 1; depth < 5; depth++) nested = route({ field: "country_is", value: "US" }, [{ type: "wait", id: randomUUID(), config: { amount: 1, unit: "minutes" } }, nested], [flows.blankStep("stop")]);
  steps(app, [nested, flows.blankStep("internal_alert")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0];
  for (let resume = 0; run.status === "active" && resume < 5; resume++) {
    run.next_run_at = null;
    await app.exports.processFlowRun(String(run.id));
  }
  assert.equal(run.status, "done");
  assert.equal(app.db.crm_tasks.length, 1);
  assert.equal(app.db.internal_notifications.length, 1);
  assert.equal(app.delivered(), 1);
  const html = String(app.deliveries[0].mail.html);
  const token = /href="https:\/\/crm.example.com\/api\/flows\/track\?token=([^"]+)"/.exec(html)?.[1];
  assert.ok(token, html);
  assert.equal(tracking.verifyTracking(token, "test")?.stepId, "nested-email");
  assert.equal(app.db.flow_run_logs.filter(log => (log.result as Row)?.action === "split_evaluated").length, 5);
});

test("all email templates render real content; catalog template uploads and attaches a PDF", async () => {
  for (const templateId of Object.keys(templates.emailTemplates)) {
    const app = runtime();
    Object.assign(app.db.flow_steps[0].config as Row, { templateId });
    assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "done");
    assert.equal(app.deliveries.length, 1);
    assert.match(String(app.deliveries[0].mail.text), /Hi Test/);
    assert.equal((app.deliveries[0].mail.attachments as unknown[]).length, templateId === "send_catalog" ? 1 : 0);
    assert.equal((app.db.mailbox_sent_messages[0].attachments as unknown[]).length, templateId === "send_catalog" ? 1 : 0);
  }
});

test("custom subject, body, preheader and tracking toggles reach the delivered email", async () => {
  for (const enabled of [true, false]) {
    const app = runtime();
    Object.assign(app.db.flow_steps[0].config as Row, { subject: "Hello {{first_name}}", body: "Dear {{first_name}} https://filazoo.com/catalog", preheader: "Preview", trackOpens: enabled, trackClicks: enabled, utmTracking: enabled });
    await app.exports.enrollNewLeadFlows(app.contactId);
    const mail = app.deliveries[0].mail;
    assert.equal(mail.subject, "Hello Test");
    assert.match(String(mail.html), /Preview/);
    assert.equal(String(mail.html).includes("<img"), enabled);
    assert.equal(String(mail.text).includes("/api/flows/track"), enabled);
  }
});

test("template emails, AI replies and email alerts send using their selected personal or team account", async () => {
  for (const type of ["send_email", "ai_auto_reply", "internal_alert"] as const) {
    for (const [choice, expected] of [["default", "personal@example.com"], ["workspace", "sales@example.com"], ["owner", "personal@example.com"], ["personal", "personal@example.com"], ["explicit", "specific@example.com"]]) {
      const app = runtime();
      app.db.workspace_mailboxes.push({ ...app.db.workspace_mailboxes[0], id: "personal", type: "personal", user_id: "owner", email: "personal@example.com", smtpUsername: "personal-login" }, { ...app.db.workspace_mailboxes[0], id: "explicit", is_default: false, email: "specific@example.com", smtpUsername: "team-login" });
      steps(app, [{ type, config: { ...flows.blankStep(type).config, templateId: "welcome_intro", sendWindow: "anytime", mailboxId: choice, channel: "email" } }]);
      await app.exports.enrollNewLeadFlows(app.contactId);
      assert.equal(app.deliveries[0].mailbox.from, expected);
      assert.equal(app.deliveries[0].mailbox.user, choice === "workspace" ? "sales" : choice === "explicit" ? "team-login" : "personal-login");
      if (type !== "internal_alert") assert.equal(app.db.mailbox_sent_messages[0].mailbox_id, choice === "owner" || choice === "default" ? "personal" : choice === "workspace" ? "sender" : choice);
    }
  }
});

test("a draft email is skipped while the workflow's live email and later CRM actions continue", async () => {
  const app = runtime();
  steps(app, [
    { type: "send_email", config: { ...flows.blankStep("send_email").config, emailStatus: "draft" } },
    { type: "send_email", config: { ...flows.blankStep("send_email").config, templateId: "welcome_intro", sendWindow: "anytime", emailStatus: "live" } },
    flows.blankStep("create_task"),
  ]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.db.flows[0].status, "live");
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.crm_tasks.length, 1);
  assert.equal(app.db.flow_runs[0].status, "done");
  assert.match(JSON.stringify(app.db.flow_run_logs), /This email is draft/);
});

test("draft AI replies skip generation and SMTP while later actions continue", async () => {
  const app = runtime();
  steps(app, [{ ...flows.blankStep("ai_auto_reply"), config: { ...flows.blankStep("ai_auto_reply").config, emailStatus: "draft", performanceId: "stable-ai" } }, flows.blankStep("create_task")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.aiCalls.length, 0);
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.crm_tasks.length, 1);
  assert.ok(app.db.flow_run_logs.some(log => (log.result as Row)?.performanceId === "stable-ai" && (log.result as Row)?.action === "email_skipped"));
});

test("AI usage is durably recorded even when generation later fails, and making AI draft during preparation prevents sending", async () => {
  for (const fails of [true, false]) {
    const app: ReturnType<typeof runtime> = runtime({ onAiPrepare: async () => {
      const record = app.aiCalls.at(-1)!.onGeneration as (usage: Row) => Promise<void>;
      await record({ generationId: "gen_attempt", model: "synthetic/model", inputTokens: 10, outputTokens: 2, success: true });
      if (fails) throw new Error("AI Gateway returned an incomplete response.");
      (app.db.flow_steps[0].config as flows.JsonConfig).emailStatus = "draft";
    } });
    steps(app, [{ ...flows.blankStep("ai_auto_reply"), config: { ...flows.blankStep("ai_auto_reply").config, performanceId: "stable-ai" } }]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), 0);
    const usage = app.db.flow_run_logs.find(log => (log.result as Row)?.action === "ai_usage");
    assert.equal((usage!.result as Row).generationId, "gen_attempt");
    assert.equal((usage!.result as Row).performanceId, "stable-ai");
    assert.equal((usage!.result as Row).costUsd, null);
  }
});

test("draft status applies by stable email identity to root and nested queued snapshots", async () => {
  for (const nested of [false, true]) {
    const app = runtime();
    const email = { ...flows.blankStep("send_email"), config: { ...flows.blankStep("send_email").config, templateId: "welcome_intro", emailStatus: "live", performanceId: "stable-email", sendWindow: "anytime" } };
    const next = { ...flows.blankStep("send_email"), config: { ...flows.blankStep("send_email").config, templateId: "helpful_reminder", sendWindow: "anytime", smartSendingHours: 0 } };
    const definitions = [{ ...flows.blankStep("wait"), config: { amount: 1, unit: "minutes" } }, email, next, flows.blankStep("create_task")];
    steps(app, nested ? [route({ field: "customer_replied", negate: true }, definitions)] : definitions);
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    assert.equal(app.delivered(), 0);
    assert.equal(app.db.flows[0].status, "live");
    assert.equal(run.status, "active");
    assert.equal((run.context as flows.JsonConfig).executionState, undefined);
    // Publication can replace the row ID. The logical email identity is stable.
    const savedEmail = engine.allFlowActions(app.db.flow_steps as unknown as flows.FlowStep[]).find(step => step.config.performanceId === "stable-email")!;
    savedEmail.id = randomUUID(); savedEmail.config.emailStatus = "draft";
    run.next_run_at = new Date(Date.now() - 1).toISOString();
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), 1);
    assert.equal(app.db.crm_tasks.length, 1);
    assert.equal(run.status, "done");
  }
});

test("a retired paused status during preparation safely skips the email without SMTP", async () => {
  let reads = 0;
  const app = runtime({ beforeQuery: async (table, operation) => {
    if (table === "flow_steps" && operation === "select" && ++reads === 4) (app.db.flow_steps[0].config as flows.JsonConfig).emailStatus = "paused";
  } });
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flows[0].status, "live");
  assert.equal(app.db.flow_runs[0].status, "done");
  assert.match(JSON.stringify(app.db.flow_run_logs), /email_skipped/);
});

test("current email draft or deletion stops an old queued live snapshot", async () => {
  for (const remove of [false, true]) {
    const app = runtime();
    steps(app, [{ ...flows.blankStep("wait"), config: { amount: 1, unit: "minutes" } }, { type: "send_email", config: { ...flows.blankStep("send_email").config, templateId: "welcome_intro", sendWindow: "anytime" } }, flows.blankStep("create_task")]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    if (remove) app.db.flow_steps.splice(1, 1); else (app.db.flow_steps[1].config as flows.JsonConfig).emailStatus = "draft";
    run.next_run_at = new Date(Date.now() - 1).toISOString();
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), 0);
    assert.equal(app.db.crm_tasks.length, 1);
    assert.equal(run.status, "done");
  }
});

test("unavailable or another user's personal sender never falls back to team email", async () => {
  for (const type of ["send_email", "ai_auto_reply", "internal_alert"] as const) {
    for (const choice of ["owner", "private", "stopped", "removed"]) {
      const app = runtime();
      app.db.workspace_mailboxes.push(
        { ...app.db.workspace_mailboxes[0], id: "private", type: "personal", user_id: "someone-else", email: "private@example.com" },
        { ...app.db.workspace_mailboxes[0], id: "stopped", is_active: false },
      );
      steps(app, [{ type, config: { ...flows.blankStep(type).config, templateId: "welcome_intro", sendWindow: "anytime", mailboxId: choice, channel: "email" } }]);
      await app.exports.enrollNewLeadFlows(app.contactId);
      assert.equal(app.deliveries.length, 0, `${type}: ${choice}`);
      assert.equal(app.db.flow_runs[0].status, "active");
      assert.equal((app.db.flow_runs[0].context as Row).executionState, "blocked");
    }
  }
});

test("all workflow email actions follow changed personal defaults without requiring a default flag", async () => {
  for (const type of ["send_email", "ai_auto_reply", "internal_alert"] as const) {
    for (const stopped of [false, true]) {
      const app = runtime();
      app.db.workspace_mailboxes.push({ ...app.db.workspace_mailboxes[0], id: "mine", type: "personal", user_id: "owner", is_default: false, is_active: !stopped, email: "first@example.com", smtpUsername: "first-login" });
      steps(app, [{ type, config: { ...flows.blankStep(type).config, templateId: "welcome_intro", sendWindow: "anytime", mailboxId: "default", channel: "email" } }]);
      // Change the saved default account before the queued action is executed.
      Object.assign(app.db.workspace_mailboxes[1], { is_default: stopped, email: "changed@example.com", smtpUsername: "changed-login" });
      await app.exports.enrollNewLeadFlows(app.contactId);
      if (stopped) {
        assert.equal(app.deliveries.length, 0);
        assert.equal(app.db.flow_runs[0].status, "active");
      assert.equal((app.db.flow_runs[0].context as Row).executionState, "blocked");
      } else {
        assert.equal(app.deliveries[0].mailbox.from, "changed@example.com");
        assert.equal(app.deliveries[0].mailbox.user, "changed-login");
      }
    }
  }
});

test("thread option preserves reply headers or creates a separate stored conversation", async () => {
  for (const replyInThread of [true, false]) {
    const app = runtime();
    const thread = `company:${app.companyId}:lead:${app.contactId}`;
    app.db.emails = [{ id: "original", contact_id: app.contactId, thread_id: thread, message_id: "<customer@example.com>", direction: "received", created_at: new Date(Date.now() - 1000).toISOString() }];
    (app.db.flow_steps[0].config as Row).replyInThread = replyInThread;
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.deliveries[0].mail.inReplyTo, replyInThread ? "<customer@example.com>" : undefined);
    assert.equal(app.db.mailbox_sent_messages[0].thread_key === thread, replyInThread);
  }
});

test("CRM task assignment, due date, notes, priority, alerts and stop outcomes persist", async () => {
  const app = runtime();
  steps(app, [
    { type: "create_task", config: { assigneeType: "owner", title: "Call", dueInDays: 2, priority: "high", notes: "Customer requested contact" } },
    { type: "create_task", config: { assigneeType: "user", assigneeId: "specific-user", title: "Review", dueInDays: 0, priority: "low" } },
    { type: "internal_alert", config: { userId: "owner", message: "Owner alert", channel: "in_app", includeThreadLink: true } },
    { type: "internal_alert", config: { userId: "specific-user", message: "Email alert", channel: "email", includeThreadLink: false } },
    { type: "stop", config: { reason: "Handed to sales", outcome: "cancelled" } },
    { type: "create_task", config: { assigneeType: "owner", title: "Must not run", dueInDays: 0 } },
  ]);
  const before = Date.now();
  assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "cancelled");
  assert.equal(app.db.crm_tasks.length, 2);
  assert.equal(app.db.crm_tasks[0].assigned_to, "sales-owner");
  assert.equal(app.db.crm_tasks[0].priority, "high");
  assert.equal(app.db.crm_tasks[0].notes, "Customer requested contact");
  assert.ok(Date.parse(String(app.db.crm_tasks[0].due_at)) >= before + 2 * 86400_000);
  assert.equal(app.db.crm_tasks[1].assigned_to, "specific-user");
  assert.equal(app.db.internal_notifications.length, 2);
  assert.equal(app.db.internal_notifications[0].user_id, "sales-owner");
  assert.equal(app.db.internal_notifications[1].include_thread_link, false);
  assert.equal(app.deliveries[0].mail.to, "specific-user@example.com");
  assert.equal(app.deliveries[0].mail.text, "Email alert");
});

test("category actions trigger matching category flows and subsequent conditions read the saved value", async () => {
  const app = runtime();
  const categoryFlowId = randomUUID();
  app.db.flows.push({ ...app.db.flows[0], id: categoryFlowId, trigger_type: "category_changed", trigger_config: { category: "Interested" } });
  steps(app, [
    { type: "change_category", config: { category: "Interested", reason: "Good fit" } },
    { type: "if_condition", config: { field: "category_is", category: "Interested", action: "continue", unmatchedAction: "stop_flow" } },
    { type: "create_task", config: { assigneeType: "owner", title: "Original flow", dueInDays: 0 } },
  ]);
  app.db.flow_steps.push({ id: randomUUID(), flow_id: categoryFlowId, position: 0, type: "create_task", config: { assigneeType: "owner", title: "Category flow", dueInDays: 0 } });
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.db.email_inbox_state[0].category, "Interested");
  assert.equal(app.db.crm_tasks.length, 1);
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  assert.equal(app.db.crm_tasks.length, 2);
  assert.ok(app.db.crm_tasks.some(task => task.title === "Category flow"));
});

test("all conditions honor both branches and continue, skip or stop", async () => {
  for (const field of ["customer_replied", "category_is", "opened_email", "clicked_link"]) for (const matched of [true, false]) for (const action of ["continue", "skip_next", "stop_flow"]) {
    const app = runtime();
    steps(app, [
      { type: "wait", config: { amount: 1, unit: "minutes" } },
      { type: "if_condition", config: { field, category: "Interested", action: matched ? action : "continue", unmatchedAction: matched ? "continue" : action, lookbackDays: 7 } },
      { type: "create_task", config: { assigneeType: "owner", title: "Branch task", dueInDays: 0 } },
      { type: "stop", config: { outcome: "completed" } },
    ]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    if (matched && field === "customer_replied") app.db.emails = [{ contact_id: app.contactId, direction: "received", created_at: new Date(Date.now() + 1).toISOString() }];
    if (matched && field === "category_is") app.db.email_inbox_state = [{ user_id: "owner", message_key: run.conversation_id, category: "Interested" }];
    if (matched && ["opened_email", "clicked_link"].includes(field)) app.db.flow_run_logs.push({ run_id: run.id, created_at: new Date().toISOString(), result: { action: field === "opened_email" ? "email_opened" : "link_clicked" } });
    run.next_run_at = new Date(Date.now() - 1).toISOString();
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.db.crm_tasks?.length ?? 0, action === "continue" ? 1 : 0, `${field}: ${matched}, ${action}`);
    const branch = app.db.flow_run_logs.find(log => (log.result as Row)?.action === "condition_evaluated");
    assert.equal((branch?.result as Row).matched, matched, field);
  }
});

test("business-hours email steps defer and then resume without rerunning earlier actions", async () => {
  const resumeAt = new Date(Date.now() + 3600_000);
  const app = runtime({ businessWindow: resumeAt });
  (app.db.flow_steps[0].config as Row).sendWindow = "business_hours";
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flow_runs[0].next_run_at, resumeAt.toISOString());
  assert.equal(app.db.flow_runs[0].locked_at, null);
});

test("paused waits preserve the enrolled definition across edits and resume with it", async () => {
  const app = runtime();
  steps(app, [{ type: "wait", config: { amount: 1, unit: "hours" } }, { type: "create_task", config: { assigneeType: "owner", title: "Original task", dueInDays: 0 } }]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0]; run.next_run_at = new Date(Date.now() - 1).toISOString();
  steps(app, [{ type: "stop", config: { reason: "New definition" } }]);
  app.db.flows[0].status = "paused";
  assert.equal((await app.exports.processFlowRun(String(run.id))).status, "paused");
  assert.equal(app.db.crm_tasks?.length ?? 0, 0);
  app.db.flows[0].status = "live";
  assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
  assert.equal(app.db.crm_tasks[0].title, "Original task");
});

test("no-reply triggers accept upstream automation but avoid their own follow-up loop", async () => {
  for (const source of ["manual", "other-flow", "same-flow"]) {
    const app = runtime();
    Object.assign(app.db.flows[0], { trigger_type: "no_reply", trigger_config: { amount: 1, unit: "hours" } });
    steps(app, [{ type: "stop", config: { outcome: "completed" } }]);
    app.db.emails = [{ id: "outbound", contact_id: app.contactId, direction: "sent", status: "sent", message_id: "<outbound@example.com>", thread_id: "thread", sent_at: new Date(Date.now() - 2 * 3600_000).toISOString() }];
    if (source !== "manual") {
      app.db.flow_runs = [{ id: "source-run", flow_id: source === "same-flow" ? app.flowId : "other-flow", status: "done" }];
      app.db.flow_run_logs = [{ run_id: "source-run", result: { action: "email_sent", messageId: "<outbound@example.com>" } }];
    }
    assert.equal(await app.exports.scanTimeBasedFlowTriggers(app.flowId), source === "same-flow" ? 0 : 1);
    assert.equal(await app.exports.scanTimeBasedFlowTriggers(app.flowId), 0);
  }
});

test("both real source lists enroll immediately and scanner recovery cannot duplicate membership", async () => {
  for (const [source, listId] of [["shopify_b2b_form", "Shopify B2B leads"], ["meta_lead_ads", "Meta ad leads"]]) {
    const app = runtime();
    app.db.contacts[0].consent_source = source;
    Object.assign(app.db.flows[0], { trigger_type: "lead_added_to_list", trigger_config: { listId } });
    assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "done");
    assert.equal(app.delivered(), 1);
    assert.equal(await app.exports.scanTimeBasedFlowTriggers(app.flowId), 0);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), 1);
  }
});

test("segment events respect every company filter", async () => {
  for (const type of ["company_segment_changed"] as const) {
    const app = runtime();
    const config = { segment: "Shopify B2B lead", country: "US", companyStatus: "new", minFitScore: 7, ...(type === "pipeline_stage_changed" ? { stage: "new" } : {}) };
    Object.assign(app.db.flows[0], { trigger_type: type, trigger_config: config });
    app.db.company_profiles = [{ company_id: app.companyId, fit_score: 8 }];
    const event = { type, contactId: app.contactId, companyId: app.companyId, conversationId: "company-change", segment: "Shopify B2B lead", stage: "new" };
    assert.equal((await app.exports.enrollMatchingFlows(event))[0]?.reason, "done");
    for (const mismatch of [{ country: "GB" }, { segment: "Reseller" }, { companyStatus: "customer" }, { minFitScore: 10 }]) {
      app.db.flows[0].trigger_config = { ...config, ...mismatch };
      assert.equal((await app.exports.enrollMatchingFlows(event))[0]?.enrolled, false);
    }
    assert.equal(app.delivered(), 1);
  }
});

test("stop-on-reply cancels templates only when enabled", async () => {
  for (const stopOnReply of [true, false]) {
    const app = runtime();
    const email = app.db.flow_steps[0];
    steps(app, [{ type: "wait", config: { amount: 1, unit: "minutes" } }, { type: "send_email", config: { ...(email.config as flows.JsonConfig), stopOnReply } }]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    app.db.emails = [{ contact_id: app.contactId, direction: "received", created_at: new Date(Date.now() + 1).toISOString() }];
    run.next_run_at = new Date(Date.now() - 1).toISOString();
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, stopOnReply ? "cancelled" : "done");
    assert.equal(app.delivered(), stopOnReply ? 0 : 1);
  }
});

test("concurrent production ticks claim a due email step once", async () => {
  const app = runtime();
  const email = app.db.flow_steps[0];
  steps(app, [{ type: "wait", config: { amount: 1, unit: "minutes" } }, { type: "send_email", config: email.config as flows.JsonConfig }]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0]; run.next_run_at = new Date(Date.now() - 1).toISOString();
  await Promise.all([app.exports.processFlowRun(String(run.id)), app.exports.processFlowRun(String(run.id))]);
  assert.equal(app.delivered(), 1);
});

test("one broken run cannot block other due flows", async () => {
  const app = runtime();
  steps(app, [{ type: "stop", config: {} }]);
  app.db.flow_runs = [
    { id: "broken", flow_id: "missing-flow", contact_id: app.contactId, status: "active", current_step: 0, next_run_at: null, conversation_id: "broken" },
    { id: "good", flow_id: app.flowId, contact_id: app.contactId, company_id: app.companyId, status: "active", current_step: 0, started_at: new Date().toISOString(), next_run_at: null, event_key: `new_lead:${app.contactId}`, conversation_id: "good" },
  ];
  const results = await app.exports.processDueFlowRuns(50, { syncMailbox: false }) as Array<{ runId: string; status: string }>;
  assert.equal(results.some(result => result.runId === "broken"), false, "The live-flow join excludes orphaned or paused runs.");
  assert.equal(results.find(result => result.runId === "good")?.status, "done");
});

test("old contacts, drafts, paused flows, and unmatched profile filters do not send", async () => {
  for (const change of [
    { status: "draft" }, { status: "paused" },
    { lead_enrollment_started_at: new Date(Date.now() + 60_000).toISOString() },
    { lead_enrollment_started_at: null }, { trigger_config: { segment: "Reseller" } },
  ]) {
    const app = runtime();
    Object.assign(app.db.flows[0], change);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), 0);
    assert.equal(app.db.flow_runs?.length ?? 0, 0);
  }
});

test("a new lead begins its configured wait immediately", async () => {
  const app = runtime();
  app.db.flow_steps = [{ id: randomUUID(), flow_id: app.flowId, position: 0, type: "wait", config: { amount: 5, unit: "minutes" } }, ...app.db.flow_steps.map((step) => ({ ...step, position: 1 }))];
  const before = Date.now();
  assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "waiting");
  assert.ok(Date.parse(String(app.db.flow_runs[0].next_run_at)) >= before + 299_000);
  assert.equal(app.delivered(), 0);
});

test("unverified, unsubscribed, and suppressed contacts record the delivery blocker", async () => {
  for (const reason of ["Address is not verified", "Contact unsubscribed", "Address is on the suppression list"]) {
    const app = runtime();
    if (reason === "Address is not verified") app.db.contacts[0].verification_status = "unverified";
    if (reason === "Contact unsubscribed") app.db.contacts[0].unsubscribed = true;
    if (reason === "Address is on the suppression list") app.db.suppression = [{ email: "lead@example.com" }];
    assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, reason === "Address is not verified" ? "retrying" : "done");
    assert.ok(app.db.flow_run_logs.some((log) => String((log.result as Row)?.reason).includes(reason)));
    assert.equal(app.delivered(), 0);
    if (reason === "Address is not verified") {
      app.db.contacts[0].verification_status = "valid";
      app.db.flow_runs[0].next_run_at = new Date(Date.now() - 1).toISOString();
      await app.exports.processFlowRun(String(app.db.flow_runs[0].id));
      assert.equal(app.delivered(), 1, "Correcting verification recovers the same saved action");
      assert.equal(app.db.flow_runs.length, 1);
    }
  }
});

test("dry-run mode records the email without SMTP delivery", async () => {
  const app = runtime();
  app.env.dryRun = true;
  assert.equal((await app.exports.enrollNewLeadFlows(app.contactId))[0]?.reason, "done");
  assert.ok(app.db.flow_run_logs.some((log) => (log.result as Row)?.action === "email_dry_run"));
  assert.equal(app.delivered(), 0);
});

test("website and Meta inquiries send after the wait without changing verification status", async () => {
  for (const source of ["shopify_b2b_form", "shopify_b2b_form_opt_in", "meta_lead_ads"]) {
    const app = runtime();
    Object.assign(app.db.contacts[0], { consent_source: source, verification_status: "unverified" });
    app.db.flow_steps = [{ id: randomUUID(), flow_id: app.flowId, position: 0, type: "wait", config: { amount: 2, unit: "minutes" } }, ...app.db.flow_steps.map((step) => ({ ...step, position: 1 }))];
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    assert.equal(app.delivered(), 0);
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, "active");
    assert.equal(app.delivered(), 0);
    run.next_run_at = new Date(Date.now() - 1).toISOString();
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
    assert.equal(app.delivered(), 1);
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), 1);
    assert.equal(app.db.contacts[0].verification_status, "unverified");
  }
});

test("received inquiries can be answered; risky and invalid form addresses stay blocked", async () => {
  const app = runtime();
  app.db.contacts[0].verification_status = "unverified";
  Object.assign(app.db.flows[0], { trigger_type: "email_received", email_enrollment_started_at: new Date(Date.now() - 60_000).toISOString() });
  const receivedAt = new Date().toISOString();
  app.db.emails = [{ id: randomUUID(), contact_id: app.contactId, direction: "received", created_at: receivedAt }];
  assert.equal((await app.exports.enrollMatchingFlows({ type: "email_received", contactId: app.contactId, conversationId: "inbound-thread", occurredAt: receivedAt }))[0]?.reason, "done");
  assert.equal(app.delivered(), 1);
  for (const status of ["invalid", "risky"]) {
    const blocked = runtime();
    Object.assign(blocked.db.contacts[0], { verification_status: status, consent_source: "shopify_b2b_form" });
    assert.equal((await blocked.exports.enrollNewLeadFlows(blocked.contactId))[0]?.reason, "done");
    assert.equal(blocked.delivered(), 0);
  }
});

test("email activation excludes historical mail and paused flows", async () => {
  for (const change of [{}, { status: "paused" }]) {
    const app = runtime();
    Object.assign(app.db.flows[0], { trigger_type: "email_received", email_enrollment_started_at: new Date().toISOString(), ...change });
    await app.exports.enrollMatchingFlows({ type: "email_received", contactId: app.contactId, conversationId: "old-thread", occurredAt: new Date(Date.now() - 3600_000).toISOString() });
    assert.equal(app.delivered(), 0);
    assert.equal(app.db.flow_runs?.length ?? 0, 0);
  }
});

test("minute resume worker recovers a website lead, waits, then sends once without IMAP", async () => {
  const app = runtime();
  Object.assign(app.db.contacts[0], { consent_source: "shopify_b2b_form", verification_status: "unverified" });
  app.db.flow_steps = [{ id: randomUUID(), flow_id: app.flowId, position: 0, type: "wait", config: { amount: 2, unit: "minutes" } }, ...app.db.flow_steps.map((step) => ({ ...step, position: 1 }))];
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flow_runs[0].current_step, 1);
  assert.equal(Date.parse(String(app.db.flow_runs[0].next_run_at)) - Date.parse(String(app.db.contacts[0].created_at)), 120_000);
  app.db.flow_runs[0].next_run_at = new Date(Date.now() - 1).toISOString();
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.flow_runs.length, 1);
});

test("minute worker enrolls a new received email and skips historical messages and retries", async () => {
  const app = runtime();
  Object.assign(app.db.flows[0], { trigger_type: "email_received", email_enrollment_started_at: new Date(Date.now() - 60_000).toISOString() });
  app.db.contacts[0].verification_status = "unverified";
  app.db.emails = [
    { id: "old", contact_id: app.contactId, direction: "received", thread_id: "old", created_at: new Date(Date.now() - 3600_000).toISOString() },
    { id: "new", contact_id: app.contactId, direction: "received", thread_id: "new", created_at: new Date().toISOString() },
  ];
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  await app.exports.processDueFlowRuns(50, { syncMailbox: false });
  assert.equal(app.db.flow_runs.length, 1);
  assert.equal(app.db.flow_runs[0].event_key, "email_received:new");
  assert.equal(app.delivered(), 1);
});

test("budgeted trigger scans rotate so an earlier expensive segment cannot starve a later workflow", async (t) => {
  let now = 60_000; // The second workflow gets the first slot on this minute.
  t.mock.method(Date, "now", () => now);
  const app = runtime({ beforeQuery: async (table) => { if (table === "company_segments") now += 1000; } });
  const mailFlowId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  Object.assign(app.db.flows[0], { id: mailFlowId });
  app.db.flow_steps[0].flow_id = mailFlowId;
  const segmentId = randomUUID();
  app.db.flows.unshift({ id: "00000000-0000-4000-8000-000000000001", user_id: "owner", status: "live", trigger_type: "company_segment_changed", trigger_config: { savedSegmentId: segmentId } });
  app.db.company_segments = [{ id: segmentId, rules: { match: "all", rules: [] } }];
  app.db.emails = [{ id: "new", contact_id: app.contactId, direction: "received", thread_id: "new", created_at: new Date().toISOString() }];
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deadline: now + 500, deferExecution: true });
  assert.equal(app.db.flow_runs.length, 1);
  assert.equal(app.db.flow_runs[0].flow_id, mailFlowId);
  assert.equal(app.delivered(), 0);
});

test("receipt enrollment runs before historical segment work even when rotation starts at that segment", async (t) => {
  let now = 120_000;
  t.mock.method(Date, "now", () => now);
  const app = runtime({ beforeQuery: async (table) => { if (table === "company_segments") now += 1000; } });
  const mailFlowId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  Object.assign(app.db.flows[0], { id: mailFlowId, trigger_type: "email_received", email_enrollment_started_at: new Date(0).toISOString() });
  app.db.flow_steps[0].flow_id = mailFlowId;
  app.db.flows.unshift({ id: "00000000-0000-4000-8000-000000000001", user_id: "owner", status: "live", trigger_type: "company_segment_changed", trigger_config: { savedSegmentId: randomUUID() } });
  app.db.emails = [{ id: "new", contact_id: app.contactId, direction: "received", thread_id: "new", created_at: new Date().toISOString() }];
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deadline: now + 500, deferExecution: true });
  assert.equal(app.db.flow_runs.length, 1);
  assert.equal(app.db.flow_runs[0].flow_id, mailFlowId);
  assert.equal(app.delivered(), 0);
});

test("a workspace time slice below two minutes still executes due work within the invocation deadline", async () => {
  const app = runtime();
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 90_000, actionDeadline: Date.now() + 240_000 } as Parameters<typeof app.exports.processDueFlowRuns>[1]);
  assert.equal(app.delivered(), 1, "Two workspaces must not make every due email skip execution.");
  assert.equal(app.db.flow_runs[0].status, "done");
});

test("AI auth and quota errors checkpoint the email action before SMTP and recover without repeating tasks", async () => {
  for (const message of ["AI Gateway authentication failed. Refresh the development token or configure a valid AI Gateway API key.", "AI Gateway is busy or its rate limit was reached."]) {
    const app = runtime({ aiReplyError: new Error(message) });
    steps(app, [flows.blankStep("create_task"), flows.blankStep("ai_auto_reply")]);
    const enrolled = await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    assert.equal(enrolled[0].reason, "retrying");
    assert.equal(run.status, "active");
    assert.equal(run.current_step, 1);
    assert.equal(run.locked_at, null);
    assert.ok(Date.parse(String(run.next_run_at)) > Date.now());
    assert.equal(app.delivered(), 0);
    assert.equal(app.db.crm_tasks.length, 1);
    assert.ok(["retry_scheduled", "action_blocked"].includes(String((app.db.flow_run_logs.at(-1)?.result as Row).action)));
    app.failures.ai = undefined;
    run.next_run_at = null;
    assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
    assert.equal(app.delivered(), 1);
    assert.equal(app.db.crm_tasks.length, 1);
    await app.exports.processFlowRun(String(run.id));
    assert.equal(app.delivered(), 1);
  }
});

test("persistent provider failures stay blocked with backoff rather than losing the customer journey", async () => {
  const app = runtime({ aiReplyError: new Error("AI Gateway is busy or its rate limit was reached.") });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0];
  for (let i = 0; i < 5; i++) { run.next_run_at = null; await app.exports.processFlowRun(String(run.id)); }
  assert.equal(run.status, "active");
  assert.equal((run.context as Row).executionState, "blocked");
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flow_run_logs.filter(log => (log.result as Row)?.action === "retry_scheduled").length, 5);
});

test("SMTP submission uncertainty is terminal and never enters AI preparation retries", async () => {
  const app = runtime({ smtpError: Object.assign(new Error("Timeout after DATA submission"), { command: "DATA", code: "ETIMEDOUT" }) });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0];
  assert.equal(run.status, "failed");
  assert.equal(run.next_run_at, null);
  assert.equal(app.db.flow_run_logs.some(log => (log.result as Row)?.action === "retry_scheduled"), false);
  assert.match(String(app.db.flow_run_logs.at(-1)?.error), /DATA/);
});

test("plain database errors retain their diagnostic message instead of an unhelpful generic failure", async () => {
  const app = runtime({ aiReplyError: { message: "Product query failed: permission denied", code: "42501" } });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0];
  assert.equal(run.status, "failed");
  assert.equal(app.db.flow_run_logs.at(-1)?.error, "Product query failed: permission denied");
});

test("daily send capacity defers an email until the next UTC day instead of failing the customer journey", async () => {
  const app = runtime();
  app.env.DAILY_SEND_LIMIT = 1;
  app.db.mailbox_sent_messages = [{ id: "already-sent", user_id: "owner", sent_at: new Date().toISOString() }];
  await app.exports.enrollNewLeadFlows(app.contactId);
  const run = app.db.flow_runs[0];
  assert.equal(run.status, "active");
  assert.equal(run.current_step, 0);
  assert.equal(app.delivered(), 0);
  const tomorrow = new Date(); tomorrow.setUTCHours(0, 0, 0, 0); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  assert.ok(Math.abs(Date.parse(String(run.next_run_at)) - tomorrow.getTime()) < 1000);
  app.db.mailbox_sent_messages = [];
  run.next_run_at = null;
  assert.equal((await app.exports.processFlowRun(String(run.id))).status, "done");
  assert.equal(app.delivered(), 1);
});

test("CRM action replay after a lost cursor update cannot duplicate tasks, alerts or timeline entries", async () => {
  for (const type of ["create_task", "internal_alert", "update_company"] as const) {
    const app = runtime();
    const step = flows.blankStep(type);
    if (type === "update_company") step.config = { companyStatus: "qualified" };
    steps(app, [step]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    const run = app.db.flow_runs[0];
    const table = type === "create_task" ? "crm_tasks" : type === "internal_alert" ? "internal_notifications" : "events";
    assert.equal(app.db[table].length, 1);
    Object.assign(run, { status: "active", current_step: 0, locked_at: null, next_run_at: null });
    await app.exports.processFlowRun(String(run.id));
    assert.equal(run.status, "done");
    assert.equal(app.db[table].length, 1, type);
  }
});

test("missing contacts wait and automatically resume only when a single recipient is available", async () => {
  const app = runtime();
  Object.assign(app.db.flows[0], { trigger_type: "company_segment_changed", trigger_config: { segment: "Shopify B2B lead", segmentAudience: true, reentryMode: "no_reentry" } });
  app.db.companies[0].contacts = [];
  app.db.contacts = [];
  await app.exports.scanTimeBasedFlowTriggers();
  const run = app.db.flow_runs[0];
  assert.equal(run.status, "active");
  assert.equal((run.context as Row).executionState, "blocked");
  assert.equal(app.delivered(), 0);
  app.db.contacts.push({ id: app.contactId, company_id: app.companyId, email: "new@example.com", name: "New contact", verification_status: "valid", unsubscribed: false });
  run.next_run_at = null;
  await app.exports.processFlowRun(String(run.id));
  assert.equal(run.status, "done");
  assert.equal(run.contact_id, app.contactId);
  assert.equal(app.delivered(), 1);
});

test("paused runs cannot starve a live workflow's due batch", async () => {
  const app = runtime();
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  app.db.flows.push({ ...app.db.flows[0], id: "paused-flow", status: "paused" });
  app.db.flow_runs.unshift({ ...app.db.flow_runs[0], id: "paused-run", flow_id: "paused-flow", next_run_at: new Date(0).toISOString() });
  await app.exports.processDueFlowRuns(1, { syncMailbox: false, budgetMs: 180_000 });
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.flow_runs.find(run => run.id === "paused-run")?.status, "active");
});

test("interrupted preparation resumes while a possibly submitted email is held for review", async () => {
  for (const phase of ["preparing", "submitting"]) {
    const app = runtime();
    await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
    const run = app.db.flow_runs[0];
    run.locked_at = new Date(Date.now() - 20 * 60_000).toISOString();
    run.context = { ...(run.context as Row), executionCheckpoint: { phase, stepId: app.db.flow_steps[0].id } };
    await app.exports.processDueFlowRuns(50, { syncMailbox: false, budgetMs: 180_000 });
    assert.equal(app.delivered(), phase === "preparing" ? 1 : 0);
    assert.equal(run.status, phase === "preparing" ? "done" : "failed");
  }
});

test("pause, unsubscribe, suppression and teammate replies during AI preparation prevent submission", async () => {
  for (const change of ["pause", "unsubscribe", "suppress", "teammate"]) {
    const app = runtime({ onAiPrepare: async () => {
      if (change === "pause") app.db.flows[0].status = "paused";
      if (change === "unsubscribe") app.db.contacts[0].unsubscribed = true;
      if (change === "suppress") app.db.suppression = [{ email: "lead@example.com" }];
      if (change === "teammate") app.db.mailbox_sent_messages.push({ user_id: "another-teammate", to_email: "lead@example.com", status: "sent", message_id: "manual@test", sent_at: new Date(Date.now() + 1).toISOString() });
    } });
    steps(app, [flows.blankStep("ai_auto_reply")]);
    await app.exports.enrollNewLeadFlows(app.contactId);
    assert.equal(app.delivered(), 0, change);
    assert.equal(app.db.flow_runs[0].status, change === "pause" ? "active" : "cancelled", change);
  }
});

test("a reply arriving after a no-reply branch but during AI preparation stops the reminder", async () => {
  const app = runtime({ onAiPrepare: async () => {
    app.db.emails.push({ id: randomUUID(), message_id: "new-reply@test", contact_id: app.contactId, direction: "received", owner_id: "owner", created_at: new Date(Date.now() + 5).toISOString(), thread_id: `company:${app.companyId}` });
  } });
  steps(app, [{ type: "if_condition", config: { field: "customer_replied", action: "stop_flow", unmatchedAction: "continue" } }, flows.blankStep("ai_auto_reply")]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  assert.equal(app.db.flow_runs[0].status, "cancelled");
});

test("a newer inquiry during generation queues regeneration instead of submitting a stale answer", async () => {
  const app = runtime({ onAiPrepare: async () => {
    app.db.emails.push({ id: randomUUID(), message_id: "new-message@test", contact_id: app.contactId, direction: "received", created_at: new Date(Date.now() + 5).toISOString(), thread_id: `company:${app.companyId}` });
  } });
  steps(app, [flows.blankStep("ai_auto_reply")]);
  const result = await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  assert.equal(result[0].reason, "retrying");
});

test("legacy assigned-salesperson workflows cannot send from another member's mailbox", async () => {
  const app = runtime();
  const original = app.db.workspace_mailboxes[0];
  app.db.workspace_mailboxes.push({ ...original, id: randomUUID(), type: "personal", user_id: "sales-owner", email: "sales-owner@example.com" });
  steps(app, [{ type: "ai_auto_reply", config: { ...flows.blankStep("ai_auto_reply").config, mailboxId: "assigned_owner" } }]);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 0);
  assert.equal(app.aiCalls.length, 0);
  assert.match(JSON.stringify(app.db.flow_run_logs), /Assigned-salesperson sending is no longer available/);
});

test("workflow save authorization allows only the actor's own or shared senders, including admin edits", async () => {
  const app = runtime();
  const team = app.db.workspace_mailboxes[0];
  app.db.workspace_mailboxes.push(
    { ...team, id: "own-personal", type: "personal", user_id: "owner", email: "owner@example.com" },
    { ...team, id: "other-personal", type: "personal", user_id: "sales-owner", email: "sales-owner@example.com" },
  );
  for (const type of ["send_email", "ai_auto_reply", "internal_alert"] as const) {
    const action = flows.blankStep(type);
    if (type === "send_email") action.config.templateId = "welcome_intro";
    if (type === "internal_alert") action.config.channel = "email";
    const input = { ...flows.defaultFlowInput, steps: [action] };
    for (const choice of ["sender", "own-personal", "default", "owner", "workspace"]) {
      action.config.mailboxId = choice;
      await app.exports.validateFlowSenderAccess("owner", input);
      assert.ok(await app.exports.getFlowTestMailbox("owner", choice));
    }
    for (const choice of ["other-personal", "assigned_owner"]) {
      action.config.mailboxId = choice;
      await assert.rejects(() => app.exports.validateFlowSenderAccess("owner", input), /Other members' personal email/);
      assert.equal(await app.exports.getFlowTestMailbox("owner", choice), null);
      await assert.rejects(() => app.exports.validateFlowResources("owner", input), /sending email account/);
    }
    for (const choice of ["other-personal", "default", "owner", "own-personal"]) {
      action.config.mailboxId = choice;
      await assert.rejects(() => app.exports.validateFlowSenderAccess("owner", input, "sales-owner"), /Other members' personal email/);
    }
    action.config.mailboxId = "sender";
    await app.exports.validateFlowSenderAccess("owner", input, "sales-owner");
  }
  assert.equal(app.delivered(), 0);
});

test("saving checks nested sender permissions while allowing disconnected default drafts", async () => {
  const app = runtime();
  app.db.workspace_mailboxes = [];
  await app.exports.validateFlowSenderAccess("owner", flows.defaultFlowInput);
  const split = flows.blankStep("split");
  (split.config.paths as unknown as Array<{ steps: flows.FlowStep[] }>)[0].steps = [{ ...flows.blankStep("ai_auto_reply"), config: { mailboxId: "assigned_owner" } }];
  await assert.rejects(() => app.exports.validateFlowSenderAccess("owner", { ...flows.defaultFlowInput, steps: [split] }), /Other members' personal email/);
});

test("concurrent new-lead workflows can submit only one initial response", async () => {
  const app = runtime();
  const second = randomUUID();
  app.db.flows.push({ ...app.db.flows[0], id: second });
  app.db.flow_steps.push({ ...app.db.flow_steps[0], id: randomUUID(), flow_id: second });
  await app.exports.scanTimeBasedFlowTriggers(undefined, undefined, { deferExecution: true });
  assert.equal(app.db.flow_runs.length, 2);
  await Promise.all(app.db.flow_runs.map(run => app.exports.processFlowRun(String(run.id))));
  assert.equal(app.delivered(), 1);
});

test("two workflows matching one receipt can submit only one response", async () => {
  const app = runtime();
  const occurredAt = new Date().toISOString(), mailboxId = randomUUID();
  Object.assign(app.db.flows[0], { trigger_type: "email_received", email_enrollment_started_at: new Date(Date.now() - 60_000).toISOString() });
  const second = randomUUID();
  app.db.flows.push({ ...app.db.flows[0], id: second });
  app.db.flow_steps.push({ ...app.db.flow_steps[0], id: randomUUID(), flow_id: second });
  app.db.emails = [{ id: randomUUID(), message_id: "shared-receipt@test", contact_id: app.contactId, direction: "received", thread_id: "thread", created_at: occurredAt, mailbox_id: mailboxId }];
  await app.exports.enrollMatchingFlows({ type: "email_received", contactId: app.contactId, companyId: app.companyId, conversationId: "thread", occurredAt, mailboxId });
  assert.equal(app.delivered(), 1);
  assert.equal(app.db.flow_runs.length, 2);
});

test("activation refuses a sender or AI identity that fails real connection checks", async () => {
  for (const kind of ["smtp", "ai"]) {
    const app = runtime({ ...(kind === "smtp" ? { smtpError: new Error("SMTP authentication failed") } : { aiReplyError: new Error("AI Gateway authentication failed") }) });
    const step = flows.blankStep("ai_auto_reply");
    step.config.attachCatalog = false;
    const input = flows.flowInputSchema.parse({ name: "Activation probe", triggerType: "new_lead", triggerConfig: {}, status: "live", steps: [step] });
    await assert.rejects(() => app.exports.validateFlowResources("owner", input), /authentication failed/);
    assert.equal(app.delivered(), 0);
  }
});

test("test-mode servers cannot label email workflows Live, including nested actions and email alerts", async () => {
  const app = runtime();
  app.env.dryRun = true;
  Object.assign(app.env, { flowDryRun: true });
  for (const type of ["send_email", "ai_auto_reply", "internal_alert", "split"] as const) {
    const action = flows.blankStep(type);
    if (type === "send_email") action.config.templateId = "welcome_intro";
    if (type === "internal_alert") action.config.channel = "email";
    if (type === "split") (action.config.paths as unknown as Array<{ steps: flows.FlowInput["steps"] }>)[0].steps = [flows.blankStep("ai_auto_reply")];
    const input = flows.flowInputSchema.parse({ name: "Activation check", triggerType: "new_lead", triggerConfig: {}, status: "live", steps: [action] });
    await assert.rejects(() => app.exports.validateFlowResources("owner", input), /Email delivery is temporarily unavailable/);
  }
  const crmOnly = flows.flowInputSchema.parse({ name: "CRM task", triggerType: "new_lead", triggerConfig: {}, status: "live", steps: [flows.blankStep("create_task")] });
  await app.exports.validateFlowResources("owner", crmOnly);
  assert.equal(app.delivered(), 0);
});

test("a configured real-sending workflow activates and submits email through the existing sender", async () => {
  const app = runtime();
  app.env.dryRun = true;
  Object.assign(app.env, { flowDryRun: false });
  const action = flows.blankStep("send_email");
  action.config.templateId = "welcome_intro";
  action.config.sendWindow = "anytime";
  const input = flows.flowInputSchema.parse({ name: "Real workflow", triggerType: "new_lead", triggerConfig: {}, status: "live", steps: [action] });
  await app.exports.validateFlowResources("owner", input);
  steps(app, input.steps);
  await app.exports.enrollNewLeadFlows(app.contactId);
  assert.equal(app.delivered(), 1);
  assert.equal(app.env.dryRun, true, "Enabling workflows does not change other automation modes");
  assert.ok(app.db.flow_run_logs.some(row => (row.result as Row)?.action === "email_sent"));
  assert.ok(!app.db.flow_run_logs.some(row => (row.result as Row)?.action === "email_dry_run"));
});
