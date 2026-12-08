import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const mailboxId = "a7143cc2-5e09-41d6-8b77-a1d7452f62ec";
const taskId = "ca45ad17-dd4f-45ff-830d-5dc155df7d9d";
const requestId = "cfa4615d-4d82-4684-b9e7-83e359f138fc";
const timestamp = "2026-12-08T12:00:00.000Z";
const state = { role: "operator", sent: [] as unknown[], taskStatus: "open", taskChanges: [] as unknown[] };
const thread = (id: string, key: string, contact: string) => ({ id, listConversationKey: key,
  direction: "inbound", status: "Received", subject: "Product question", contact, company: "Customer",
  preview: "Preview", body: "Details", timestamp, messageId: `<${id}@example.org>` });
const messages = [thread("sender", "message:<sender@example.org>", "customer@example.org"), thread("other", "other-thread", "another@example.org")];
const key = "__mobileDataRouteFixtures";
Object.assign(globalThis, { [key]: { state, mailboxId, messages } });

const stub = {
  "@/lib/mobile/auth": `export function mobileJson(body, status=200) { return Response.json(body, { status, headers: {"Cache-Control":"private, no-store"} }); }
    export async function withMobileWorkspace(_request, handle, roles) { const viewer = {role: state.role, id: "staff"};
      return roles && !roles.includes(viewer.role) ? mobileJson({ error: "Forbidden" }, 403) : handle(viewer); }`,
  "@/lib/data/email-pagination": `export async function getEmailInboxPageData() { return { emails: messages }; }`,
  "@/lib/data/mailboxes": `export async function getViewerMailboxes() { return [{ id: mailboxId, email: "staff@example.org", type: "personal" }]; }
    export function mailboxHasSmtp(mailbox) { return Boolean(mailbox); } export function mailboxHasImap() { return false; }`,
  "@/lib/data/manual-email-send": `export async function deliverEmail(_viewer, payload) { state.sent.push(payload); return Response.json({ok: true, saved: true}); }`,
  "@/lib/data/crm-email-content": "export async function readCrmReceivedEmail() { return null; }",
  "@/lib/data/email-access": "export async function getAssignedEmailContacts() { return null; }",
  "@/lib/data/mail-sync-worker": "export function enqueueMailboxSync() {} export function runMailSyncWorker() {} export function withMailSyncWorkerLease() {}",
  "@/lib/data/mailbox-sync": "export function loadMailboxMessageContent() {} export function mailboxSyncKey() {}",
  "@/lib/data/agent-tasks": "export function createAgentTask() {} export function updateAgentTask(...args) { state.taskChanges.push(args); }",
  "@/lib/data/company-interactions": "export function saveCompanyFollowup() {}",
  "@/lib/data/crm": "export function getCompanyProfile() {}",
  "@/lib/data/flow-activity": "export function listFlowActivity() {}",
  "@/lib/supabase/admin": `export function createSupabaseAdmin() { return { from() { return { select() { return this; }, eq() { return this; },
    maybeSingle() { return this; }, async throwOnError() { return {data: {status: state.taskStatus}}; } }; } }; }`,
  "next/cache": "export function revalidatePath() {}",
  "next/server": "export function after() {}",
  "server-only": "export {};",
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = stub[specifier as keyof typeof stub];
    if (source) return { url: `data:text/javascript,${encodeURIComponent(`const {state,mailboxId,messages}=globalThis.${key};${source}`)}`, shortCircuit: true };
    if (specifier.startsWith("@/lib/")) return { url: new URL(`../lib/${specifier.slice(6)}.ts`, import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const inbox = await import("../app/api/mobile/v1/inbox/route.ts");
const tasks = await import("../app/api/mobile/v1/tasks/route.ts");
test.after(() => { hooks.deregister(); Reflect.deleteProperty(globalThis, key); });
test.beforeEach(() => { state.role = "operator"; state.sent = []; state.taskStatus = "open"; state.taskChanges = []; });

function request(path: string, method = "GET", payload?: unknown) {
  return new Request(`https://crm.example.org/api/mobile/v1/${path}`, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
}

test("thread reader returns only the exact authorized conversation and a server-derived reply target", async () => {
  const threadId = messages[0].listConversationKey;
  const response = await inbox.GET(request(`inbox?${new URLSearchParams({ mailboxId, thread: threadId })}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const { messages: actual, reply } = await response.json();
  assert.deepEqual(actual.map((item: { id: string; body: string; direction: string }) => [item.id, item.body, item.direction]), [["sender", "Details", "incoming"]]);
  assert.deepEqual(reply, { messageId: "sender", recipient: "customer@example.org" });
});

test("manual replies cannot choose an arbitrary recipient or a message from another thread", async () => {
  const payload = { mailboxId, threadId: messages[0].listConversationKey, text: "Thanks for your question.", requestId };
  assert.equal((await inbox.POST(request("inbox", "POST", { ...payload, messageId: "other" }))).status, 409);
  assert.equal((await inbox.POST(request("inbox", "POST", { ...payload, messageId: "sender", to: "injected@example.org" }))).status, 400);
  assert.deepEqual(state.sent, []);
  const response = await inbox.POST(request("inbox", "POST", { ...payload, messageId: "sender" }));
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(state.sent, [{ to: ["customer@example.org"], subject: "Re: Product question", text: payload.text, mailboxId,
    threadId: payload.threadId, inReplyTo: "<sender@example.org>", references: ["<sender@example.org>"], requestId }]);
});

test("task completion preserves the optimistic revision and repeats safely when already completed", async () => {
  const payload = { id: taskId, updatedAt: timestamp };
  const response = await tasks.PATCH(request("tasks", "PATCH", payload));
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(state.taskChanges, [[{ id: "staff", role: "operator" }, taskId, timestamp, { status: "done" }]]);
  state.taskStatus = "done";
  assert.equal((await tasks.PATCH(request("tasks", "PATCH", payload))).status, 200);
  assert.equal(state.taskChanges.length, 1);
  state.role = "viewer";
  assert.equal((await tasks.PATCH(request("tasks", "PATCH", payload))).status, 403);
});
