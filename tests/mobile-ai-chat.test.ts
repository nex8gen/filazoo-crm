import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import type { WorkspaceViewer } from "../lib/auth.ts";
import * as policyRules from "../lib/ai-policy.ts";
import * as imageInput from "../lib/ai/image-input.ts";
import * as imageGeneration from "../lib/ai/image-generation.ts";
import * as failureServer from "../lib/ai/failure-server.ts";
import * as workspaceContext from "../lib/workspace-context.ts";

const member: WorkspaceViewer = {
  id: "db43847a-b7da-4d0c-9d3e-8e1da4dd650e", role: "operator", email: null, displayName: "Sales",
  workspaceId: "13cd9c30-0847-4c01-aecb-e1a45e292aab", workspaceName: "Workspace",
  ownerId: "ce644a79-b78d-4c81-b880-88b489f0d182", subscriptionActive: true,
};
const admin = { ...member, role: "admin" as const, id: member.ownerId };
const messages = [
  { role: "user", content: "Which deals are open?" },
  { role: "assistant", content: "Prior account details" },
  { role: "user", content: "Review this note.", files: [{ name: "note.txt", mediaType: "text/plain", dataUrl: "data:text/plain;base64,dGVzdA==" }] },
];
const source = { id: "S1", label: "Company", url: "https://company.example", recordedAt: "2026-12-11T00:00:00Z" };
function incoming(body: unknown, path = "/api/mobile/v1/ai/chat") {
  const real = new Request(`https://crm.test${path}`, {
    method: "POST", headers: { authorization: "Bearer example", cookie: "session=other", "X-AI-Background-Turn": "1" },
    body: JSON.stringify(body),
  });
  // Next's route launcher can supply a Request whose private fields belong to a
  // different class than the route bundle's global Request constructor.
  class LauncherRequest {
    #state = real;
    get url() { return this.#state.url; }
    get method() { return this.#state.method; }
    get headers() { return this.#state.headers; }
    get body() { return this.#state.body; }
  }
  Object.setPrototypeOf(LauncherRequest.prototype, Request.prototype);
  return new LauncherRequest() as unknown as Request;
}

test("Ein chat binds each bearer identity to nested CRM reads and forwards only permitted messages and tools", async t => {
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: "https://mobile-ai-test.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", SUPABASE_SECRET_KEY: "sb_secret_test",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const { getWorkspaceViewer, requireWorkspaceMember } = await import("../lib/auth.ts");
  const { mobileChatResponse, mobileImageResponse } = await import("../lib/mobile/ai.ts");
  await Promise.all([member, admin].map(async viewer => {
    const response = await mobileChatResponse(incoming({ language: "zh-CN", messages, webSearch: true }), viewer, async request => {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(await getWorkspaceViewer(), viewer);
      assert.equal(await requireWorkspaceMember([viewer.role]), viewer);
      assert.equal(request.headers.has("authorization"), false);
      assert.equal(request.headers.has("cookie"), false);
      assert.equal(request.headers.has("X-AI-Background-Turn"), false);
      assert.deepEqual(await request.json(), {
        language: "zh-CN", webSearch: true, mode: "analyze", approvalMode: "ask", pathname: "/", pageLabel: "CRM workspace", pageText: "",
        messages: viewer.role === "admin" ? messages : messages.slice(-1),
      });
      return Response.json({ output: "Analysis", research: { sources: [source], privateDetail: "internal" }, actions: [] });
    });
    assert.deepEqual(await response.json(), { output: "Analysis", research: { sources: [source] } });
    assert.match(response.headers.get("vary") ?? "", /Authorization, X-Workspace-Id/i);
  }));
  const unexpected = async () => { throw new Error("Invalid input reached assistant"); };
  assert.equal((await mobileChatResponse(incoming({ messages, mode: "work" }), member, unexpected)).status, 400);
  assert.equal((await mobileChatResponse(incoming({ messages, pageContext: { companyId: "123" } }), member, unexpected)).status, 400);
  const oversized = incoming({ messages });
  oversized.headers.set("content-length", "4300001");
  assert.equal((await mobileChatResponse(oversized, member, unexpected)).status, 413);
  const errorResponse = await mobileChatResponse(incoming({ messages }), member, async () => Response.json({ error: "Workspace chat is off" }, { status: 403 }));
  assert.equal(errorResponse.status, 403);
  assert.deepEqual(await errorResponse.json(), { error: "Workspace chat is off" });
  const image = await mobileImageResponse(incoming({ prompt: "A red spool" }, "/api/mobile/v1/ai/image"), member, async request => {
    assert.equal(await getWorkspaceViewer(), member);
    assert.deepEqual(await request.json(), { prompt: "A red spool" });
    assert.equal(request.headers.get("origin"), "https://crm.test");
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } });
  });
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), new Uint8Array([1, 2, 3]));
});

test("mobile AI routes expose image generation only when allowed and proxy generated image bytes", async () => {
  const { mobileImageResponse } = await import("../lib/mobile/ai.ts");
  const policy = policyRules.defaultAiPolicy();
  let viewer: WorkspaceViewer | null = member;
  let failSettings = false;
  let generatedPrompt = "";
  class NoImageGeneratedError extends Error {
    static isInstance(error: unknown) { return error instanceof NoImageGeneratedError; }
  }
  const settings = {
    requireAiFeature: async (feature: "chat" | "images") => {
      policyRules.assertAiFeature(policy, feature);
      if (feature === "images" && !policy.features.chat && !policy.features.agent) {
        throw new policyRules.AiPolicyError("Workspace AI conversations are disabled.");
      }
      return policy;
    },
    getAiSettings: async () => {
      if (failSettings) throw new Error("settings offline");
      return { policy };
    },
  };
  const bindings: Record<string, unknown> = {
    zod: { z },
    ai: {
      NoImageGeneratedError,
      createGateway: () => ({ image: (model: string) => model }),
      generateImage: async ({ prompt }: { prompt: string }) => {
        generatedPrompt = prompt;
        return { image: { mediaType: "image/png", uint8Array: new Uint8Array([137, 80, 78, 71]) } };
      },
    },
    "@/lib/auth": { getWorkspaceViewer: async () => viewer, withWorkspaceViewer: workspaceContext.withWorkspaceViewer },
    "@/lib/ai/budget-server": { IMAGE_GENERATION_MODEL: "test-image-model", budgetedAiImageFetch: () => fetch },
    "@/lib/ai/failure-server": failureServer,
    "@/lib/ai/image-generation": imageGeneration,
    "@/lib/ai/image-input": imageInput,
    "@/lib/ai/provider-credentials": { resolveGatewayTokenAsync: async () => "test-gateway-token" },
    "@/lib/ai-policy": policyRules,
    "@/lib/data/ai-settings": settings,
    "@/lib/workspace-context": workspaceContext,
    "@/lib/mobile/auth": {
      mobileJson: (body: unknown, status = 200) => Response.json(body, {
        status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization, X-Workspace-Id" },
      }),
      withMobileWorkspace: async (request: Request, handle: (viewer: WorkspaceViewer) => Promise<Response>) => {
        if (!viewer) return Response.json({ error: "Sign in", code: "UNAUTHENTICATED" }, { status: 401 });
        return workspaceContext.withWorkspaceViewer(viewer, () => handle(viewer));
      },
    },
    "@/lib/mobile/ai": { mobileImageResponse },
  };
  function loadRoute(path: string) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const exports: Record<string, unknown> = {};
    vm.runInNewContext(compiled, {
      exports,
      require: (name: string) => {
        if (name in bindings) return bindings[name];
        throw new Error(`Unexpected import ${name} in ${path}`);
      },
      Request, Response, Headers, URL, Uint8Array, AbortSignal, DOMException, TextDecoder, console,
    });
    return exports;
  }
  bindings["@/app/api/ai/image/route"] = loadRoute("app/api/ai/image/route.ts");
  const toolsRoute = loadRoute("app/api/mobile/v1/ai/tools/route.ts") as { GET: (req: Request) => Promise<Response> };
  const imageRoute = loadRoute("app/api/mobile/v1/ai/image/route.ts") as { POST: (req: Request) => Promise<Response>; maxDuration: number };
  const imageUrl = "https://crm.test/api/mobile/v1/ai/image";
  const toolsUrl = "https://crm.test/api/mobile/v1/ai/tools";

  assert.equal(imageRoute.maxDuration, 90);
  assert.deepEqual(await (await toolsRoute.GET(new Request(toolsUrl))).json(), {
    chat: true, attachments: true, webSearch: true, createImage: true,
  });

  viewer = null;
  assert.equal((await imageRoute.POST(new Request(imageUrl, { method: "POST", body: JSON.stringify({ prompt: "Spool" }) }))).status, 401);
  viewer = member;
  const response = await imageRoute.POST(new Request(imageUrl, { method: "POST", body: JSON.stringify({ prompt: "A red spool" }) }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("vary") ?? "", /Authorization, X-Workspace-Id/i);
  assert.equal(generatedPrompt, "A red spool");
  assert.deepEqual(Array.from(new Uint8Array(await response.arrayBuffer())), [137, 80, 78, 71]);

  policy.features.images = false;
  assert.deepEqual(await (await toolsRoute.GET(new Request(toolsUrl))).json(), {
    chat: true, attachments: false, webSearch: true, createImage: false,
  });
  assert.equal((await imageRoute.POST(new Request(imageUrl, { method: "POST", body: JSON.stringify({ prompt: "A red spool" }) }))).status, 403);

  policy.features.images = true;
  policy.features.chat = false;
  policy.features.webSearch = false;
  policy.features.agent = true;
  assert.deepEqual(await (await toolsRoute.GET(new Request(toolsUrl))).json(), {
    chat: false, attachments: false, webSearch: false, createImage: true,
  });
  policy.enabled = false;
  assert.deepEqual(await (await toolsRoute.GET(new Request(toolsUrl))).json(), {
    chat: false, attachments: false, webSearch: false, createImage: false,
  });
  failSettings = true;
  assert.equal((await toolsRoute.GET(new Request(toolsUrl))).status, 503);
});
