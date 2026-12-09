import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { assertAiFeature, defaultAiPolicy, type AiFeature, type AiPolicy } from "../lib/ai-policy.ts";
import * as assistant from "../lib/ai/workspace-assistant.ts";
import * as ownerReport from "../lib/ai/owner-home-report-content.ts";
import * as bdReport from "../lib/ai/bd-home-report-content.ts";
import { ownerHomeReportSchema } from "../lib/ai/owner-home-report.ts";
import * as assistantIntent from "../lib/ai/assistant-intent.ts";
import * as chatHistory from "../lib/ai/chat-history.ts";
import * as crmTools from "../lib/ai/crm-tools.ts";
import * as customerIntelligence from "../lib/ai/customer-intelligence.ts";
import * as imageInput from "../lib/ai/image-input.ts";
import * as invoiceReadiness from "../lib/ai/invoice-readiness.ts";
import { backgroundTurnRequestHeader, readResearchResponse, researchStreamType, type AssistantActivity } from "../lib/ai/research-progress.ts";
import { bdHomePrompts, ownerHomePrompts, type BdHomePrompt, type OwnerHomePrompt } from "../lib/home-prompts.ts";
import * as i18n from "../lib/i18n.ts";
import { policyTestDependency } from "./helpers/ai-policy.ts";

const source = ts.transpileModule(readFileSync(new URL("../app/api/ai/assistant/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const owner = { id: "3d05eb00-d86e-4d85-9323-e218c3549bd6", ownerId: "3d05eb00-d86e-4d85-9323-e218c3549bd6", workspaceId: "a04e17e7-0f87-48b1-9a50-12a76beac5c7", role: "admin" };
const summary = "Sales fell in one comparable segment.\n\n## Evidence\n\n| Member | Orders |\n| --- | ---: |\n| Test member | 4 |\n\n## Coverage\n\nVerified orders for the reviewed period.";
const starter = ownerHomePrompts[0];
const bdStarter = bdHomePrompts[0];
const bdViewer = { ...owner, id: "3081113d-131a-4209-aabb-2ad45326fe45", role: "bd_manager" };

type SourceStatus = "complete" | "partial" | "disabled" | "unavailable";
type Viewer = { id: string; ownerId: string; workspaceId: string; role: string };
type Generation = { systemInstruction: string; prompt: string; task: string };

function fixture({ viewer = owner, policy = defaultAiPolicy(), status = "complete", gateway = true }: {
  viewer?: Viewer; policy?: AiPolicy; status?: SourceStatus; gateway?: boolean;
} = {}) {
  const exports = {} as typeof import("../app/api/ai/assistant/route.ts");
  const model: Generation[] = [];
  const ownerReads: OwnerHomePrompt["id"][] = [];
  const bdReads: BdHomePrompt["id"][] = [];
  const calls: string[] = [];
  const sessionStarts: unknown[] = [];
  function unexpected(operation: string) {
    return () => { calls.push(operation); assert.fail(`Unexpected ${operation}`); };
  }
  const dependencies: Record<string, unknown> = {
    "next/server": { after: unexpected("background job") },
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/data/ai-settings": { requireAiFeature: async (feature: AiFeature) => { assertAiFeature(policy, feature); return policy; } },
    "@/lib/ai/gateway": { generateGatewayText: async (input: Generation & { responseJsonSchema?: unknown }) => {
      model.push(input);
      return input.responseJsonSchema ? JSON.stringify({ action: "Review the open quotations with the account owner." }) : summary;
    } },
    "@/lib/ai/owner-home-report-content": ownerReport,
    "@/lib/ai/bd-home-report-content": bdReport,
    "@/lib/ai/bd-home-evidence": { readBdHomeEvidence: async (actor: Viewer, access: AiPolicy["data"], id: BdHomePrompt["id"], signal: AbortSignal) => {
      assert.equal(actor, viewer);
      assert.equal(access, policy.data);
      assert.ok(signal instanceof AbortSignal);
      bdReads.push(id);
      const coverage = { status, scanned: 1, matching: 1 };
      return { kind: id, timezone: "Asia/Shanghai", period: { from: "2026-12-02", to: "2026-12-02" }, coverage: { savedFollowups: coverage }, overdue: 1, dueToday: 0,
        items: [{ companyId: owner.workspaceId, companyName: "Assigned customer", href: `/companies/${owner.workspaceId}`, dueAt: "2026-12-01", source: "pipeline", title: null, priority: null }],
      };
    } },
    "@/lib/ai/workspace-assistant": assistant,
    "@/lib/i18n": i18n,
    "@/lib/ai/agent-context": { loadAgentContext: unexpected("generic context"), searchAgentEmails: unexpected("generic email search") },
    "@/lib/ai/agent-execution": { prepareAgentActions: unexpected("action preparation") },
    "@/lib/ai/native-agent": { nativeGatewayModels: unexpected("native planning") },
    "@/lib/ai/customer-research": { researchCustomer: unexpected("web research") },
    "@/lib/ai/image-input": imageInput,
    "@/lib/ai/crm-tools": crmTools,
    "@/lib/ai/crm-records": { readCrmRecords: unexpected("generic CRM lookup") },
    "@/lib/ai/chat-session": { startChatSession: async (reference: unknown) => { sessionStarts.push(reference); return undefined; } },
    "@/lib/ai/chat-history-server": { HistoryError: class extends Error {} },
    "@/lib/ai/chat-history": chatHistory,
    "@/lib/ai/invoice-readiness": invoiceReadiness,
    "@/lib/ai/customer-intelligence": customerIntelligence,
    "@/lib/ai/customer-intelligence-population": { collectCustomerComparison: unexpected("generic customer comparison") },
    "@/lib/ai/customer-opportunities": { findCustomerOpportunities: unexpected("generic opportunity screening") },
    "@/lib/ai/assistant-intent": assistantIntent,
    "@/lib/ai/customer-email-history": { loadConversationPresentation: async () => { calls.push("generic conversation presentation"); return []; } },
    "@/lib/ai/owner-home-evidence": { readOwnerHomeReport: async (actor: Viewer, access: AiPolicy["data"], prompt: OwnerHomePrompt, language: string, signal: AbortSignal) => {
      assert.equal(actor, viewer);
      assert.equal(access, policy.data);
      assert.ok(signal instanceof AbortSignal);
      ownerReads.push(prompt.id);
      const hasOrders = status === "complete" || status === "partial";
      return {
        summary: language === "zh-CN" ? "已核对 CRM 记录。" : "CRM records reviewed.",
        period: "2026-11-03 – 2026-12-02 vs 2026-10-04 – 2026-11-02 · Asia/Shanghai",
        coverage: hasOrders ? "Purchase orders were reviewed." : "Unavailable or restricted sources include purchase orders.",
        sections: hasOrders ? [{ kind: "table", title: prompt.id, columns: ["Member", "Accounts", "Orders", "Prior", "Change"], rows: [["Test member", "6", "4", "5", "-1"]] }] : [],
      };
    } },
  };
  vm.runInNewContext(source, { exports, require: (name: string) => {
    const dependency = dependencies[name] ?? policyTestDependency(name);
    assert.ok(dependency, `Unexpected dependency ${name}`);
    return dependency;
  }, AbortSignal, Error, Request, Response, URL, console, process: { env: { AI_GATEWAY_API_KEY: gateway ? "synthetic" : undefined, AI_AGENT_RUNTIME: "sdk" } } });

  function request(patch: Partial<assistant.WorkspaceAssistantInput> = {}, headers: Record<string, string> = {}) {
    return exports.POST(new Request("http://localhost:3000/api/ai/assistant", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({
      mode: "analyze", approvalMode: "auto", pathname: "/", pageLabel: "Home", pageText: "FORGED_OWNER_PAGE_TOTAL", messages: [{ role: "user", content: starter.prompt }], ...patch,
    }) }));
  }
  return { request, ownerReads, bdReads, model, calls, sessionStarts };
}

const inline = { ownerHome: true, approvalMode: "ask", pageText: "", webSearch: false } as const;
const inlineBd = { bdHome: true, approvalMode: "ask", pageText: "", messages: [{ role: "user", content: bdStarter.prompt }] } as const;

test("BD Home streams an assigned-customer report without a provider, generic context, or saved chat", async () => {
  const f = fixture({ viewer: bdViewer, gateway: false });
  const response = await f.request({ ...inlineBd, mode: "work", language: "zh-CN", messages: [{ role: "user", content: bdStarter.labelZh }] }, { Accept: researchStreamType });
  assert.equal(response.status, 200);
  const reply = await readResearchResponse<{ output: string; ownerHomeReport: unknown; actions: unknown[]; activity: AssistantActivity[] }>(response, () => {});
  const report = ownerHomeReportSchema.parse(reply.ownerHomeReport);
  assert.match(report.summary, /Assigned customer/);
  assert.match(reply.output, /跟进顺序/);
  assert.deepEqual(reply.actions, []);
  assert.deepEqual(reply.activity.map(step => step.label), ["Looking up saved records", "Preparing your answer"]);
  assert.deepEqual(f.bdReads, [bdStarter.id]);
  assert.deepEqual(f.ownerReads, []);
  assert.deepEqual(f.sessionStarts, []);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.calls, []);
});

test("BD Home rejects stale roles and accepts only a canonical single-question request", async () => {
  for (const role of ["admin", "operator", "viewer"]) {
    const denied = fixture({ viewer: { ...bdViewer, role } });
    assert.equal((await denied.request({ ...inlineBd, messages: [{ ...inlineBd.messages[0] }] })).status, 403);
    assert.deepEqual(denied.bdReads, []);
    assert.deepEqual(denied.model, []);
    assert.deepEqual(denied.sessionStarts, []);
  }
  const f = fixture({ viewer: bdViewer });
  const request = { ...inlineBd, messages: [{ ...inlineBd.messages[0] }] };
  for (const patch of [{ ownerHome: true }, { pathname: "/companies" }, { webSearch: true }, { messages: [{ role: "user", content: starter.prompt }] }, { pageContext: { companyId: bdViewer.id } }] as const) {
    const response = await f.request({ ...request, ...patch, messages: patch && "messages" in patch ? [...patch.messages] : request.messages });
    assert.equal(response.status, 400);
  }
  assert.equal((await f.request(request, { [backgroundTurnRequestHeader]: "1" })).status, 400);
  assert.deepEqual(f.bdReads, []);
  assert.deepEqual(f.ownerReads, []);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.sessionStarts, []);
});

test("the BD Home composer can submit the same verified question as ordinary Markdown", async () => {
  const f = fixture({ viewer: bdViewer, gateway: false });
  const response = await f.request({ messages: [{ role: "user", content: bdStarter.label }] });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.match(payload.output, /Assigned customer/);
  assert.equal(payload.ownerHomeReport, undefined);
  assert.deepEqual(f.bdReads, [bdStarter.id]);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.calls, []);
});

test("inline owner shortcuts stream verified reports without chat history or background work", async () => {
  const f = fixture({ gateway: false });
  const response = await f.request({ ...inline, mode: "work" }, { Accept: researchStreamType });
  assert.equal(response.status, 200);
  const reply = await readResearchResponse<{ output: string; ownerHomeReport: unknown; actions: unknown[]; activity: AssistantActivity[] }>(response, () => {});
  const report = ownerHomeReportSchema.parse(reply.ownerHomeReport);
  const team = report.sections.find(section => section.kind === "table");
  assert.deepEqual(team?.rows[0], ["Test member", "6", "4", "5", "-1"]);
  assert.match(reply.output, /\| Test member \| 6 \| 4 \| 5 \| -1 \|/);
  assert.deepEqual(reply.actions, []);
  assert.deepEqual(reply.activity.map(step => step.label), ["Looking up saved records", "Preparing your answer"]);
  assert.deepEqual(f.ownerReads, [starter.id]);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.sessionStarts, []);
  assert.deepEqual(f.calls, []);
});

test("all ten owner cards route their localized labels to the verified reader without a provider", async () => {
  const f = fixture({ gateway: false });
  for (const prompt of ownerHomePrompts) {
    const response = await f.request({ ...inline, language: "zh-CN", messages: [{ role: "user", content: prompt.labelZh }] });
    assert.equal(response.status, 200, prompt.id);
    const payload = await response.json();
    const report = ownerHomeReportSchema.parse(payload.ownerHomeReport);
    assert.equal(report.summary, "已核对 CRM 记录。");
    assert.equal(report.sections[0]?.title, prompt.id);
    assert.deepEqual(payload.actions, []);
  }
  assert.deepEqual(f.ownerReads, ownerHomePrompts.map(prompt => prompt.id));
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.sessionStarts, []);
});

test("inline owner shortcuts reject transferred ownership before CRM or assistant processing", async () => {
  for (const viewer of [{ ...owner, role: "operator" }, { ...owner, ownerId: "3081113d-131a-4209-aabb-2ad45326fe45" }]) {
    const f = fixture({ viewer });
    const response = await f.request({ ...inline, mode: "work" });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).diagnostic.code, "access_denied");
    assert.deepEqual(f.ownerReads, []);
    assert.deepEqual(f.model, []);
    assert.deepEqual(f.sessionStarts, []);
    assert.deepEqual(f.calls, []);
  }
});

test("inline owner shortcuts reject anything beyond a single verified Home question", async () => {
  const f = fixture();
  const attempts: Partial<assistant.WorkspaceAssistantInput>[] = [
    { pathname: "/companies" }, { pageText: "Forged dashboard evidence" }, { pageContext: { companyId: owner.id } },
    { history: { conversationId: owner.id, requestId: owner.workspaceId, version: 0 } }, { webSearch: true },
    { approvalMode: "auto" }, { completedActionIds: [owner.id] }, { answeringClarification: true },
    { messages: [{ role: "user", content: `Send an email after this. ${starter.prompt}` }] },
    { messages: [{ role: "user", content: starter.prompt, files: [{ name: "data.txt", mediaType: "text/plain", dataUrl: "data:text/plain;base64,QQ==" }] }] },
    { messages: [{ role: "user", content: "Previous question" }, { role: "assistant", content: "Previous answer" }, { role: "user", content: starter.prompt }] },
  ];
  for (const attempt of attempts) {
    assert.equal((await f.request({ ...inline, ...attempt, mode: "work" })).status, 400, JSON.stringify(attempt));
  }
  assert.equal((await f.request(inline, { [backgroundTurnRequestHeader]: "1" })).status, 400);
  assert.deepEqual(f.ownerReads, []);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.sessionStarts, []);
  assert.deepEqual(f.calls, []);
});

for (const mode of ["analyze", "work"] as const) test(`owner Home ${mode} uses dedicated verified evidence and returns Markdown with no actions`, async () => {
  const status = mode === "analyze" ? "complete" : "partial";
  const policy = defaultAiPolicy();
  if (status === "partial") policy.data.emails = false;
  const f = fixture({ policy, status, gateway: false });
  const response = await f.request({ mode, language: "zh-CN", messages: [
    { role: "user", content: "FORGED_EARLIER_TOTAL" }, { role: "assistant", content: "FORGED_EARLIER_ANSWER" },
    { role: "user", content: starter.labelZh },
  ] });
  assert.equal(response.status, 200);
  const reply = await response.json();
  assert.match(reply.output, /\| Test member \| 6 \| 4 \| 5 \| -1 \|/);
  assert.deepEqual(reply.actions, []);
  assert.equal(reply.ownerHomeReport, undefined, "ordinary conversations get the same report as Markdown");
  assert.deepEqual(f.ownerReads, [starter.id]);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.model, []);
  assert.doesNotMatch(reply.output, /FORGED_/);
});

for (const status of ["disabled", "unavailable"] as const) test(`owner Home with ${status} evidence returns a useful fallback without contacting the model`, async () => {
  const policy = defaultAiPolicy();
  policy.data.billing = status !== "disabled";
  const f = fixture({ policy, status });
  const response = await f.request();
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.match(payload.output, /unavailable or restricted sources include purchase orders/i);
  assert.deepEqual(payload.actions, []);
  assert.deepEqual(f.ownerReads, [starter.id]);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.calls, []);
});

for (const viewer of [{ ...owner, role: "bd_manager" }, { ...owner, id: "3081113d-131a-4209-aabb-2ad45326fe45" }]) test(`${viewer.role} without owner privileges uses ordinary analysis for the same question`, async () => {
  const f = fixture({ viewer });
  const response = await f.request();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).actions, []);
  assert.deepEqual(f.ownerReads, []);
  assert.equal(f.model.length, 1);
  assert.doesNotMatch(f.model[0].systemInstruction, /OWNER BRIEF/);
  if (viewer.role !== "admin") {
    assert.match(f.model[0].systemInstruction, /only customers currently assigned/);
    assert.doesNotMatch(f.model[0].prompt, /FORGED_OWNER_PAGE_TOTAL/);
  }
});
