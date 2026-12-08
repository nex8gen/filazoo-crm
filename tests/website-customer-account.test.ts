import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { portalEmail } from "../lib/customer-portal-crypto.ts";
import { passwordRequirementsError, passwordSchema } from "../lib/password.ts";
import { currentWorkspaceContext, withWorkspaceContext } from "../lib/workspace-context.ts";
import { workspaceIdSchema } from "../lib/workspaces.ts";

const require = createRequire(import.meta.url);
const storefront = "https://store.example.com";
const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

test("storefront auth requires the correct origin and workspace's published website", async () => {
  const events: unknown[][] = [];
  let published = false;
  let limited = false;
  class PortalError extends Error {
    readonly status: number;
    constructor(message: string, status = 400) { super(message); this.status = status; }
  }
  function load<T>(path: string, imports: Record<string, unknown>): T {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    vm.runInNewContext(outputText, { exports, Buffer, process: { env: {} }, Response, URL, TextDecoder, require: (name: string) => imports[name] ?? require(name) });
    return exports as T;
  }
  const { POST } = load<typeof import("../app/api/customer/website-account/route.ts")>("app/api/customer/website-account/route.ts", {
    "@/lib/customer-portal-crypto": { portalEmail },
    "@/lib/data/customer-portal": {
      PortalError,
      portalError: (error: PortalError) => Response.json({ error: error.message }, { status: error.status }),
      portalHeaders: { "Cache-Control": "private, no-store" },
      portalLimit: async (key: string) => {
        assert.equal(currentWorkspaceContext()?.workspaceId, workspaceId);
        events.push(["limit", key]);
        if (limited) throw new PortalError("Too many attempts.", 429);
      },
    },
    "@/lib/data/portal-domain-routing": {
      assertPortalWorkspaceHost: async (_request: Request, id: string) => {
        if (id !== workspaceId) throw new Error("Different workspace");
      },
    },
    "@/lib/data/public-website": { readPublicWebsitePublication: async () => ({ status: published ? "published" : "unpublished" }) },
    "@/lib/data/website-customer-account": {
      openWebsiteCustomerSession: async (...args: unknown[]) => {
        assert.equal(currentWorkspaceContext()?.workspaceId, workspaceId);
        events.push(["open", ...args]);
      },
      closeWebsiteCustomerSession: async (id: string) => events.push(["close", id]),
    },
    "@/lib/password": { passwordRequirementsError, passwordSchema },
    "@/lib/website-account-request": load("lib/website-account-request.ts", { "server-only": {}, "./data/customer-portal": { PortalError } }),
    "@/lib/workspace-context": { withWorkspaceContext },
    "@/lib/workspaces": { workspaceIdSchema },
  });

  const credentials = { workspaceId: workspaceId.toUpperCase(), action: "sign-up", email: " Buyer@Example.COM ", password: "CorrectPass!123" };
  const submit = (body: unknown, origin = storefront, site = "same-origin") => POST(new Request(`${storefront}/api/customer/website-account`, {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", origin, "sec-fetch-site": site },
  }));
  assert.equal((await submit(credentials, "https://different.example.com")).status, 403);
  assert.equal((await submit(credentials, storefront, "same-site")).status, 403);
  assert.equal((await submit({ ...credentials, workspaceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" })).status, 403);
  assert.equal((await submit(credentials)).status, 404);
  assert.deepEqual(events, []);

  published = true;
  assert.equal((await submit({ ...credentials, password: "weak" })).status, 400);
  assert.equal((await submit({ ...credentials, email: "a".repeat(4096) })).status, 413);
  assert.deepEqual(events, []);
  const response = await submit(credentials);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(events, [
    ["limit", "website-account:sign-up:email:buyer@example.com"],
    ["open", workspaceId, "sign-up", "buyer@example.com", credentials.password],
  ]);

  limited = true;
  assert.equal((await submit({ ...credentials, action: "sign-in" })).status, 429);
  assert.deepEqual(events.slice(2), [["limit", "website-account:sign-in:email:buyer@example.com"]]);
  published = false;
  assert.equal((await submit({ workspaceId, action: "sign-out" })).status, 200);
  assert.deepEqual(events.at(-1), ["close", workspaceId]);
});
