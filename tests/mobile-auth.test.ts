import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { currentWorkspaceContext } from "../lib/workspace-context.ts";

const origin = "https://mobile-auth-test.supabase.co";
const workspaceId = "13cd9c30-0847-4c01-aecb-e1a45e292aab";
const otherWorkspaceId = "9c7d687c-6df5-40fb-8500-2d75183f0f37";
const userId = "db43847a-b7da-4d0c-9d3e-8e1da4dd650e";
const sessionId = "17878bf5-b93f-4b3f-8255-820eb3a17ac6";
const keyId = "mobile-test-key";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function jwt(claims: object = {}) {
  const input = `${encode({ alg: "ES256", kid: keyId })}.${encode({
    sub: userId, session_id: sessionId, aud: "authenticated", role: "authenticated", iss: `${origin}/auth/v1`,
    exp: Math.floor(Date.now() / 1000) + 300, aal: "aal1", ...claims,
  })}`;
  const signature = sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${input}.${signature.toString("base64url")}`;
}

function request(token: string | null = jwt(), workspace: string | null = workspaceId) {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (workspace) headers.set("X-Workspace-Id", workspace);
  return new Request("https://crm.example.invalid/api/mobile/v1/session", { headers });
}

test("mobile authorization checks verified claims, revocation, MFA, workspace, role and subscription", async (t) => {
  const testEnv = { NEXT_PUBLIC_SUPABASE_URL: origin, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", SUPABASE_SECRET_KEY: "sb_secret_test" };
  for (const [name, value] of Object.entries(testEnv)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }

  const row = {
    id: userId, email: "staff@example.invalid", user_metadata: null, role: "viewer", display_name: "CRM Staff",
    workspace_id: workspaceId, workspace_name: "Filazoo Test", owner_id: userId, activated_at: "2026-01-01T00:00:00Z",
    subscription_active: true, mfa_required: false,
  };
  let revoked = false;
  let sessionReads = 0;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin, origin);
    if (url.pathname === "/auth/v1/.well-known/jwks.json") {
      return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), alg: "ES256", kid: keyId, use: "sig" }] });
    }
    if (url.pathname === "/rest/v1/rpc/read_secure_workspace_session") {
      sessionReads++;
      assert.equal(init?.cache, "no-store");
      assert.equal(new Headers(init?.headers).get("x-crm-control"), "1");
      const input = JSON.parse(String(init?.body));
      assert.equal(input.p_user_id, userId);
      assert.equal(input.p_session_id, sessionId);
      if (revoked) return Response.json([]);
      if (input.p_workspace_id === otherWorkspaceId) return Response.json([{ ...row, workspace_id: null }]);
      assert.ok(input.p_workspace_id === workspaceId || input.p_workspace_id === null);
      return Response.json([row]);
    }
    assert.equal(url.pathname, "/rest/v1/workspace_members");
    assert.equal(url.searchParams.get("user_id"), `eq.${userId}`);
    assert.equal(url.searchParams.get("activated_at"), "not.is.null");
    return Response.json([{ role: row.role, workspaces: { id: workspaceId, name: row.workspace_name } }]);
  });

  const { mobileJson, readMobileSession, withMobileWorkspace } = await import("../lib/mobile/auth.ts");
  const failIfCalled = () => assert.fail("CRM callback ran without authorization");
  async function expectError(response: Response, status: number, code: string) {
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal((await response.json()).code, code);
  }

  await expectError(await readMobileSession(request(null)), 401, "UNAUTHENTICATED");
  await expectError(await readMobileSession(request(jwt({ exp: 1 }))), 401, "UNAUTHENTICATED");
  await expectError(await readMobileSession(request(jwt({ iss: "https://other.invalid/auth/v1" }))), 401, "UNAUTHENTICATED");
  await expectError(await withMobileWorkspace(request(jwt(), null), failIfCalled), 400, "WORKSPACE_REQUIRED");
  assert.equal(sessionReads, 0);

  const session = await readMobileSession(request(jwt(), null));
  assert.equal(session.status, 200);
  assert.match(session.headers.get("vary") ?? "", /Authorization, X-Workspace-Id/i);
  assert.deepEqual(await session.json(), {
    user: { id: userId, email: row.email, displayName: row.display_name },
    workspace: { id: workspaceId, name: row.workspace_name, role: "viewer", subscriptionActive: true },
    workspaces: [{ id: workspaceId, name: row.workspace_name, role: "viewer" }],
  });

  await expectError(await readMobileSession(request(jwt(), otherWorkspaceId)), 403, "WORKSPACE_ACCESS_DENIED");
  await expectError(await withMobileWorkspace(request(), failIfCalled, ["operator"]), 403, "WORKSPACE_ACCESS_DENIED");
  row.subscription_active = false;
  await expectError(await withMobileWorkspace(request(), failIfCalled), 403, "SUBSCRIPTION_REQUIRED");
  row.subscription_active = true;
  row.mfa_required = true;
  await expectError(await withMobileWorkspace(request(), failIfCalled), 403, "MFA_REQUIRED");

  const elevated = request(jwt({ aal: "aal2" }));
  const scoped = await withMobileWorkspace(elevated, (viewer) => {
    assert.equal(viewer.role, "viewer");
    assert.deepEqual(currentWorkspaceContext(), { workspaceId, userId });
    return mobileJson({ ok: true });
  });
  assert.equal(scoped.status, 200);
  assert.deepEqual(await scoped.json(), { ok: true });

  revoked = true;
  await expectError(await withMobileWorkspace(elevated, failIfCalled), 401, "UNAUTHENTICATED");
});
