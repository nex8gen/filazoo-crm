import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { portalHash, portalToken } from "../lib/customer-portal-crypto.ts";
import { currentWorkspaceContext, withWorkspaceContext } from "../lib/workspace-context.ts";
import { workspaceIdSchema } from "../lib/workspaces.ts";

const require = createRequire(import.meta.url);
const workspace = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const differentWorkspace = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const messageId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const origin = "https://store.example.com";
const endpoint = origin + "/api/customer/website-chat";
const portalHeaders = { "Cache-Control": "private, no-store" };

class PortalError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function load<T>(file: string, imports: Record<string, unknown>): T {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports, Buffer, Response, URL, TextDecoder, process: { env: { NODE_ENV: "production" } },
    require: (name: string) => imports[name] ?? require(name),
  });
  return exports as T;
}

test("guest chat only reads and sends on the correct published storefront with chat enabled", async () => {
  let published = false;
  let visible = false;
  const reads: string[] = [];
  const sends: unknown[][] = [];
  const { GET, POST } = load<typeof import("../app/api/customer/website-chat/route.ts")>("app/api/customer/website-chat/route.ts", {
    "@/lib/data/customer-portal": {
      PortalError, portalHeaders,
      portalError: (error: PortalError) => Response.json({ error: error.message }, { status: error.status, headers: portalHeaders }),
    },
    "@/lib/data/portal-domain-routing": {
      assertPortalWorkspaceHost: async (_request: Request, id: string) => {
        if (id !== workspace) throw new Error("Different workspace");
      },
    },
    "@/lib/data/public-website": { readPublicWebsitePublication: async () => ({ status: published ? "published" : "unpublished", design: { visible } }) },
    "@/lib/data/website-guest-chat": {
      readWebsiteGuestChat: async (id: string) => {
        assert.equal(id, currentWorkspaceContext()?.workspaceId);
        reads.push(id);
        return [];
      },
      sendWebsiteGuestMessage: async (id: string, ...args: unknown[]) => {
        assert.equal(id, currentWorkspaceContext()?.workspaceId);
        sends.push([id, ...args]);
        return [];
      },
    },
    "@/lib/portal-website-design": { portalWebsiteDesign: (design: unknown) => design, websiteChatEnabled: (design: { visible: boolean }) => design.visible },
    "@/lib/website-account-request": load("lib/website-account-request.ts", { "server-only": {}, "./data/customer-portal": { PortalError } }),
    "@/lib/workspace-context": { withWorkspaceContext },
    "@/lib/workspaces": { workspaceIdSchema },
  });
  const read = (workspaceId = workspace, site = "same-origin") => GET(new Request(endpoint + "?workspaceId=" + workspaceId, {
    headers: { "sec-fetch-site": site },
  }));
  const send = (body: string, workspaceId = workspace, requestOrigin = origin) => POST(new Request(endpoint, {
    method: "POST", body: JSON.stringify({ workspaceId, id: messageId, body }),
    headers: { origin: requestOrigin, "content-type": "application/json", "sec-fetch-site": "same-origin" },
  }));

  assert.equal((await read()).status, 404);
  published = true;
  assert.equal((await read()).status, 404);
  assert.equal((await send("Hello")).status, 404);
  visible = true;
  assert.equal((await read(differentWorkspace)).status, 403);
  assert.equal((await read(workspace, "same-site")).status, 403);
  assert.equal((await send("Hello", differentWorkspace)).status, 403);
  assert.equal((await send("Hello", workspace, "https://other.example.com")).status, 403);
  assert.equal((await send("")).status, 400);
  assert.equal((await send("a\0b")).status, 400);
  assert.equal((await send("x".repeat(25_000))).status, 413);
  assert.deepEqual(reads, []);
  assert.deepEqual(sends, []);

  const response = await read(workspace.toUpperCase());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { messages: [] });
  const message = "您好".repeat(2000);
  assert.equal((await send(message)).status, 200);
  assert.deepEqual(reads, [workspace]);
  assert.deepEqual(sends, [[workspace, messageId, message, undefined]]);
});

test("guest chat issues a scoped HttpOnly cookie and reads only its matching unexpired thread", async () => {
  const tokens = new Map<string, string>();
  const thread = { id: messageId, expires_at: new Date(Date.now() + 60_000).toISOString() };
  const constraints: unknown[][] = [];
  const message = { id: messageId, sender: "staff", body: "Hello", created_at: new Date().toISOString() };
  const { readWebsiteGuestChat, sendWebsiteGuestMessage } = load<typeof import("../lib/data/website-guest-chat.ts")>("lib/data/website-guest-chat.ts", {
    "server-only": {},
    "next/headers": { cookies: async () => ({
      get: (key: string) => ({ value: tokens.get(key) }),
      set: (key: string, value: string, attributes: Record<string, unknown>) => {
        assert.equal(attributes.httpOnly, true);
        assert.equal(attributes.secure, true);
        assert.equal(attributes.path, "/api/customer/website-chat");
        assert.equal(attributes.sameSite, "strict");
        tokens.set(key, value);
      },
    }) },
    "../customer-portal-crypto": { portalHash, portalToken },
    "./customer-portal": { PortalError, portalLimit: async () => undefined },
    "../supabase/admin": { createSupabaseAdmin: () => ({
      from: (table: string) => {
        const builder = {
          select: () => builder,
          eq: (col: string, val: string) => { constraints.push([table, col, val]); return builder; },
          maybeSingle: () => Promise.resolve({ data: thread }),
          order: () => builder, limit: () => builder,
          returns: () => Promise.resolve({ data: [message] }),
        };
        return builder;
      },
    }) },
  });

  await assert.rejects(sendWebsiteGuestMessage(workspace, messageId, "Hello"), { name: "Error", status: 409 });
  assert.equal((await readWebsiteGuestChat(workspace)).length, 0);
  const token = [...tokens.values()][0];
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(await readWebsiteGuestChat(workspace), [message]);
  assert.deepEqual(constraints, [
    ["website_chat_threads", "workspace_id", workspace], ["website_chat_threads", "token_hash", portalHash(token)],
    ["website_chat_messages", "workspace_id", workspace], ["website_chat_messages", "thread_id", thread.id],
  ]);
  assert.equal((await readWebsiteGuestChat(differentWorkspace)).length, 0);
  assert.equal(constraints.length, 4);
  assert.equal(tokens.size, 2);

  thread.expires_at = new Date(Date.now() - 60_000).toISOString();
  assert.equal((await readWebsiteGuestChat(workspace)).length, 0);
  assert.equal(constraints.length, 6);
  assert.notEqual([...tokens.values()][0], token);
});
