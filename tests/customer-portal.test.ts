import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { invoicePortalKey, validPortalKey, hashPortalPassword, verifyPortalPassword, portalHash, portalToken } from "../lib/customer-portal-crypto.ts";
import { customerInvoice, shipmentSchema, shipmentStatuses } from "../lib/customer-portal.ts";
import { blankInvoiceDocument, type Invoice } from "../lib/invoices.ts";
import { canReadInvoices, canCreateInvoices, canManageBilling } from "../lib/invoice-permissions.ts";

test("QR credentials bind to one invoice and its current billing email", () => {
  const key = invoicePortalKey("invoice-a", "Buyer@Example.com", "server-secret");
  assert.equal(validPortalKey(key, "invoice-a", " buyer@example.com ", "server-secret"), true);
  assert.equal(validPortalKey(key, "invoice-b", "buyer@example.com", "server-secret"), false);
  assert.equal(validPortalKey(key, "invoice-a", "other@example.com", "server-secret"), false);
  assert.equal(validPortalKey(key, "invoice-a", "buyer@example.com", "changed-secret"), false);
  for (const value of ["", key + "x", "!".repeat(43)]) assert.equal(validPortalKey(value, "invoice-a", "buyer@example.com", "server-secret"), false);
});

test("only a verified invoice QR session receives the published account appearance", async () => {
  const invoiceId = "11111111-1111-4111-8111-111111111111";
  const email = "buyer@example.com";
  const key = invoicePortalKey(invoiceId, email, "server-secret");
  const exports = {} as { POST: (request: Request) => Promise<Response> };
  const require = createRequire(import.meta.url);
  let publicationReads = 0;
  let sessionsIssued = 0;
  class PortalError extends Error {
    readonly status: number;
    constructor(message: string, status: number) { super(message); this.status = status; }
  }
  const dependencies: Record<string, unknown> = {
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from: () => ({ upsert: async () => ({}) }) }) },
    "@/lib/data/invoices": { getInvoice: async () => ({ id: invoiceId, status: "issued", document: { customerEmail: email } }) },
    "@/lib/data/portal-design": { findPublishedPortalDesign: async () => {
      publicationReads++;
      return { accent: "#987654", brandName: "Supplier", logoUrl: "https://example.com/logo.png", theme: "soft",
        sections: [{ body: "Private account copy" }],
        website: { pages: [{ title: "Unlisted page" }], appearance: { colorScheme: "dark", font: "serif" } } };
    } },
    "@/lib/data/customer-portal": {
      checkPortalOrigin: () => {}, portalLimit: async () => {},
      portalAccount: async () => ({ credential_version: 1, password_hash: "existing-hash" }),
      issuePortalSession: async () => { sessionsIssued++; },
      portalError: (error: PortalError) => Response.json({ error: error.message }, { status: error.status }),
      portalHeaders: { "Cache-Control": "private, no-store" }, PortalError,
    },
    "@/lib/customer-portal-links": { customerPortalSecret: () => "server-secret" },
    "@/lib/customer-portal-crypto": { validPortalKey, portalEmail: (value: string) => value },
    "@/lib/password": {}, "next/headers": {},
    "@/lib/data/customer-workspace": { withCustomerWorkspace: (_request: Request, work: () => Promise<Response>, opening: boolean) => {
      assert.equal(opening, true); return work();
    } },
  };
  const source = ts.transpileModule(readFileSync("app/api/customer/session/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports, Response, require: (name: string) => dependencies[name] ?? require(name) });
  const open = (credential: string) => exports.POST(new Request("https://example.com/api/customer/session", {
    method: "POST", body: JSON.stringify({ invoiceId, key: credential }),
  }));
  assert.equal((await open("invalid")).status, 403);
  assert.equal(publicationReads, 0);
  assert.equal(sessionsIssued, 0);

  const response = await open(key);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    email, requiresLogin: true,
    entryDesign: { accent: "#987654", brandName: "Supplier", logoUrl: "https://example.com/logo.png", theme: "soft",
      website: { appearance: { colorScheme: "dark", font: "serif" } } },
  });
  assert.equal(sessionsIssued, 1);
});

test("customer passwords use salted scrypt and reject wrong credentials", async () => {
  const hash = await hashPortalPassword("CustomerPassword!123");
  assert.notEqual(hash, await hashPortalPassword("CustomerPassword!123"));
  assert.equal(await verifyPortalPassword("CustomerPassword!123", hash), true);
  assert.equal(await verifyPortalPassword("WrongPassword!123", hash), false);
  assert.equal(await verifyPortalPassword("CustomerPassword!123", "invalid"), false);
  const token = portalToken();
  assert.equal(token.length, 43);
  assert.notEqual(token, portalToken());
  assert.equal(portalHash(token).length, 64);
});
test("customer invoice DTO excludes CRM identifiers and payment internals", () => {
  const invoice: Invoice = { id: "id", number: 8, status: "issued", total_minor: 100, paid_minor: 50, revision: 1, created_at: "", updated_at: "", created_by: "staff", source_thread_id: "secret-thread", company_id: "secret-company", customer_portal_url: "secret-key", invoice_payments: [{ id: "payment", amount_minor: 50, paid_on: "2026-10-26", method: "bank", reference: "internal-ref", created_at: "" }], document: { ...blankInvoiceDocument("2026-10-26"), companyId: "secret-company", contactId: "secret-contact", purchaseOrderId: "secret-order", sourceThreadId: "secret-thread", bankAccountId: "secret-bank" } };
  const logo = "data:image/webp;base64,fixture";
  const customerView = customerInvoice({ ...invoice, workspace_id: "secret-workspace" }, logo);
  const text = JSON.stringify(customerView);
  for (const secret of ["secret-company", "secret-contact", "secret-order", "secret-thread", "secret-key", "internal-ref", "secret-bank", "secret-workspace"]) assert.equal(text.includes(secret), false);
  assert.equal(customerView.workspace_logo_data_url, logo);
  assert.equal(customerInvoice(invoice).paid_minor, 50);
});
test("tracking links accept blanks or HTTPS and reject malformed, executable and insecure URLs without throwing", () => {
  const shipment = { status: "in_transit", location: "Shenzhen", carrier: "DHL", tracking_number: "123", expected_delivery: "2026-11-01" };
  for (const tracking_url of ["", "https://example.com/track", "HTTPS://example.com/track?number=123#delivery"]) {
    assert.equal(shipmentSchema.safeParse({ ...shipment, tracking_url }).success, true, tracking_url);
  }
  for (const tracking_url of ["not a URL", "/tracking/123", "https://", "https://[invalid", "javascript:alert(1)", "http://example.com", "ftp://example.com/track", "data:text/html,test"]) {
    assert.equal(shipmentSchema.safeParse({ ...shipment, tracking_url }).success, false, tracking_url);
  }
});
test("shipment validation retains statuses, date checks, text limits and trimmed fields with optional tracking", () => {
  const shipment = { status: "preparing", location: " Shenzhen ", carrier: " DHL ", tracking_number: " 123 ", tracking_url: "", expected_delivery: "" };
  const parsed = shipmentSchema.parse(shipment);
  assert.deepEqual([parsed.location, parsed.carrier, parsed.tracking_number], ["Shenzhen", "DHL", "123"]);
  for (const status of shipmentStatuses) assert.equal(shipmentSchema.safeParse({ ...shipment, status }).success, true);
  assert.equal(shipmentSchema.safeParse({ ...shipment, status: "shipped" }).success, false);
  assert.equal(shipmentSchema.safeParse({ ...shipment, expected_delivery: "2026-11-07" }).success, true);
  for (const expected_delivery of ["2026-02-30", "tomorrow", "2026-11-07T12:00:00Z"]) assert.equal(shipmentSchema.safeParse({ ...shipment, expected_delivery }).success, false);
  for (const [field, limit] of [["location", 200], ["carrier", 100], ["tracking_number", 200]] as const) {
    assert.equal(shipmentSchema.safeParse({ ...shipment, [field]: "x".repeat(limit) }).success, true);
    assert.equal(shipmentSchema.safeParse({ ...shipment, [field]: "x".repeat(limit + 1) }).success, false);
  }
  const trackingUrl = "https://example.com/";
  assert.equal(shipmentSchema.safeParse({ ...shipment, tracking_url: trackingUrl + "x".repeat(2000 - trackingUrl.length) }).success, true);
  assert.equal(shipmentSchema.safeParse({ ...shipment, tracking_url: trackingUrl + "x".repeat(2001 - trackingUrl.length) }).success, false);
});
test("customer role has no staff invoice permissions and every customer route uses scoped access", () => {
  assert.equal(canReadInvoices("customer"), false);
  assert.equal(canCreateInvoices("customer"), false);
  assert.equal(canManageBilling("customer"), false);
  for (const path of ["app/api/customer/invoices/[id]/route.ts", "app/api/customer/invoices/[id]/messages/route.ts", "app/api/customer/invoices/[id]/pdf/route.ts"]) {
    const source = readFileSync(path, "utf8");
    assert.match(source, /loadPortalData\(id\)|portalSession\(id\)/);
    assert.doesNotMatch(source, /mutateInvoice|invoice_payments.*insert/);
  }
});

test("customer pages and APIs bypass staff authentication before staff cookie refresh", () => {
  const source = readFileSync("lib/supabase/proxy.ts", "utf8");
  const bypass = source.indexOf("if (customerRoute || publicWebsiteRoute)");
  const staffClient = source.indexOf("const supabase = createServerClient");
  assert.ok(bypass > 0 && bypass < staffClient);
  assert.match(source.slice(bypass, staffClient), /return response;/);
  assert.match(source, /pathname\.startsWith\("\/customer\/"\)/);
  assert.match(source, /pathname\.startsWith\("\/api\/customer\/"\)/);
  assert.match(source, /pathname\.startsWith\("\/website\/"\)/);
});

test("old printed invoice QR links use a scoped legacy registry rather than staff sign-in", () => {
  const proxy = readFileSync("lib/supabase/proxy.ts", "utf8");
  assert.ok(proxy.indexOf('if (invoiceQr)') < proxy.indexOf('const loginUrl'));
  const route = readFileSync("app/customer/legacy/[id]/route.ts", "utf8");
  assert.match(route, /customer_portal_legacy_links/);
  assert.match(route, /\.is\("revoked_at", null\)/);
  assert.match(route, /portalEmail\(invoice\.document\.customerEmail\) !== legacy\.billing_email/);
});
