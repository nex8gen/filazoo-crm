import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const accountId = "a7143cc2-5e09-41d6-8b77-a1d7452f62ec";
const mailboxId = "cfa4615d-4d82-4684-b9e7-83e359f138fc";
const company = { name: "Test manufacturing", summary: "A verified CRM profile", nextFollowupAt: "2026-12-12", tags: "", country: "CN", city: "", segment: "", fitScore: "" };
const email = { id: "email-1", listConversationKey: "thread-1", contact: "buyer@example.test", contactName: "Buyer", companyId: accountId,
  body: "Will you confirm the sample requirements?", direction: "inbound", timestamp: "2026-12-08T12:00:00.000Z", subject: "Sample" };
const differentThread = { ...email, id: "email-2", listConversationKey: "thread-2", contact: "other@example.test", companyId: "another-company", body: "OTHER-CUSTOMER-CONTENT" };
const state = { role: "operator", allowed: true, provider: true, draftsDenied: false, canReply: true, calls: [] as Array<{ task: string; prompt: string; systemInstruction: string; usageUserId: string }> };
const key = "__mobileAssistantFixtures";
Object.assign(globalThis, { [key]: { state, accountId, mailboxId, company, email, differentThread } });

const mocks = {
  "@/lib/mobile/auth": `export function mobileJson(data, status = 200) { return Response.json(data, { status, headers: {"Cache-Control": "private, no-store"} }); }
    export function withMobileWorkspace(request, handler) { return request.headers.has("Authorization")
      ? handler({ id: "staff-id", role: state.role, displayName: "CRM Staff" }) : mobileJson({code:"UNAUTHENTICATED"},401); }`,
  "@/lib/ai/provider-credentials": "export function resolveGatewayToken() { return state.provider ? 'test-provider' : undefined; } export function hasAiProvider() { return state.provider; }",
  "@/lib/ai/gateway": `export function generateGatewayText(input) { state.calls.push(input); return input.task === "chat"
      ? '{"body":"Verified analysis","recommendation":"Check the documented follow-up."}' : 'Thank you for the question.'; }`,
  "@/lib/ai/failure-server": `export function aiFailure(_error, _feature, {code = "unknown", status = 502} = {}) { return {status, diagnostic: {code}}; }`,
  "@/lib/ai/customer-access": `export class AiCustomerAccessError extends Error {}
    export function assertAiCustomerAccess(viewer, id) { if (viewer.role !== "admin" && (!state.allowed || id !== accountId)) throw new AiCustomerAccessError(); }
    export function aiCustomerScopeInstruction(viewer) { return viewer.role === "admin" ? " workspace scope" : " assigned scope"; }`,
  "@/lib/ai/agent-records": `export async function loadAgentCompany(id, _billing, viewer) {
      const { assertAiCustomerAccess } = await import("@/lib/ai/customer-access");
      assertAiCustomerAccess(viewer, id); return { fields: company };
    }
    export async function loadAgentEmails() { return { current: email, messages: [email, differentThread], companyId: accountId }; }`,
  "@/lib/ai/customer-email-history": "export function isCustomerHistoryMessage() { return true; }",
  "@/lib/ai/sales-review-records": "export function readSalesReview() { return { sources: {}, coverage: 'last-30-days' }; }",
  "@/lib/data/ai-settings": `export function requireAiFeature() { return { tone: "professional", detail: "brief", data: { billing:true, tasks:true },
      actions: { emailDrafts: state.draftsDenied ? "deny" : "ask" } }; }`,
  "@/lib/data/mailboxes": "export function getViewerMailboxes() { return [{id:mailboxId}]; }",
  "@/lib/data/email-pagination": "export function getEmailInboxPageData() { return {emails:[email,differentThread]}; }",
  "@/lib/mobile/messages": `export function getMobileMessages(_viewer, id) { return {conversations:[{
      conversation:{id,accountId:id.startsWith("web-guest:") ? null : accountId,canReply:state.canReply},
      thread:{id,customer:"Buyer",channel:"web",messages:[{direction:"inbound",body:"Can you confirm my request?"}]}
    }]}; }`,
  "@/lib/mobile/sales": `export function getMobileSalesOverview() { return {orderTotals:[{currency:"USD",value:53000}],targetProgress:null}; }
    export function getMobileAccountSales() { return new Map([[accountId,{sales:{orders:[{title:"Purchase order 4",amount:61000,currency:"USD"}]}}]]); }`,
  "@/lib/supabase/admin": "export function createSupabaseAdmin() { return {}; }",
  "server-only": "export {};",
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = mocks[specifier as keyof typeof mocks];
    if (source) return { url: `data:text/javascript,${encodeURIComponent(`const {state,accountId,mailboxId,company,email,differentThread}=globalThis.${key};${source}`)}`, shortCircuit: true };
    if (specifier.startsWith("@/lib/")) return { url: new URL(`../lib/${specifier.slice(6)}.ts`, import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const { POST } = await import("../app/api/mobile/v1/assistant/route.ts");
const { canDraftMobileReply } = await import("../lib/mobile/assistant-policy.ts");
test.after(() => { hooks.deregister(); Reflect.deleteProperty(globalThis, key); });
test.beforeEach(() => { Object.assign(state, { role: "operator", allowed: true, provider: true, draftsDenied: false, canReply: true, calls: [] }); });

function request(input: unknown, authenticated = true) {
  return new Request("https://crm.example.test/api/mobile/v1/assistant", { method: "POST", body: JSON.stringify(input),
    headers: authenticated ? { Authorization: "Bearer test" } : {} });
}

test("overview allows a personal sales answer but prevents team AI for non-admins", async () => {
  const body = { kind: "overview", question: "How are orders?", locale: "en" };
  assert.equal((await POST(request(body, false))).status, 401);
  assert.equal((await POST(request({ ...body, scope: "team" }))).status, 403);
  assert.equal(state.calls.length, 0);
  const result = await POST(request({ ...body, scope: "mine" }));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await result.json(), { title: "Sales answer", body: "Verified analysis", recommendation: "Check the documented follow-up." });
  assert.match(state.calls[0].prompt, /53000/);
  assert.match(state.calls[0].prompt, /Only customers currently assigned/);
  assert.equal(state.calls[0].usageUserId, "staff-id");
});

test("the account insight checks assignment before using CRM orders", async () => {
  const body = { kind: "account", accountId, locale: "zh" };
  state.allowed = false;
  assert.equal((await POST(request(body))).status, 403);
  assert.equal(state.calls.length, 0);
  state.allowed = true;
  const result = await POST(request(body));
  assert.equal((await result.json()).title, "客户洞察");
  assert.match(state.calls[0].systemInstruction, /Simplified Chinese/);
  assert.match(state.calls[0].prompt, /61000/);
});

test("an email draft can derive its target from the chosen thread and excludes other customers", async () => {
  const body = { kind: "email", mailboxId, threadId: email.listConversationKey, locale: "zh" };
  assert.equal((await POST(request({ ...body, messageId: differentThread.id }))).status, 404);
  assert.equal(state.calls.length, 0);
  const result = await POST(request(body));
  assert.equal(result.status, 200);
  const draft = await result.json();
  assert.equal(draft.title, "邮件草稿");
  assert.match(draft.body, /Best regards,\n\nCRM Staff/);
  assert.match(state.calls[0].prompt, /Will you confirm the sample requirements/);
  assert.doesNotMatch(state.calls[0].prompt, /OTHER-CUSTOMER-CONTENT/);
});

test("draft readiness and generation respect workspace policy and guest assignment", async () => {
  const viewer = { id: "staff-id", role: "operator" as const, email: null, displayName: null, workspaceId: "workspace-id", workspaceName: "Workspace", ownerId: "owner-id" };
  assert.equal(await canDraftMobileReply(viewer, accountId), true);
  assert.equal(await canDraftMobileReply(viewer), false);
  state.draftsDenied = true;
  assert.equal(await canDraftMobileReply(viewer, accountId), false);
  const body = { kind: "message", conversationId: "web-guest:test", locale: "en" };
  assert.equal((await POST(request(body))).status, 403);
  state.draftsDenied = false;
  assert.equal((await POST(request(body))).status, 403);
  assert.equal(state.calls.length, 0);
});

test("message drafts use the verified conversation and refuse replies when the channel is closed", async () => {
  const body = { kind: "message", conversationId: `web:${accountId}`, locale: "zh" };
  state.canReply = false;
  assert.equal((await POST(request(body))).status, 404);
  assert.equal(state.calls.length, 0);
  state.canReply = true;
  const result = await POST(request(body));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).title, "回复草稿");
  assert.match(state.calls[0].prompt, /Can you confirm my request/);
  assert.match(state.calls[0].systemInstruction, /Simplified Chinese/);
});

test("a missing AI provider gives a localized configuration error and no answer", async () => {
  state.provider = false;
  const result = await POST(request({ kind: "account", accountId, locale: "zh" }));
  assert.equal(result.status, 503);
  const response = await result.json();
  assert.equal(response.code, "configuration");
  assert.match(response.error, /AI 配置需要处理/);
  assert.equal(state.calls.length, 0);
});
