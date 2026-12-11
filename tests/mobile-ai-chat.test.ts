import assert from "node:assert/strict";
import test from "node:test";
import type { WorkspaceViewer } from "../lib/auth.ts";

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
function incoming(body: unknown) {
  return new Request("https://crm.test/api/mobile/v1/ai/chat", {
    method: "POST", headers: { authorization: "Bearer example", cookie: "session=other", "X-AI-Background-Turn": "1" },
    body: JSON.stringify(body),
  });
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
  const image = await mobileImageResponse(incoming({ prompt: "A red spool" }), member, async request => {
    assert.equal(await getWorkspaceViewer(), member);
    assert.deepEqual(await request.json(), { prompt: "A red spool" });
    assert.equal(request.headers.get("origin"), "https://crm.test");
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } });
  });
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), new Uint8Array([1, 2, 3]));
});
