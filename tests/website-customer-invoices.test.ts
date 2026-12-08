import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { portalEmail } from "../lib/customer-portal-crypto.ts";
import { invoiceLabel } from "../lib/invoices.ts";

const require = createRequire(import.meta.url);
const workspaceId = "00000000-0000-4000-8000-000000000001";
const invoiceId = "00000000-0000-4000-8000-000000000002";
const otherInvoiceId = "00000000-0000-4000-8000-000000000003";
const customer = { id: "customer", email: "buyer@example.com", sessionHash: "website-session" };

class PortalError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

function loadModule<T>(path: string, dependencies: Record<string, unknown>) {
  const exports = {} as T;
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports, Response, require: (name: string) => dependencies[name] ?? require(name) });
  return exports;
}

test("linking an invoice requires its exact independent member session and matching billing email", async () => {
  let writes = 0;
  const invoice = { id: invoiceId, number: 12, status: "issued" };
  const portalAccount = { email: customer.email, password_hash: "password-hash", credential_version: 2 };
  const session = { kind: "member", credential_version: 2, website_session_hash: null as string | null };
  const data = loadModule<typeof import("../lib/data/website-customer-invoices.ts")>("lib/data/website-customer-invoices.ts", {
    "server-only": {}, "../customer-portal-crypto": { portalEmail }, "../invoices": { invoiceLabel }, "../workspace-context": {},
    "../supabase/admin": { createSupabaseAdmin: () => ({ from: (table: string) => {
      assert.equal(table, "website_customer_invoice_links");
      return { upsert: async (row: { invoice_id: string; credential_version: number; website_account_id: string }) => {
        writes++;
        assert.equal(row.invoice_id, invoice.id);
        assert.equal(row.website_account_id, customer.id);
        assert.equal(row.credential_version, 2);
        return {};
      } };
    } }) },
    "./customer-portal": { PortalError, portalSession: async (id: string) => {
      if (id !== invoice.id) throw new PortalError("Wrong invoice", 401);
      return { session, account: portalAccount, invoice };
    } },
  });
  for (const [account, id, kind, version, source] of [
    [customer, otherInvoiceId, "member", 2, null],
    [{ ...customer, email: "other@example.com" }, invoiceId, "member", 2, null],
    [customer, invoiceId, "qr", 2, null],
    [customer, invoiceId, "member", 1, null],
    [customer, invoiceId, "member", 2, customer.sessionHash],
  ] as const) {
    Object.assign(session, { kind, credential_version: version, website_session_hash: source });
    await assert.rejects(data.attachWebsiteAccountInvoice(account, id), { status: 403 });
  }
  assert.equal(writes, 0);
  session.website_session_hash = null;
  await data.attachWebsiteAccountInvoice(customer, invoiceId);
  assert.equal(writes, 1);
});

test("portal access from the website requires the same live storefront session and current attachment", async () => {
  const session = { workspace_id: workspaceId, invoice_id: invoiceId, email: customer.email,
    expires_at: "2099-01-01", kind: "member", credential_version: 2, website_session_hash: null as string | null };
  const account = { email: customer.email, password_hash: "password-hash", credential_version: 2 };
  let websiteSession: typeof customer | null = null;
  let link: { invoice_id: string } | null = { invoice_id: invoiceId };
  let websiteReads = 0;
  let invoiceLinkMigrationApplied = false;
  const data = loadModule<typeof import("../lib/data/customer-portal.ts")>("lib/data/customer-portal.ts", {
    "server-only": {}, "next/headers": { cookies: async () => ({ get: () => ({ value: "a".repeat(43) }) }) },
    "../supabase/admin": { createSupabaseAdmin: () => ({ from: (table: string) => ({ select: (fields: string) => {
      const query = {
        eq: () => query,
        maybeSingle: async () => !invoiceLinkMigrationApplied && fields.includes("website_session_hash")
          ? { error: { code: "42703", message: "column customer_portal_sessions.website_session_hash does not exist" } }
          : { data: { customer_portal_sessions: session, customer_portal_accounts: account, website_customer_invoice_links: link }[table] },
      };
      return query;
    } }) }) },
    "./invoices": { getInvoice: async () => ({ id: invoiceId, status: "issued", document: { customerEmail: customer.email } }) },
    "../customer-portal-crypto": { portalEmail, portalHash: (token: string) => token },
    "../customer-portal": {}, "../portal-design": {}, "./portal-design": {},
    "./website-customer-account": { readWebsiteCustomerSession: async (id: string) => {
      assert.equal(id, workspaceId);
      websiteReads++;
      return websiteSession;
    } },
  });

  assert.equal((await data.portalSession(invoiceId)).invoice.id, invoiceId);
  assert.equal(websiteReads, 0);
  invoiceLinkMigrationApplied = true;
  assert.equal((await data.portalSession(invoiceId)).invoice.id, invoiceId);
  assert.equal(websiteReads, 0);

  session.website_session_hash = customer.sessionHash;
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
  websiteSession = { ...customer, sessionHash: "a different login" };
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
  websiteSession = customer;
  assert.equal((await data.portalSession(invoiceId)).invoice.id, invoiceId);
  await assert.rejects(data.portalSession(invoiceId, true), { status: 401 });
  link = null;
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
  link = { invoice_id: invoiceId };
  account.credential_version++;
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
});
