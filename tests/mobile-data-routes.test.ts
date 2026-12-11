import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const mailboxId = "a7143cc2-5e09-41d6-8b77-a1d7452f62ec";
const taskId = "ca45ad17-dd4f-45ff-830d-5dc155df7d9d";
const requestId = "cfa4615d-4d82-4684-b9e7-83e359f138fc";
const timestamp = "2026-12-08T12:00:00.000Z";
const state = { role: "operator", mailboxType: "personal", dbRevision: "first", sent: [] as unknown[], taskStatus: "open", taskChanges: [] as unknown[],
  providerChanges: [] as unknown[], emailChanges: [] as unknown[], pages: 0, originals: [] as string[],
  sentFilters: [] as unknown[], storedSent: { body: "Sent text", body_html: "<p><b>Sent text</b></p>" } };
const thread = (id: string, key: string, contact: string, html: string | null = null) => ({ id, listConversationKey: key,
  direction: "inbound", status: "Received", subject: "Product question", contact, company: "Customer",
  preview: "Preview", body: "Details", html, timestamp, messageId: `<${id}@example.org>` });
const messages = [thread("sender", "message:<sender@example.org>", "customer@example.org", "<p><b>Details</b></p>"), thread("other", "other-thread", "another@example.org")];
const key = "__mobileDataRouteFixtures";
Object.assign(globalThis, { [key]: { state, mailboxId, messages } });

const stub = {
  "@/lib/mobile/auth": `export function mobileJson(body, status=200) { return Response.json(body, { status, headers: {"Cache-Control":"private, no-store"} }); }
    export async function withMobileWorkspace(_request, handle, roles) { const viewer = {role: state.role, id: "staff"};
      return roles && !roles.includes(viewer.role) ? mobileJson({ error: "Forbidden" }, 403) : handle(viewer); }`,
  "@/lib/data/email-pagination": `export async function emailPageRevision() { if (!state.dbRevision) throw Error("Unavailable"); return state.dbRevision; }
    export async function getEmailInboxPageData() { state.pages++; return { emails: messages, mailboxes: [{ id: mailboxId, email: "staff@example.org", sendConfigured: true }], selectedMailboxId: mailboxId }; }`,
  "@/lib/data/mailboxes": `export async function getViewerMailboxes() { return [{ id: mailboxId, email: "staff@example.org", type: state.mailboxType, userId: "staff", isDefault: true }]; }
    export function mailboxHasSmtp(mailbox) { return Boolean(mailbox); } export function mailboxHasImap(mailbox) { return Boolean(mailbox); }`,
  "@/lib/data/email-state": "export async function patchEmailInboxState(userId, item, change) { state.emailChanges.push([userId, item.id, change]); }",
  "@/lib/data/email-provider-state": "export async function syncProviderState(viewer, id, change) { state.providerChanges.push([viewer.id, id, change]); }",
  "@/lib/data/manual-email-send": `import { emailSendSchema } from "@/lib/email-workbench";
    export async function deliverEmail(_viewer, payload) {
      if (!emailSendSchema.safeParse(payload).success) return Response.json({error: "Invalid send payload."}, {status: 400});
      state.sent.push(payload); return Response.json({ok: true, saved: true});
    }`,
  "@/lib/data/crm-email-content": `export async function readCrmReceivedEmail(_viewer, id) {
    state.originals.push(id);
    return id === "cached" ? { email: { body: "", html: "<p>Fetched <b>original</b></p>", from: "sender@example.org", to: [{ address: "alias@example.org" }], cc: [{name: "Jo", address: "copy@example.org"}], replyTo: "reply@example.org" } } : null;
  }`,
  "@/lib/data/email-access": "export async function getAssignedEmailContacts() { return null; }",
  "@/lib/data/mail-sync-worker": "export function enqueueMailboxSync() {} export function runMailSyncWorker() {} export function withMailSyncWorkerLease() {}",
  "@/lib/data/mailbox-sync": "export function loadMailboxMessageContent() {} export function mailboxSyncKey() { return 'inbox-key'; } export async function savedProviderFolders(){ return []; }",
  "@/lib/data/agent-tasks": "export function createAgentTask() {} export function updateAgentTask(...args) { state.taskChanges.push(args); }",
  "@/lib/data/company-interactions": "export function saveCompanyFollowup() {}",
  "@/lib/data/crm": "export function getCompanyProfile() {}",
  "@/lib/data/flow-activity": "export function listFlowActivity() {}",
  "@/lib/supabase/admin": `export function createSupabaseAdmin() { return { from(table) { return { select() { return this; }, eq(name, value) { if (table === "mailbox_sent_messages") state.sentFilters.push([name, value]); return this; },
    maybeSingle() { return this; }, async throwOnError() { return {data: table === "mailbox_sent_messages" ? state.storedSent : {status: state.taskStatus}}; } }; } }; }`,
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
test.beforeEach(() => { state.role = "operator"; state.sent = []; state.taskStatus = "open"; state.taskChanges = []; state.emailChanges = []; state.providerChanges = []; state.pages = 0; state.originals = []; state.sentFilters = []; });

function request(path: string, method = "GET", payload?: unknown) {
  return new Request(`https://crm.example.org/api/mobile/v1/${path}`, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
}

test("thread reader returns only the exact authorized conversation and a server-derived reply target", async () => {
  const threadId = messages[0].listConversationKey;
  const response = await inbox.GET(request(`inbox?${new URLSearchParams({ mailboxId, thread: threadId })}`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  const { messages: actual, reply, canFormatEmail } = await response.json();
  assert.equal(canFormatEmail, true);
  assert.deepEqual(actual.map((item: { id: string; body: string; html: string; direction: string }) => [item.id, item.body, item.html, item.direction]), [["sender", "Details", "<p><b>Details</b></p>", "incoming"]]);
  assert.deepEqual(reply, { messageId: "sender", recipient: "customer@example.org" });
});

test("inbox signals rich compose support while keeping full message content out of previews", async () => {
  const response = await inbox.GET(request("inbox"));
  assert.equal(response.status, 200);
  const { messages: previews, canFormatEmail } = await response.json();
  assert.equal(canFormatEmail, true);
  assert.equal(previews.length, 2);
  assert.ok(previews.every((item: object) => !("html" in item) && !("body" in item)));
});

test("conditional polls skip mailbox grouping only for an unchanged, authorized inbox page", async () => {
  const path = "inbox?conditional=1&mailboxId=" + mailboxId;
  const read = async (suffix = "") => (await inbox.GET(request(path + suffix))).json();
  try {
    const page = await read();
    assert.match(page.revision, /^[a-f0-9]{64}$/);
    const same = "&revision=" + page.revision;
    assert.deepEqual(await read(same), { unchanged: true, revision: page.revision });
    assert.equal(state.pages, 1);
    for (const different of ["&page=2", "&q=second", "&source=sent", "&status=unread", "&refresh=1"]) {
      assert.ok(Array.isArray((await read(same + different)).messages));
    }
    state.dbRevision = "changed";
    assert.notEqual((await read(same)).revision, page.revision);
    state.dbRevision = "first";
    state.role = "viewer";
    assert.notEqual((await read(same)).revision, page.revision);
    state.role = "bd_manager";
    state.mailboxType = "workspace";
    const restricted = await read(same);
    assert.ok(Array.isArray(restricted.messages));
    assert.equal(restricted.revision, undefined);
    state.mailboxType = "personal";
    state.dbRevision = "";
    const fallback = await read(same);
    assert.ok(Array.isArray(fallback.messages));
    assert.equal(fallback.revision, undefined);
  } finally {
    state.dbRevision = "first";
    state.mailboxType = "personal";
    state.role = "operator";
  }
});

test("plain and oversized messages keep their readable text", async () => {
  const item = messages[1];
  const path = `inbox?${new URLSearchParams({ mailboxId, thread: item.listConversationKey })}`;
  try {
    for (const html of [null, `<p>${"龙".repeat(800_000)}</p>`]) {
      item.html = html;
      const response = await inbox.GET(request(path));
      assert.equal(response.status, 200);
      const { messages: actual } = await response.json();
      assert.equal(actual[0].body, "Details");
      assert.equal(actual[0].html, null);
    }
  } finally {
    item.html = null;
  }
});

test("thread HTML budget keeps whole messages newest-first and counts UTF-8 and JSON escaping", async () => {
  const threadId = "newsletters";
  const contact = "customer@example.org";
  const oldest = thread("older", threadId, contact, `<p>${"a".repeat(250_000)}</p>`);
  const middle = thread("middle", threadId, contact, `<p>${"a".repeat(500_000)}</p>`);
  const newest = thread("newer", threadId, contact, `<p>${'龙"'.repeat(400_000)}</p>`);
  oldest.timestamp = "2026-12-07T08:00:00Z";
  middle.timestamp = "2026-12-08T08:00:00Z";
  newest.timestamp = "2026-12-09T08:00:00Z";
  const initialLength = messages.length;
  messages.push(newest, oldest, middle);
  try {
    const response = await inbox.GET(request(`inbox?${new URLSearchParams({ mailboxId, thread: threadId })}`));
    assert.equal(response.status, 200);
    const { messages: actual } = await response.json();
    assert.deepEqual(actual.map((item: { id: string }) => item.id), ["older", "middle", "newer"]);
    assert.equal(actual[0].html, oldest.html);
    assert.equal(actual[1].html, null);
    assert.equal(actual[1].body, "Details");
    assert.equal(actual[2].html, newest.html);
  } finally {
    messages.splice(initialLength);
  }
});

test("opening a header-only thread retrieves the formatted original and its text fallback", async () => {
  const header = { ...thread("lazy", "lazy-thread", "customer@example.org"), body: "", bodyLoaded: false, crmEmailId: "cached" };
  messages.push(header);
  try {
    const response = await inbox.GET(request(`inbox?${new URLSearchParams({ mailboxId, thread: header.listConversationKey })}`));
    assert.equal(response.status, 200);
    const { messages: actual } = await response.json();
    assert.deepEqual(actual.map((item: { body: string; html: string }) => [item.body, item.html]), [["Fetched original", "<p>Fetched <b>original</b></p>"]]);
    assert.equal(actual[0].from, "sender@example.org");
    assert.deepEqual(actual[0].to, ["alias@example.org"]);
  } finally {
    messages.pop();
  }
});

test("compose mailbox discovery avoids mailbox history and rejects an unauthorized mailbox", async () => {
  const response = await inbox.GET(request("inbox?view=mailboxes"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { mailboxes: [{ id: mailboxId, email: "staff@example.org", canSend: true }], mailboxId, canFormatEmail: true });
  assert.equal((await inbox.GET(request(`inbox?view=mailboxes&mailboxId=${taskId}`))).status, 404);
  assert.equal(state.pages, 0);
});

test("headers never open originals and expanding one message fetches only that authorized body", async () => {
  const scope = { mailboxId, thread: "selection" };
  const initial = messages.length;
  messages.push(...["cached", "offline"].map(id => ({ ...thread(id, scope.thread, "customer@example.org"), bodyLoaded: false, crmEmailId: id })));
  const get = (input: object) => inbox.GET(request(`inbox?${new URLSearchParams({ ...scope, ...input })}`));
  try {
    const headers = await (await get({ view: "headers" })).json();
    assert.equal(headers.messageBodiesOnDemand, true);
    assert.ok(headers.messages.every((item: { bodyLoaded: boolean; body: string; html: string | null }) => !item.bodyLoaded && !item.body && !item.html));
    assert.deepEqual(state.originals, []);
    assert.equal((await get({ messageId: "other" })).status, 404);
    assert.equal((await get({ messageId: "cached", mailboxId: taskId })).status, 404);
    assert.deepEqual(state.originals, []);
    const body = await (await get({ messageId: "cached" })).json();
    assert.equal(body.message.html, "<p>Fetched <b>original</b></p>");
    assert.deepEqual(body.message.cc, ["Jo <copy@example.org>"]);
    assert.equal(body.message.replyTo, "reply@example.org");
    assert.equal(body.message.bodyLoaded, true);
    assert.deepEqual(body.message.inlineImages, []);
    assert.deepEqual(state.originals, ["cached"]);
    assert.equal((await get({ messageId: "offline" })).status, 503);
  } finally { messages.splice(initial); }
});

test("single message fetch restores the authorized sent copy and supports larger formatted mail", async () => {
  const item = { ...thread("sent-record", "sent-thread", "customer@example.org"), direction: "outbound", bodyLoaded: true };
  const oldHtml = state.storedSent.body_html;
  const get = () => inbox.GET(request(`inbox?${new URLSearchParams({ mailboxId, thread: item.listConversationKey, messageId: item.id })}`));
  messages.push(item);
  try {
    state.storedSent.body_html = `<p>${"x".repeat(2_500_000)}</p>`;
    const result = await (await get()).json();
    assert.equal(result.message.bodyLoaded, true);
    assert.equal(result.message.html, state.storedSent.body_html);
    assert.deepEqual(state.sentFilters, [["id", "record"], ["mailbox_id", mailboxId], ["user_id", "staff"]]);
    state.storedSent.body_html = '<p>' + 'x'.repeat(32_764) + '🌎' + '龙"\n'.repeat(900_000) + '</p>';
    const stream = await get();
    assert.equal(stream.headers.get("Cache-Control"), "private, no-store");
    assert.equal(stream.headers.get("Content-Type"), "application/json");
    const large = await stream.json();
    assert.equal(large.message.html, state.storedSent.body_html);
    assert.equal(large.message.body, "Sent text");
  } finally { state.storedSent.body_html = oldHtml; messages.pop(); }
});

test("flag actions verify the mailbox, conversation and message and target only the selected flag", async () => {
  const input = { mailboxId, threadId: messages[0].listConversationKey, messageId: messages[0].id, action: "star" };
  const patch = (overrides: object = {}) => inbox.PATCH(request("inbox", "PATCH", { ...input, ...overrides }));
  assert.equal((await patch({ mailboxId: taskId })).status, 404);
  assert.equal((await patch({ messageId: messages[1].id })).status, 409);
  assert.equal((await patch({ provider: { uid: 42 } })).status, 400);
  assert.deepEqual(state.emailChanges, []);
  state.role = "viewer";
  const detail = await inbox.GET(request(`inbox?${new URLSearchParams({ mailboxId, thread: input.threadId })}`));
  const flags = await detail.json();
  assert.equal(flags.canManageFlags, true);
  assert.equal(flags.canMove, false);
  assert.equal(flags.canForward, false);
  assert.equal(flags.mailboxEmail, "staff@example.org");
  assert.equal((await patch({ action: "archive" })).status, 403);
  assert.equal((await patch({ action: "trash" })).status, 403);
  assert.equal((await patch()).status, 200);
  assert.equal((await patch({ action: "unstar" })).status, 200);
  assert.equal((await patch({ action: "unread" })).status, 200);
  assert.deepEqual(state.emailChanges, [["staff", "sender", { starred: true }], ["staff", "sender", { starred: false }], ["staff", "sender", { is_read: false }]]);
});

test("moves update the full authorized conversation and derive provider identifiers from its messages", async () => {
  const threadId = "long-thread";
  const items = Array.from({ length: 14 }, (_, index) => thread(String(index).padStart(2, "0"), threadId, "customer@example.org"));
  Object.assign(items[12], { source: "mailbox", mailboxKey: "inbox-key", uid: 42, uidValidity: 7 });
  items[13].direction = "outbound";
  const initialLength = messages.length;
  messages.push(...items);
  try {
    const patch = (messageId: string, action: string) => inbox.PATCH(request("inbox", "PATCH", { mailboxId, threadId, messageId, action }));
    assert.equal((await patch("11", "unread")).status, 409);
    assert.equal((await patch("12", "trash")).status, 409);
    assert.equal((await patch("13", "unread")).status, 409);
    assert.deepEqual(state.emailChanges, []);
    assert.equal((await patch("12", "unread")).status, 200);
    assert.equal((await patch("13", "archive")).status, 200);
    assert.deepEqual(state.emailChanges, [["staff", "12", { is_read: false }], ...items.map(item => ["staff", item.id, { folder: "archive" }])]);
    const source = { folder: "INBOX", mailboxKey: "inbox-key", uid: 42, validity: 7 };
    assert.deepEqual(state.providerChanges, [["staff", "12", { ...source, read: false }], ["staff", "12", { ...source, destination: "archive" }]]);
    state.emailChanges = [];
    assert.equal((await patch("13", "trash")).status, 200);
    assert.deepEqual(state.emailChanges, items.map(item => ["staff", item.id, { folder: "trash" }]));
  } finally {
    messages.splice(initialLength);
  }
});

test("compose and reply deliver cleaned formatting with their plain alternative", async () => {
  const text = "Read the update";
  const html = '<p onclick="noop()"><b>Read</b> <a href="https://example.org/update">the update</a></p>';
  const expected = '<p><b>Read</b> <a href="https://example.org/update">the update</a></p>';
  const payload = { mailboxId, text, html, requestId };
  const compose = { ...payload, to: "customer@example.org", subject: "Update" };
  assert.equal((await inbox.POST(request("inbox", "POST", compose))).status, 200);
  assert.equal((await inbox.POST(request("inbox", "POST", { ...payload, threadId: messages[0].listConversationKey, messageId: "sender" }))).status, 200);
  assert.equal(state.sent.length, 2);
  for (const delivery of state.sent as Array<typeof payload>) {
    assert.equal(delivery.text, text);
    assert.equal(delivery.html, expected);
  }
  assert.equal((await inbox.POST(request("inbox", "POST", { ...compose, html: "x".repeat(300_001) }))).status, 400);
  assert.equal(state.sent.length, 2);
});

test("mobile compose and replies send repeated pasted images as stable inline MIME parts", async () => {
  const gif = "R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
  const image = `<img src='data:image/gif;base64,${gif}' alt='Logo' onerror='unsafe()'>`;
  const html = `<p><b>First</b>${image}Then${image}</p><img src="https://example.org/photo.png">`;
  const body = { mailboxId, text: "First Logo Then Logo", html, requestId };
  const compose = { ...body, to: "customer@example.org", subject: "Picture" };
  const reply = { ...body, threadId: messages[0].listConversationKey, messageId: "sender" };
  for (const payload of [compose, compose, reply]) assert.equal((await inbox.POST(request("inbox", "POST", payload))).status, 200);
  const cid = `image-${requestId}-0@filazoo.com`;
  for (const delivery of state.sent as Array<{ text: string; html: string; requestId: string; attachments: unknown[] }>) {
    assert.equal(delivery.requestId, requestId);
    assert.equal(delivery.text, body.text);
    assert.deepEqual(delivery.attachments, [{ content: gif, contentType: "image/gif", filename: "image-1.gif", cid }]);
    assert.equal(delivery.html.split(`src="cid:${cid}"`).length - 1, 2);
    assert.match(delivery.html, /<b>First<\/b><img[^>]*>Then<img/);
    assert.match(delivery.html, /src="https:\/\/example\.org\/photo\.png"/);
    assert.doesNotMatch(delivery.html, /data:image|onerror/);
  }
});

test("mobile paste verifies raster bytes and retains the shared attachment limit", async () => {
  const types = [
    ["image/bmp", "424d5a0d000000000000360000002800000001000000010000000100"],
    ["image/avif", "0000001866747970617669660000000061766966"],
    ["image/x-icon", "000001000100"],
    ["image/vnd.microsoft.icon", "000001000100"],
  ];
  const image = (mime: string, bytes: string) => `<img src="data:${mime};base64,${Buffer.from(bytes, "hex").toString("base64")}">`;
  const compose = { mailboxId, text: "Images", requestId, to: "customer@example.org", subject: "Images" };
  const post = (html: string) => inbox.POST(request("inbox", "POST", { ...compose, html }));
  assert.equal((await post(types.map(([mime, bytes]) => image(mime, bytes)).join(""))).status, 200);
  const [sent] = state.sent as Array<{ attachments: Array<{ contentType: string; content: string }> }>;
  assert.deepEqual(sent.attachments.map((file) => [file.contentType, Buffer.from(file.content, "base64").toString("hex")]), types);
  assert.equal((await post(image("image/avif", "3c7376673e"))).status, 400);
  const icons = Array.from({ length: 11 }, (_, i) => image("image/x-icon", "000001000100" + i.toString(16).padStart(2, "0")));
  assert.equal((await post(icons.slice(0, 10).join(""))).status, 200);
  assert.equal((await post(icons.join(""))).status, 400);
  assert.equal(state.sent.length, 2);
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
