import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as content from "../lib/email-content.ts";
import * as files from "../lib/email-files.ts";
import * as folders from "../lib/email-provider.ts";
import type { InboxEmailItem } from "../lib/email-inbox.ts";

const require = createRequire(import.meta.url);
function load<T>(file: string, dependencies: Record<string, unknown>) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (id: string) => dependencies[id] ?? require(id),
    URL, URLSearchParams, Response, Request, Blob, ReadableStream, Uint8Array });
  return exports as T;
}
const images = load<typeof import("../lib/mobile/email-inline-images.ts")>("../lib/mobile/email-inline-images.ts", { "@/lib/email-content": content });
const mailboxId = "a7143cc2-5e09-41d6-8b77-a1d7452f62ec";
const recordId = "8762dbb0-0c04-4bed-87ed-2695e989cedd";
const viewer = { id: "staff" };
const box = { id: mailboxId };
const png = new Uint8Array([137,80,78,71,13,10,26,10]);

function fixture() {
  const header = { id: "provider-1", direction: "inbound", providerFolder: "INBOX", uid: 8, uidValidity: 3, mailboxKey: "key" } as InboxEmailItem;
  const attachment = { filename: "logo.png", contentType: "image/png", cid: "logo", size: 8, partId: "2.1",
    url: "/api/email/received-attachment?mailbox=key&uid=8&validity=3&part=2.1&folder=INBOX" };
  const state = { bytes: png, downloads: [] as unknown[][], storedPath: "", conditions: [] as unknown[][], crmPart: "2.1", html: '<img src="cid:logo">' };
  const original = () => ({ ...header, html: state.html, attachments: [attachment] });
  const api = load<typeof import("../app/api/mobile/v1/inbox/image/route.ts")>("../app/api/mobile/v1/inbox/image/route.ts", {
    "@/lib/mobile/auth": { mobileJson: (body: unknown, status: number) => Response.json(body, { status }),
      withMobileWorkspace: (request: Request, handler: (viewer: object) => unknown) => request.headers.has("Authorization") ? handler(viewer) : Response.json({}, { status: 401 }) },
    "@/lib/mobile/email-thread": {
      readMobileEmailThread: (_scope: object, thread: string) => thread === "authorized" ? [header] : [],
      readMobileMessageOriginal: original,
    },
    "@/lib/data/mailboxes": { getViewerMailboxes: () => [box] },
    "@/lib/data/mailbox-sync": { mailboxSyncKey: () => "key" },
    "@/lib/mailbox-imap": { downloadMailboxAttachment: (...args: unknown[]) => { state.downloads.push(args); return { content: state.bytes }; } },
    "@/lib/data/crm-email-content": { readCrmReceivedEmail: () => ({
      email: { attachments: [{ partId: state.crmPart }] }, source: { mailbox: box, folder: "CRM", uid: 15, validity: 4 },
    }) },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({
      from: (table: string) => { assert.equal(table, "mailbox_sent_messages"); return {
        select() { return this; }, eq(...args: unknown[]) { state.conditions.push(args); return this; }, maybeSingle() { return this; },
        throwOnError() { return { data: { attachments: [{ path: state.storedPath }] } }; },
      }; },
      storage: { from: (bucket: string) => ({ download: (path: string) => { state.downloads.push([bucket, path]); return { data: new Blob([state.bytes]) }; } }) },
    }) },
    "@/lib/mobile/email-inline-images": images, "@/lib/email-files": files, "@/lib/email-provider": folders,
  });
  const get = (query: Record<string, string> = {}, authenticated = true) => {
    const params = new URLSearchParams({ mailboxId, thread: "authorized", messageId: header.id, part: "0", ...query });
    return api.GET(new Request("https://crm.example/api/mobile/v1/inbox/image?" + params, authenticated ? { headers: { Authorization: "Bearer fixture" } } : {}));
  };
  return { header, attachment, state, original, get };
}

test("protected CID images resolve through the signed-in mailbox, thread, message and part", async () => {
  const f = fixture();
  const [image] = images.mobileInlineImages(f.original(), { mailboxId, threadId: "authorized", messageId: f.header.id });
  assert.ok(image.sources.includes(f.attachment.url) && image.sources.includes("cid:logo"));
  assert.equal(new URL(image.url, "https://crm.example").pathname, "/api/mobile/v1/inbox/image");
  assert.equal((await f.get({}, false)).status, 401);
  for (const query of [{ mailboxId: recordId }, { thread: "different" }, { messageId: "different" }, { part: "1" }]) assert.equal((await f.get(query)).status, 404);
  assert.equal((await f.get({ part: "-" })).status, 400);
  assert.equal(f.state.downloads.length, 0);
  const result = await f.get();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.equal(result.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(result.headers.get("Content-Type"), "image/png");
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), png);
  assert.deepEqual(f.state.downloads, [[box, 8, 3, "2.1", "INBOX"]]);
});

test("image reads require matching provider locators, referenced attachments and recognized image bytes", async () => {
  const f = fixture();
  f.state.html = "<p>No image in this email.</p>";
  assert.equal((await f.get()).status, 404);
  f.state.html = '<img src="cid:logo">';
  const url = f.attachment.url;
  f.attachment.url = url.replace("uid=8", "uid=9");
  assert.equal((await f.get()).status, 404);
  f.attachment.url = url;
  f.attachment.size = 13 * 1024 * 1024;
  assert.equal((await f.get()).status, 413);
  assert.equal(f.state.downloads.length, 0);
  f.attachment.size = 32;
  f.state.bytes = new TextEncoder().encode("This is plain text");
  assert.equal((await f.get()).status, 415);
});

test("CRM and Sent images are read only from the authorized CRM part or the owner's stored object", async () => {
  const f = fixture();
  f.header.crmEmailId = recordId;
  f.attachment.url = "/api/email/crm-attachment?id=" + recordId + "&part=2.1";
  f.state.crmPart = "3";
  assert.equal((await f.get()).status, 404);
  f.state.crmPart = "2.1";
  assert.equal((await f.get()).status, 200);
  assert.deepEqual(f.state.downloads.pop(), [box, 15, 4, "2.1", "CRM"]);
  f.header.id = "sent-" + recordId;
  f.header.direction = "outbound";
  f.attachment.url = "/api/email/attachments/" + recordId + "/0";
  f.state.storedPath = "other/" + recordId + "/0";
  assert.equal((await f.get()).status, 404);
  assert.equal(f.state.downloads.length, 0);
  f.state.storedPath = "staff/" + recordId + "/0";
  assert.equal((await f.get()).status, 200);
  assert.deepEqual(f.state.downloads, [["mailbox-attachments", f.state.storedPath]]);
  assert.deepEqual(f.state.conditions.slice(-3), [["id", recordId], ["mailbox_id", mailboxId], ["user_id", "staff"]]);
});
