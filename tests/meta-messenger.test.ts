import test from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_APP_URL ??= "https://crm.test";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://meta-timeout.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
process.env.META_FACEBOOK_PAGE_ID ??= "page-123";
process.env.META_FACEBOOK_PAGE_ACCESS_TOKEN ??= "token-123";

const { buildMetaSignature, normalizeMetaPayload, verifyMetaSignature } = await import("../lib/meta-messenger.ts");

test("buildMetaSignature creates the expected Meta HMAC SHA256 digest", () => {
  const body = JSON.stringify({ object: "page" });
  const digest = buildMetaSignature("crm-secret", body);
  assert.equal(digest, "baf6b0a2832a77c2350490717bd8fdc6efdb6aaca977dc1c1f293fd6e67ba252");
  assert.equal(verifyMetaSignature("crm-secret", body, `sha256=${digest}`), true);
  assert.equal(verifyMetaSignature("wrong-secret", body, `sha256=${digest}`), false);
});

test("normalizeMetaPayload extracts an inbound Facebook Messenger message", () => {
  const payload = {
    object: "page",
    entry: [{
      id: "page-123",
      time: 1710000000000,
      messaging: [{
        sender: { id: "psid-456" },
        recipient: { id: "page-123" },
        timestamp: 1710000000000,
        message: { mid: "mid.abc123", text: "Hi, is this still available?" },
      }],
    }],
  };

  const result = normalizeMetaPayload(payload);
  assert.equal(result.leads.length, 0);
  assert.deepEqual(result.messages, [{
    id: "mid.abc123",
    threadId: "psid-456",
    pageId: "page-123",
    senderId: "psid-456",
    recipientId: "page-123",
    direction: "inbound",
    type: "text",
    body: "Hi, is this still available?",
    timestamp: "2024-03-09T16:00:00.000Z",
    customerName: "psid-456",
    rawPayload: payload.entry[0].messaging[0],
    channel: "facebook",
  }]);
});

test("normalizeMetaPayload extracts an inbound Instagram message", () => {
  const event = {
    sender: { id: "igsid-456" },
    recipient: { id: "ig-account-123" },
    timestamp: 1710000000000,
    message: { mid: "ig-mid.abc123", text: "Do you ship to France?" },
  };
  const result = normalizeMetaPayload({ object: "instagram", entry: [{ id: "ig-account-123", messaging: [event] }] });

  assert.equal(result.leads.length, 0);
  assert.deepEqual(result.messages, [{
    id: "ig-mid.abc123",
    threadId: "igsid-456",
    pageId: "ig-account-123",
    senderId: "igsid-456",
    recipientId: "ig-account-123",
    direction: "inbound",
    type: "text",
    body: "Do you ship to France?",
    timestamp: "2024-03-09T16:00:00.000Z",
    customerName: "igsid-456",
    rawPayload: event,
    channel: "instagram",
  }]);
});

test("normalizeMetaPayload extracts Page leadgen events", () => {
  const value = {
    leadgen_id: "lead-1",
    page_id: "page-123",
    form_id: "form-2",
    ad_id: "ad-3",
    adgroup_id: "campaign-4",
    created_time: 1710000000,
  };
  const result = normalizeMetaPayload({
    object: "page",
    entry: [{ id: "page-123", changes: [{ field: "leadgen", value }] }],
  });
  assert.equal(result.messages.length, 0);
  assert.deepEqual(result.leads, [{
    leadgenId: "lead-1",
    pageId: "page-123",
    formId: "form-2",
    adId: "ad-3",
    adGroupId: "campaign-4",
    createdTime: "2024-03-09T16:00:00.000Z",
    rawPayload: value,
  }]);
});

test("normalizeMetaPayload ignores WhatsApp payloads", () => {
  assert.deepEqual(normalizeMetaPayload({ object: "whatsapp_business_account", entry: [] }), { messages: [], leads: [] });
});

test("Meta Graph status lookups time out instead of hanging the inbox", async (t) => {
  const workspaceId = "13cd9c30-0847-4c01-aecb-e1a45e292aab";
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  const timeouts: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    timeouts.push(ms);
    return ms === 8_000 ? AbortSignal.abort(new DOMException("The operation timed out.", "TimeoutError")) : originalTimeout(ms);
  });
  let graphSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://graph.facebook.com/")) {
      graphSignal = init?.signal;
      assert.ok(graphSignal);
      graphSignal.throwIfAborted();
      return Response.json({ id: "page-123", name: "Filazoo" });
    }
    if (url.includes("/rest/v1/workspaces")) return Response.json({ is_legacy: true });
    if (url.includes("/rest/v1/meta_messages") || url.includes("/rest/v1/meta_leads")) return Response.json([]);
    throw new Error(`Unexpected request: ${url}`);
  });

  const [{ getMetaInboxData }, { withWorkspaceContext }] = await Promise.all([
    import("../lib/meta-messenger.ts"),
    import("../lib/workspace-context.ts"),
  ]);
  const result = await withWorkspaceContext(workspaceId, () => getMetaInboxData());
  assert.ok(timeouts.includes(8_000), "Graph requests should install an 8s deadline");
  assert.equal(graphSignal?.aborted, true);
  assert.equal(result.connection.facebookConfigured, false);
  assert.match(result.connection.error ?? "", /timed out/i);
  assert.equal(result.dataError, null);
});
