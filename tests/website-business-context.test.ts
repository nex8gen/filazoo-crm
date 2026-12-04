import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";
import { defaultAiPolicy, type AiPolicy } from "../lib/ai-policy.ts";
import type { WebsiteBusinessContext } from "../lib/data/website-business-context.ts";
import { workspaceFetch } from "../lib/supabase/workspace-fetch.ts";
import { currentWorkspaceContext, withWorkspaceViewer } from "../lib/workspace-context.ts";

const source = readFileSync(new URL("../lib/data/website-business-context.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const studio = { workspaceId: "5c7db15c-21a9-4f23-8b49-848bee10bd88", id: "studio-admin" };
const workshop = { workspaceId: "e2a2d33c-71c4-4a1a-8489-959f31ce5a70", id: "workshop-admin" };

function reader(fetcher: typeof fetch) {
  const exports = {} as { loadWebsiteBusinessContext: (policy: AiPolicy) => Promise<WebsiteBusinessContext> };
  const sources: Record<string, unknown> = {
    "server-only": {},
    "../supabase/admin.ts": {
      createSupabaseAdmin: () => createClient("https://business.supabase.test", "synthetic-key", {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { fetch: workspaceFetch(async () => currentWorkspaceContext() ?? null, fetcher) },
      }),
    },
    "../workspace-context.ts": { currentWorkspaceContext },
  };
  vm.runInNewContext(code, { exports, require: (name: string) => sources[name], Error });
  return exports.loadWebsiteBusinessContext;
}

test("website business context skips forbidden sources without issuing a product request", async () => {
  const load = reader(async () => assert.fail("The product catalog is disabled."));
  const policy = { ...defaultAiPolicy(), businessContext: "  Made-to-order seating  " };
  policy.data.products = false;
  assert.equal((await load(policy)).description, "Made-to-order seating");
  assert.equal((await load(policy)).products, undefined);
  policy.data.settings = false;
  assert.equal((await load(policy)).description, undefined);
  policy.data.settings = true;
  policy.data.knowledge = false;
  assert.equal((await load(policy)).description, undefined);
  policy.enabled = false;
  policy.data.products = true;
  assert.equal((await load(policy)).products, undefined);
});

test("website product references use the active shared catalog and the authenticated workspace", async () => {
  const scopes: string[] = [];
  const load = reader(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/products");
    assert.equal(url.searchParams.get("select"), "name,material");
    assert.equal(url.searchParams.get("active"), "eq.true");
    assert.equal(url.searchParams.get("sku"), "not.ilike.SAMPLE-%");
    assert.equal(url.searchParams.get("name"), "not.ilike.[sample]%");
    assert.equal(url.searchParams.get("limit"), "80");
    assert.equal(init?.cache, "no-store");
    const headers = new Headers(init?.headers);
    const workspace = headers.get("x-crm-workspace-id");
    const viewer = workspace === studio.workspaceId ? studio : workshop;
    assert.equal(workspace, viewer.workspaceId);
    assert.equal(headers.get("x-crm-user-id"), viewer.id);
    scopes.push(viewer.id);
    return Response.json(viewer === studio ? [
      { name: " Dining chair ", material: " Oak ", price: 450, inventory: 30, description: "Private product notes" },
      { name: "Dining chair", material: "oak" },
      { name: "   ", material: "Invalid product" },
    ] : [{ name: "Cabinet", material: "" }]);
  });
  const [first, second] = await Promise.all([
    withWorkspaceViewer(studio, () => load(defaultAiPolicy())),
    withWorkspaceViewer(workshop, () => load(defaultAiPolicy())),
  ]);
  assert.deepEqual(scopes.sort(), [studio.id, workshop.id]);
  assert.equal(JSON.stringify(first), '{"products":[{"name":"Dining chair","material":"Oak"}]}');
  assert.equal(JSON.stringify(second), '{"products":[{"name":"Cabinet"}]}');
  await assert.rejects(load(defaultAiPolicy()), /workspace viewer is required/);
  assert.equal(scopes.length, 2);
});

test("website product context bounds the number and length of product references", async () => {
  const load = reader(async () => Response.json(Array.from({ length: 80 }, (_, index) => ({
    name: `Product ${index} ${"detail ".repeat(30)}`,
    material: "material ".repeat(30),
  }))));
  const { products } = await withWorkspaceViewer(studio, () => load(defaultAiPolicy()));
  assert.equal(products?.length, 40);
  assert.equal(products[0].name.length, 160);
  assert.equal(products[0].material?.length, 80);
});

test("an unavailable product catalog does not block saved business guidance", async () => {
  const load = reader(async () => Response.json({ code: "42501", message: "Catalog unavailable" }, { status: 403 }));
  const policy = { ...defaultAiPolicy(), businessContext: "Custom furniture for hospitality" };
  const result = await withWorkspaceViewer(studio, () => load(policy));
  assert.equal(result.description, policy.businessContext);
  assert.equal(result.products, undefined);
});
