import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as policy from "../lib/ai-policy.ts";
import * as budget from "../lib/ai/budget.ts";
import * as budgetFetch from "../lib/ai/budget-fetch.ts";
import * as failure from "../lib/ai/failure-server.ts";
import * as failureClient from "../lib/ai/failure.ts";
import * as imageGeneration from "../lib/ai/image-generation.ts";
import * as imageInput from "../lib/ai/image-input.ts";

const require = createRequire(import.meta.url);
const model = "bfl/flux-kontext-pro";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2i0AAAAASUVORK5CYII=";

function load<T>(path: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (name: string) => dependencies[name] ?? require(name),
    Response, Request, Headers, AbortSignal, URL, Uint8Array,
    ...globals,
  });
  return exports as T;
}

function setup({
  signedIn = true,
  allowed = true,
  funded = true,
  providerStatus = 200,
  pricing = { image: "0.04" },
  expectedAspectRatio = "1:1",
}: {
  signedIn?: boolean;
  allowed?: boolean;
  funded?: boolean;
  providerStatus?: number;
  pricing?: Record<string, unknown>;
  expectedAspectRatio?: "1:1" | "16:9";
} = {}) {
  const viewer = { id: "trusted-member", workspaceId: "trusted-workspace" };
  let scoped = false;
  const calls: string[] = [];
  const budgetServer = load<typeof import("../lib/ai/budget-server.ts")>("../lib/ai/budget-server.ts", {
    "server-only": {},
    "../supabase/admin.ts": {
      createSupabaseAdmin: () => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          assert.equal(scoped, true);
          assert.equal(args.p_user_id, viewer.id);
          if (name === "reserve_ai_budget") {
            assert.equal(args.p_model, model);
            assert.equal(args.p_micros, 40_000);
            calls.push("reserve");
            return { data: funded ? { allowed: true, reservationId: "trusted-reservation" } : { allowed: false, reason: "credits_exhausted" } };
          }
          if (name === "read_ai_budget") return { data: { credits: { remainingMicros: 1 } } };
          assert.equal(name, "settle_ai_budget");
          assert.equal(args.p_id, "trusted-reservation");
          calls.push(`settle:${args.p_micros}`);
          return {};
        },
      }),
    },
    "./budget.ts": budget,
    "./budget-fetch.ts": budgetFetch,
  }, {
    fetch: async (input: string, init?: RequestInit) => {
      if (input === "https://ai-gateway.vercel.sh/v1/models") {
        calls.push("catalog");
        return Response.json({ data: [{ id: model, type: "image", pricing }] });
      }
      calls.push("provider");
      assert.equal(input, "https://ai-gateway.vercel.sh/v4/ai/image-model");
      assert.equal(new Headers(init?.headers).get("ai-model-id"), model);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.prompt, "Product photo");
      assert.equal(body.n, 1);
      assert.equal(body.aspectRatio, expectedAspectRatio);
      assert.equal(body.files, undefined);
      return providerStatus === 200
        ? Response.json({ images: [png] })
        : Response.json({ error: { type: "rate_limit_exceeded", message: "private provider details" } }, { status: providerStatus });
    },
  });

  const route = load<typeof import("../app/api/ai/image/route.ts")>("../app/api/ai/image/route.ts", {
    "@/lib/ai-policy": policy,
    "@/lib/ai/budget-server": budgetServer,
    "@/lib/ai/failure-server": failure,
    "@/lib/ai/image-generation": imageGeneration,
    "@/lib/ai/image-input": imageInput,
    "@/lib/ai/provider-credentials": { resolveGatewayTokenAsync: async () => "mock-gateway-token" },
    "@/lib/auth": { getWorkspaceViewer: async () => signedIn ? viewer : null },
    "@/lib/data/ai-settings": {
      requireAiFeature: async (name: string) => {
        assert.equal(scoped, true);
        assert.equal(name, "images");
        if (!allowed) throw new policy.AiPolicyError("Images are disabled.");
        return policy.defaultAiPolicy();
      },
    },
    "@/lib/workspace-context": {
      withWorkspaceViewer: async (actor: typeof viewer, run: () => Promise<Response>) => {
        assert.equal(actor, viewer);
        scoped = true;
        try { return await run(); } finally { scoped = false; }
      },
    },
  });

  function post(body: unknown = { prompt: " Product photo " }, origin = "https://crm.example.test") {
    return route.POST(new Request("https://crm.example.test/api/ai/image", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin },
      body: JSON.stringify(body),
    }));
  }

  async function postLandscape(widthHeight: string) {
    scoped = true;
    try {
      return await budgetServer.budgetedAiImageFetch(viewer.id, undefined, "16:9")("https://ai-gateway.vercel.sh/v4/ai/image-model", {
        method: "POST", headers: { "ai-model-id": model },
        body: JSON.stringify({ prompt: "Product photo", n: 1, aspectRatio: widthHeight }),
      });
    } finally { scoped = false; }
  }

  return { post, postLandscape, calls };
}

test("image generation sends a single prompt to Gateway and charges published image credits", async () => {
  const app = setup();
  const result = await app.post();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("content-type"), "image/png");
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.from(png, "base64"));
  assert.deepEqual(app.calls, ["catalog", "reserve", "provider", "settle:40000"]);
});

test("wide website images use the same fixed-price reservation for a single approved aspect ratio", async () => {
  const app = setup({ expectedAspectRatio: "16:9" });
  await assert.rejects(app.postLandscape("21:9"), /cannot be priced safely/);
  assert.deepEqual(app.calls, []);
  assert.equal((await app.postLandscape("16:9")).status, 200);
  assert.deepEqual(app.calls, ["catalog", "reserve", "provider", "settle:40000"]);
});

test("image generation rejects cross-origin, unsigned, denied, and invalid requests before provider work", async () => {
  for (const [app, body, origin, expected] of [
    [setup(), { prompt: "Product photo" }, "https://other.example.test", 403],
    [setup({ signedIn: false }), undefined, undefined, 401],
    [setup({ allowed: false }), undefined, undefined, 403],
    [setup(), { prompt: "Product photo", customerId: "private" }, undefined, 400],
  ] as const) {
    const result = await app.post(body, origin);
    assert.equal(result.status, expected);
    assert.deepEqual(app.calls, []);
  }
});

test("image generation verifies fixed pricing and does not bypass an exhausted wallet", async () => {
  const unpriced = setup({ pricing: { input: "0.01", output: "0.02" } });
  assert.equal((await unpriced.post()).status, 503);
  assert.deepEqual(unpriced.calls, ["catalog"]);
  const unfunded = setup({ funded: false });
  const result = await unfunded.post();
  assert.equal((await result.json()).diagnostic.code, "crm_credits");
  assert.deepEqual(unfunded.calls, ["catalog", "reserve"]);
});

test("a known provider rejection releases the reservation and avoids automatic generation retry", async () => {
  const app = setup({ providerStatus: 429 });
  const result = await app.post();
  assert.equal(result.status, 429);
  assert.doesNotMatch(await result.text(), /private provider details/);
  assert.deepEqual(app.calls, ["catalog", "reserve", "provider", "settle:0"]);
});

test("composer image generation stays in the originating conversation and releases previews on reset", async () => {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", { url: "https://crm.example.test" });
  const restore = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main")!);
  const previews: string[] = [];
  const requests: { signal?: AbortSignal | null; resolve: (response: Response) => void }[] = [];
  let creditsRefreshes = 0;
  let id = 0;
  const { useAiImageGeneration } = load<typeof import("../components/ui/ai-image-generation.tsx")>("../components/ui/ai-image-generation.tsx", {
    "@/components/ui/button": {},
    "@/lib/ai/failure": failureClient,
    "@/lib/ai/image-generation": imageGeneration,
    "@/lib/billing/credit-events": { notifyAiCreditsChanged: () => { creditsRefreshes++; } },
  }, {
    AbortController, File,
    URL: {
      createObjectURL: () => `blob:image-${++id}`,
      revokeObjectURL: (url: string) => previews.push(url),
    },
    fetch: (_input: string, init: RequestInit) => new Promise<Response>(resolve => {
      requests.push({ signal: init.signal, resolve });
    }),
  });
  let current!: ReturnType<typeof useAiImageGeneration>;
  function Composer({ scope }: { scope: string }) {
    current = useAiImageGeneration(scope);
    return null;
  }
  const show = (scope: string) => React.act(() => { root.render(React.createElement(Composer, { scope })); });
  const complete = () => new Response(Buffer.from(png, "base64"), { headers: { "Content-Type": "image/png" } });

  try {
    await show("first chat");
    let first!: Promise<boolean>;
    await React.act(() => { first = current.generate("First image"); });
    assert.equal(current.busy, true);

    await show("second chat");
    assert.equal(current.busy, false);
    let canceled!: Promise<boolean>;
    await React.act(() => { canceled = current.generate("Canceled image"); });
    await React.act(() => { current.cancel(); });
    assert.equal(requests[1].signal?.aborted, true);
    let replacement!: Promise<boolean>;
    await React.act(() => { replacement = current.generate("Replacement image"); });
    await React.act(async () => {
      requests[0].resolve(complete());
      requests[1].resolve(complete());
      assert.equal(await first, true);
      assert.equal(await canceled, false);
    });
    assert.equal(current.image, null);
    assert.equal(current.busy, true);

    await React.act(async () => {
      requests[2].resolve(complete());
      assert.equal(await replacement, true);
    });
    assert.equal(current.image?.url, "blob:image-2");
    await React.act(() => { current.reset(); });
    assert.deepEqual(previews, ["blob:image-2"]);
    await show("first chat");
    assert.equal(current.image?.url, "blob:image-1");
    assert.equal(creditsRefreshes, 3);
  } finally {
    await React.act(() => { root.unmount(); });
    dom.window.close();
    for (const [key, descriptor] of restore) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
  assert.deepEqual(previews, ["blob:image-2", "blob:image-1"]);
});
