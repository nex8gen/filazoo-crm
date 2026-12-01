import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as failure from "../lib/ai/failure-server.ts";
import { checkGatewayAdmission, fetchGatewayCredits, gatewayCreditAvailability } from "../lib/ai/gateway-health.ts";
import { currentWorkspaceContext, withWorkspaceViewer } from "../lib/workspace-context.ts";

test("AI availability requires a workspace administrator and returns statuses only", async () => {
  const viewer = { id: "admin-user", workspaceId: "a1111111-1111-4111-8111-111111111111" };
  const secret = "synthetic-gateway-credential";
  const calls: string[] = [];
  let authorized = false;

  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://ai-gateway.vercel.sh");
    assert.equal(init?.method ?? "GET", "GET");
    assert.equal(init?.body, undefined);
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${secret}`);
    calls.push(url.pathname + url.search);
    if (url.pathname === "/v1/credits") {
      return Response.json({ balance: "14.75", token_pass: { remaining: "0.25" }, total_used: "200.50" });
    }
    assert.equal(url.pathname + url.search, "/v1/models?include_availability");
    return Response.json({ request_context_availability: { http: { status: "available" } }, data: [{ id: "private-model" }] });
  };

  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async (roles: string[]) => {
      assert.deepEqual(Array.from(roles), ["admin"]);
      if (!authorized) throw new Error("Access denied");
      return viewer;
    } },
    "@/lib/ai/provider-credentials": { resolveGatewayToken: () => { calls.push("credentials"); return secret; } },
    "@/lib/ai/gateway-health": {
      fetchGatewayCredits: (token: string) => fetchGatewayCredits(token, { fetcher }),
      checkGatewayAdmission: (token: string) => checkGatewayAdmission(token, { fetcher }),
      gatewayCreditAvailability,
    },
    "@/lib/ai/failure-server": failure,
    "@/lib/workspace-context": { withWorkspaceViewer },
    "@/lib/data/ai-settings": { getAiSettings: async () => {
      calls.push("workspace settings");
      assert.deepEqual(currentWorkspaceContext(), { workspaceId: viewer.workspaceId, userId: viewer.id });
      return { policy: { enabled: true }, workspaceId: viewer.workspaceId };
    } },
  };
  const source = readFileSync(new URL("../app/settings/ai-availability-actions.ts", import.meta.url), "utf8");
  const api = {} as typeof import("../app/settings/ai-availability-actions.ts");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  vm.runInNewContext(outputText, { exports: api, require: (name: string) => dependencies[name], process: { env: { AI_GATEWAY_API_KEY: secret } } });

  await assert.rejects(api.checkAiAvailability(), /Access denied/);
  assert.deepEqual(calls, []);

  authorized = true;
  const result = await api.checkAiAvailability();
  assert.deepEqual(calls.sort(), ["/v1/credits", "/v1/models?include_availability", "credentials", "workspace settings"]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    workspaceEnabled: true,
    gateway: { credentials: "api-key", admission: "available", credits: { balance: "available", tokenPass: "available" } },
  });
});
