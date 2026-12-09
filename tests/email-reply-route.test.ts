import { policyTestDependency } from "./helpers/ai-policy.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { AiCustomerAccessError } from "../lib/ai/customer-access.ts";
import { defaultAiPolicy, type AiPolicy } from "../lib/ai-policy.ts";
import * as catalogSelection from "../lib/ai/catalog-selection.ts";
import * as reply from "../lib/ai/email-reply.ts";
import * as rewrite from "../lib/ai/email-rewrite.ts";
import * as wholesale from "../lib/ai/wholesale-reply.ts";
import * as replyWording from "../lib/email-reply-wording.ts";
import { aiLanguageSchema } from "../lib/ai/language.ts";
import * as invoicePermissions from "../lib/invoice-permissions.ts";
import type { CrmProductRow } from "../lib/product-utils.ts";

const code = ts.transpileModule(readFileSync(new URL("../app/api/email/reply/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const message = {
  messageId: "saved-message",
  conversationId: "saved-conversation",
  companyId: null as string | null,
  mailboxId: "sales-mailbox",
  messageDirection: "inbound",
  messageTimestamp: "2026-12-09T10:00:00Z",
  recipient: "david@example.com",
  subject: "Catalog request",
  text: "Please send your catalog.",
  customerProfile: { companyName: "DASOTEC S.r.l.", contactName: "David", summary: "Saved customer summary." },
  conversationHistory: [{ direction: "outbound", subject: "Previous email", body: "Stored previous email.", timestamp: "2026-12-01T10:00:00Z" }],
};
const catalog = (["PLA", "PETG", "ABS"] as const).map((material): CrmProductRow => ({
  sku: material, name: material, material, active: true, price: "9.50", currency: "USD", image_url: null,
  color: "Black", diameter: "1.75 mm", weight: "1 kg", moq: 10, stock_status: "In stock",
  lead_time: "3 business days", sheet_updated_at: null, tags: ["price-tier:50:8.50"],
}));
const facts = [{ title: "Payment terms", content: "Verified standard wholesale terms are payment before shipment." }];
const companyId = "23beb96c-3689-4b5a-814b-f5aa764ffc20";
const historicalPrice = { id: "invoice:1:line:1", text: "On the November 12 invoice, 60 PLA-BASIC spools were priced at $8.00 USD per spool." };
const historicalFreight = { id: "invoice:1:freight", text: "The November 12 invoice recorded $42.00 USD in freight to ZIP 33155 for that shipment." };
const commercialEvidence = {
  records: [{ kind: "invoice", date: "2026-11-12", currency: "USD", productSku: "PLA-BASIC", quantity: 60 }],
  amountReferences: [historicalPrice, historicalFreight],
};

function fixture({
  provider = "gateway", policy = defaultAiPolicy(), input = message, access = () => {},
  found = true, failCatalog = false, failKnowledge = false, products = catalog, approvedFacts = facts,
  failCommercial = false, commercialAccessDenied = false, evidence = commercialEvidence,
}: {
  provider?: "gateway" | "oidc" | "legacy-budget";
  policy?: AiPolicy;
  input?: typeof message;
  access?: (checks: number) => void;
  found?: boolean;
  failCatalog?: boolean;
  failKnowledge?: boolean;
  products?: CrmProductRow[];
  approvedFacts?: typeof facts;
  failCommercial?: boolean;
  commercialAccessDenied?: boolean;
  evidence?: { records: unknown[]; amountReferences: { id: string; text: string }[] };
} = {}) {
  const calls: { systemInstruction: string; prompt: string }[] = [];
  const accessAtGeneration: number[] = [];
  const reads = { products: 0, knowledge: 0, context: 0, access: 0 };
  const commercialReads: Array<{ viewerId: string; companyId: string; includeQuotes: boolean; signal: AbortSignal | undefined }> = [];
  const queuedPlans: Record<string, unknown>[] = [];
  let plan: Record<string, unknown> = { body: "Dear David,\n\nOur catalog is attached.\n\n祝好，\nFilazoo 团队", attachCatalog: true,
    catalogScope: "all", catalogProductSkus: [], invoiceItems: [] };
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "trusted-member", role: "bd_manager", displayName: "Unassigned" }) },
    "@/lib/data/ai-settings": { requireAiFeature: async () => policy },
    "@/lib/data/email-summary-context": { readEmailSummaryContext: async (viewer: { id: string }, identifiers: Record<string, unknown>) => {
      reads.context++;
      assert.equal(viewer.id, "trusted-member");
      assert.equal(identifiers.messageId, message.messageId);
      assert.equal(identifiers.mailboxId, message.mailboxId);
      assert.equal(identifiers.providerFolder, "INBOX");
      assert.equal("conversationHistory" in identifiers, false);
      return found ? { input, recipientName: "David", assertAccess: async () => access(++reads.access) } : null;
    } },
    "@/lib/data/product-personalization": { userProductRows: async (id: string) => {
      reads.products++;
      assert.equal(id, "trusted-member");
      if (failCatalog) throw new Error("Catalog unavailable");
      return [...products, { ...catalog[0], sku: "inactive", active: false }];
    } },
    "@/lib/data/email-commercial-evidence": { loadEmailCommercialEvidence: async (viewer: { id: string }, companyId: string, includeQuotes: boolean, signal?: AbortSignal) => {
      commercialReads.push({ viewerId: viewer.id, companyId, includeQuotes, signal });
      if (commercialAccessDenied) throw new AiCustomerAccessError("Assignment changed");
      if (failCommercial) throw new Error("Commercial history unavailable");
      return evidence;
    } },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from(table: string) {
      reads.knowledge++;
      assert.equal(table, "email_reply_knowledge");
      return { select: () => ({ order: () => ({ limit: () => ({ throwOnError: async () => {
        if (failKnowledge) throw new Error("Business facts unavailable");
        return { data: approvedFacts };
      } }) }) }) };
    } }) },
    "@/lib/ai/gateway": { generateGatewayText: async (input: typeof calls[number] & { usageUserId?: string }) => {
      assert.equal(input.usageUserId, "trusted-member");
      calls.push(input);
      accessAtGeneration.push(reads.access);
      return JSON.stringify({ ...plan, ...queuedPlans.shift() });
    } },
    "@/lib/ai/email-reply": reply,
    "@/lib/ai/email-rewrite": rewrite,
    "@/lib/ai/catalog-selection": catalogSelection,
    "@/lib/ai/wholesale-reply": wholesale,
    "@/lib/email-reply-wording": replyWording,
    "@/lib/ai/language": { aiLanguageSchema },
    "@/lib/invoice-permissions": invoicePermissions,
    zod: { z },
  };
  const exports = {} as { POST: (request: Request) => Promise<Response> };
  vm.runInNewContext(code, {
    exports,
    require: (name: string) => {
      const dependency = dependencies[name] ?? policyTestDependency(name);
      assert.ok(dependency, `Unexpected dependency: ${name}`);
      return dependency;
    },
    Response, URL,
    process: { env: provider === "oidc" ? { VERCEL_OIDC_TOKEN: "test-oidc" } : {
      AI_GATEWAY_API_KEY: "test", ...(provider === "legacy-budget" ? { AI_BUDGET_ENFORCEMENT: "true" } : {}),
    } },
  });
  const post = (params: Record<string, unknown> = {}) => exports.POST(new Request("http://localhost/api/email/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId: message.messageId, mailboxId: message.mailboxId, providerFolder: "INBOX", ...params }),
  }));
  return { calls, accessAtGeneration, commercialReads, reads, post,
    setPlan: (changes: Record<string, unknown>) => { plan = { ...plan, ...changes }; },
    queuePlans: (...changes: Record<string, unknown>[]) => { queuedPlans.push(...changes); },
  };
}

for (const provider of ["gateway", "oidc", "legacy-budget"] as const) {
  for (const language of ["en", "zh-CN", undefined] as const) {
    test(`${provider} generates English replies with ${language ?? "legacy"} interface selection`, async () => {
      const app = fixture({ provider });
      const response = await app.post({ language });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.plan.body, "Dear David,\n\nOur catalog is attached.\n\nBest regards,\n\nFilazoo Sales Team\nBD Sales Manager\nFilazoo");
      assert.equal(result.plan.attachCatalog, true);
      assert.equal(result.plan.catalogScope, "selected");
      assert.deepEqual(result.plan.catalogProductSkus, ["PLA", "PETG", "ABS"]);
      assert.deepEqual(result.plan.invoiceItems, []);
      assert.equal(app.calls.length, 1);
      assert.match(app.calls[0].systemInstruction, /Always write the entire finished email in professional English/);
      assert.doesNotMatch(app.calls[0].systemInstruction, /professional Simplified Chinese/);
      const prompt = JSON.parse(app.calls[0].prompt);
      assert.equal(prompt.language, "en");
      assert.deepEqual(prompt.conversationHistory, [...message.conversationHistory, {
        direction: message.messageDirection, subject: message.subject, body: message.text, timestamp: message.messageTimestamp,
      }]);
      assert.deepEqual(prompt.customerProfile, message.customerProfile);
      assert.deepEqual(prompt.approvedBusinessFacts.records, facts);
      assert.equal(app.reads.access, 2);
    });
  }
}

const plaInquiry = { ...message, text: "I'm unsure which PLA to choose. Show me your PLA options." };
const withoutCatalog = { attachCatalog: false, catalogScope: "unavailable", catalogProductSkus: [], body: "I can help you compare PLA options." };

test("reply drafting keeps the buyer's request and leaves intake labels out of the email", async () => {
  const app = fixture({ input: { ...message, subject: "Shopify enquiry from Example company", text: "Please send PLA and PETG sample options.\n\nBusiness type: Retail\nShopify tags: wholesale-lead" } });
  app.setPlan({ ...withoutCatalog, body: "Thank you for submitting your Shopify enquiry form. I can help you compare PLA and PETG samples." });
  const response = await app.post();
  assert.equal(response.status, 200);
  const { plan } = await response.json();
  assert.match(plan.body, /Thank you for getting in touch\. I can help you compare PLA and PETG samples\./);
  assert.doesNotMatch(plan.body, /Shopify|form/);
  assert.match(app.calls[0].systemInstruction, /Never mention lead sources/);
  const latest = JSON.parse(app.calls[0].prompt).conversationHistory.at(-1);
  assert.equal(latest.subject, "Filament inquiry");
  assert.equal(latest.body, "Please send PLA and PETG sample options.\n\nBusiness type: Retail");
});

test("reply API retries without a catalog when a PLA inquiry gets a full, unrelated or missing selection", async () => {
  for (const invalid of [
    { catalogScope: "all", catalogProductSkus: [] },
    { catalogScope: "selected", catalogProductSkus: ["PLA", "ABS"] },
    { catalogScope: "selected", catalogProductSkus: [] },
    { catalogScope: undefined, catalogProductSkus: undefined },
  ]) {
    const app = fixture({ input: plaInquiry });
    app.queuePlans(invalid, withoutCatalog);
    const response = await app.post();
    assert.equal(response.status, 200);
    const { plan } = await response.json();
    assert.equal(plan.attachCatalog, false);
    assert.deepEqual(plan.catalogProductSkus, []);
    assert.match(plan.body, /compare PLA options/);
    assert.equal(app.calls.length, 2);
    assert.deepEqual(app.calls.map(call => JSON.parse(call.prompt).canAttachCatalog), [true, false]);
  }
});

test("reply API accepts a verified selection or a draft without a catalog in one attempt", async () => {
  const app = fixture({ input: plaInquiry });
  app.setPlan({ catalogScope: "selected", catalogProductSkus: ["PLA"] });
  const response = await app.post();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).plan.catalogProductSkus, ["PLA"]);
  assert.equal(app.calls.length, 1);
  app.setPlan({ attachCatalog: false, catalogScope: "unavailable", catalogProductSkus: [], body: "Which PLA grade did you mean?" });
  const unavailable = await app.post();
  assert.equal(unavailable.status, 200);
  assert.equal((await unavailable.json()).plan.attachCatalog, false);
  assert.equal(app.calls.length, 2);
});

test("the Bird Road wholesale reply recovers when its proposed catalog substitutes PLA Pro for PLA+", async () => {
  const app = fixture({
    input: { ...message, text: "We are considering High-Speed PLA+, standard PLA, and PETG. Our starting assortment is Standard PLA+ and/or Tough Pro PLA+ Pro PETG, all 1.75 mm / 1 kg. Please provide wholesale pricing for 55–70 spools or 220–280 spools, MOQ, freight, payment terms, lead times, samples and private-label packaging." },
    products: [
      { ...catalog[0], sku: "PLA-BASIC", name: "Basic PLA" },
      { ...catalog[0], sku: "PLA-PRO", name: "PLA Pro" },
      { ...catalog[1], sku: "PETG-BASIC", name: "Basic PETG" },
    ],
  });
  app.queuePlans({ body: "I’ve attached our product catalog.", catalogScope: "selected", catalogProductSkus: ["PLA-BASIC", "PLA-PRO", "PETG-BASIC"] }, {
    ...withoutCatalog,
    body: "I’ll confirm the exact PLA+ and Pro PETG grades and the pricing for 55–70 or 220–280 spools.",
    wholesaleAnswers: [{ topic: "payment", status: "answered", text: "Standard payment is due before shipment." }],
  });
  const response = await app.post();
  assert.equal(response.status, 200);
  const { plan } = await response.json();
  assert.equal(plan.attachCatalog, false);
  assert.deepEqual(plan.catalogProductSkus, []);
  assert.match(plan.body, /exact PLA\+.*55–70 or 220–280/);
  assert.match(plan.body, /Standard payment is due before shipment/);
  assert.doesNotMatch(plan.body, /attached|PLA Pro\b/i);
  assert.deepEqual(app.calls.map(call => JSON.parse(call.prompt).canAttachCatalog), [true, false]);
  assert.deepEqual(app.accessAtGeneration, [1, 3]);
  assert.equal(app.reads.access, 4);
});

test("a wholesale inquiry with missing CRM policies still returns a draft", async () => {
  const app = fixture({
    input: { ...message, text: "Please quote wholesale pricing for 55–70 spools or 220–280 spools including freight, MOQ, payment terms, lead times, samples and private-label options." },
    approvedFacts: [],
  });
  app.setPlan({ ...withoutCatalog, body: "Let me check what we can offer for the pilot and the four-store rollout." });
  const response = await app.post();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.plan.body, /pilot and the four-store rollout/);
  assert.equal(result.review, undefined);
  assert.equal(app.calls.length, 1);
  assert.deepEqual(JSON.parse(app.calls[0].prompt).wholesaleTopics, wholesale.wholesaleReplyTopics);
  assert.equal(app.reads.access, 2);
});

const repeatBuyer = { ...message, companyId, text: "Please send wholesale pricing for 55–70 and 220–280 spools of PLA-BASIC, plus freight to ZIP 33155 and your payment terms." };

test("reply API inserts only verified prices and freight from this customer's history", async () => {
  const app = fixture({ input: repeatBuyer });
  const payment = { topic: "payment", status: "answered", text: "Payment is due before shipment." };
  app.setPlan({ ...withoutCatalog, body: "{{commercial:invoice:1:line:1}}\n\n{{commercial:invoice:1:freight}}\n\nI’ll confirm the freight for the new order.", wholesaleAnswers: [payment] });
  const response = await app.post({ companyId: "FORGED", commercialHistory: { records: ["FORGED"] } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.plan.body, /November 12 invoice.*\$8\.00 USD per spool/);
  assert.match(result.plan.body, /\$42\.00 USD in freight.*that shipment/);
  assert.match(result.plan.body, /confirm the freight for the new order/);
  assert.match(result.plan.body, /Payment is due before shipment/);
  assert.doesNotMatch(result.plan.body, /\{\{commercial|FORGED/);
  assert.equal(result.review, undefined);
  assert.equal(app.commercialReads.length, 1);
  assert.equal(app.commercialReads[0].viewerId, "trusted-member");
  assert.equal(app.commercialReads[0].companyId, companyId);
  assert.equal(app.commercialReads[0].includeQuotes, true);
  assert.ok(app.commercialReads[0].signal instanceof AbortSignal);
  const prompt = JSON.parse(app.calls[0].prompt);
  assert.doesNotMatch(app.calls[0].prompt, /FORGED/);
  assert.deepEqual(prompt.commercialHistory, {
    status: "available", records: commercialEvidence.records, allowedReferences: [historicalPrice.id, historicalFreight.id],
  });
  assert.equal(app.reads.context, 1);
  assert.equal(app.reads.access, 2);
});

test("reply API rejects unverified monetary amounts and inaccessible commercial references", async () => {
  const app = fixture({ input: repeatBuyer });
  for (const body of ["$8.00 per spool.", "{{commercial:invoice:2:line:1}}", "{{commercial:invoice:1:line:1}} and $4.25 freight on the new order.", "Your new freight is {{commercial:invoice:1:freight}}."]) {
    app.setPlan({ ...withoutCatalog, body });
    const response = await app.post();
    assert.equal(response.status, 502);
    assert.equal((await response.json()).plan, undefined);
  }
});

test("reply API skips commercial history outside billing and customer permissions", async () => {
  const noBilling = defaultAiPolicy();
  noBilling.data.billing = false;
  const noCustomers = defaultAiPolicy();
  noCustomers.data.customers = false;
  for (const [app, status] of [
    [fixture({ input: repeatBuyer, policy: noBilling }), "disabled"],
    [fixture({ input: repeatBuyer, policy: noCustomers }), "disabled"],
    [fixture({ input: { ...repeatBuyer, companyId: null } }), "no_linked_customer"],
  ] as const) {
    app.setPlan({ ...withoutCatalog, body: "I’ll confirm the freight for the new order." });
    const response = await app.post({ companyId });
    assert.equal(response.status, 200);
    assert.equal(app.commercialReads.length, 0);
    const prompt = JSON.parse(app.calls[0].prompt);
    assert.deepEqual(prompt.commercialHistory, { status, records: [], allowedReferences: [] });
  }
});

test("reply API can draft with invoices only or after optional history lookup fails", async () => {
  const noProducts = defaultAiPolicy();
  noProducts.data.products = false;
  for (const [app, status] of [
    [fixture({ input: repeatBuyer, policy: noProducts }), "available"],
    [fixture({ input: repeatBuyer, failCommercial: true }), "unavailable"],
  ] as const) {
    app.setPlan({ ...withoutCatalog, body: "I’ll confirm the freight for the new order." });
    const response = await app.post();
    assert.equal(response.status, 200);
    assert.match((await response.json()).plan.body, /confirm the freight/);
    assert.equal(app.commercialReads.length, 1);
    const prompt = JSON.parse(app.calls[0].prompt);
    assert.equal(prompt.commercialHistory.status, status);
    if (status === "available") assert.equal(app.commercialReads[0].includeQuotes, false);
    else assert.deepEqual(prompt.commercialHistory, { status, records: [], allowedReferences: [] });
  }
});

test("customer reassignment during commercial lookup denies the draft before generation", async () => {
  const app = fixture({ input: repeatBuyer, commercialAccessDenied: true });
  const response = await app.post();
  assert.equal(response.status, 403);
  assert.equal((await response.json()).plan, undefined);
  assert.equal(app.commercialReads.length, 1);
  assert.equal(app.calls.length, 0);
});

test("reply API fails closed when the single catalog retry still proposes or claims a catalog", async () => {
  for (const retry of [
    { catalogScope: "selected", catalogProductSkus: ["PLA"] },
    { ...withoutCatalog, body: "I've attached the catalog PDF." },
  ]) {
    const app = fixture({ input: plaInquiry });
    app.queuePlans({ catalogScope: "selected", catalogProductSkus: ["PLA", "ABS"] }, retry);
    const response = await app.post();
    assert.equal(response.status, 502);
    assert.equal((await response.json()).plan, undefined);
    assert.equal(app.calls.length, 2);
  }
});

test("a reassignment before or during the catalog retry blocks the reply", async () => {
  for (const changeAt of [3, 4]) {
    const app = fixture({ input: plaInquiry, access: count => {
      if (count === changeAt) throw new AiCustomerAccessError("Assignment changed");
    } });
    app.queuePlans({ catalogScope: "selected", catalogProductSkus: ["PLA", "ABS"] }, withoutCatalog);
    const response = await app.post();
    assert.equal(response.status, 403);
    assert.equal((await response.json()).plan, undefined);
    assert.equal(app.calls.length, changeAt - 2);
    assert.equal(app.reads.access, changeAt);
  }
});

test("reply API ignores client-supplied context and loads approved business facts and active product evidence", async () => {
  const input = { ...message, text: "I need wholesale pricing for 55–70 spools in one store or 220–280 across four stores, plus MOQ, shipping costs, payment terms, lead time, samples and private-label packaging." };
  const app = fixture({ input });
  app.setPlan({ body: "Thank you for your inquiry.", attachCatalog: false });
  const response = await app.post({
    recipient: "FORGED", companyName: "FORGED", assignedManagerName: "FORGED", customerProfile: { summary: "FORGED" },
    conversationHistory: [{ body: "FORGED" }], products: [{ sku: "FORGED" }], approvedBusinessFacts: [{ content: "FORGED" }],
  });
  assert.equal(response.status, 200);
  const prompt = JSON.parse(app.calls[0].prompt);
  assert.doesNotMatch(app.calls[0].prompt, /FORGED|inactive/);
  assert.match(app.calls[0].prompt, /55–70.*220–280/);
  assert.ok(prompt.wholesaleTopics.length >= 6);
  assert.equal(prompt.products[0].moq, 10);
  assert.equal(prompt.products[0].leadTime, "3 business days");
  assert.equal(prompt.products[0].pricing, undefined);
  assert.deepEqual(prompt.approvedBusinessFacts, { status: "available", records: facts });
});

test("reply API fails closed when the selected email is missing or reassigned", async () => {
  const missing = fixture({ found: false });
  assert.equal((await missing.post({ messageId: undefined })).status, 400);
  assert.equal((await missing.post()).status, 403);
  assert.equal(missing.calls.length, 0);
  assert.equal(missing.reads.products, 0);
  const reassignedBeforeAi = fixture({ access: () => { throw new AiCustomerAccessError("Assignment changed"); } });
  assert.equal((await reassignedBeforeAi.post()).status, 403);
  assert.equal(reassignedBeforeAi.calls.length, 0);
  const reassignedDuringAi = fixture({ access: (count) => {
    if (count === 2) throw new AiCustomerAccessError("Assignment changed");
  } });
  const result = await reassignedDuringAi.post();
  assert.equal(result.status, 403);
  assert.equal((await result.json()).plan, undefined);
  assert.equal(reassignedDuringAi.calls.length, 1);
});

test("reply API distinguishes policy-disabled and unavailable sales resources", async () => {
  const policy = defaultAiPolicy();
  policy.data.products = false;
  policy.data.knowledge = false;
  for (const [app, status] of [
    [fixture({ policy }), "disabled"], [fixture({ failCatalog: true, failKnowledge: true }), "unavailable"],
  ] as const) {
    app.setPlan({ body: "Thank you.", attachCatalog: false });
    assert.equal((await app.post()).status, 200);
    const prompt = JSON.parse(app.calls[0].prompt);
    assert.deepEqual(prompt.products, []);
    assert.equal(prompt.productCatalogStatus, status);
    assert.deepEqual(prompt.approvedBusinessFacts, { status, records: [] });
    if (status === "disabled") assert.deepEqual(app.reads, { products: 0, knowledge: 0, context: 1, access: 2 });
  }
});
