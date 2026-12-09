import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { portalEmail } from "../lib/customer-portal-crypto.ts";

const require = createRequire(import.meta.url);
const workspaceId = "00000000-0000-4000-8000-000000000001";
const invoiceId = "00000000-0000-4000-8000-000000000002";
const otherInvoiceId = "00000000-0000-4000-8000-000000000003";
const email = "buyer@example.com";

function loadModule<T>(path: string, dependencies: Record<string, unknown>) {
  const exports = {} as T;
  const source = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, { exports, Response, require: (name: string) => dependencies[name] ?? require(name) });
  return exports;
}

test("invoice sessions stay private after retiring the storefront invoice bridge", async () => {
  const session = { workspace_id: workspaceId, invoice_id: invoiceId, email,
    expires_at: "2099-01-01", kind: "member", credential_version: 2, website_session_hash: null as string | null };
  const account = { email, password_hash: "password-hash", credential_version: 2 };
  const tables: string[] = [];
  let invoiceLinkMigrationApplied = false;
  const data = loadModule<typeof import("../lib/data/customer-portal.ts")>("lib/data/customer-portal.ts", {
    "server-only": {}, "next/headers": { cookies: async () => ({ get: () => ({ value: "a".repeat(43) }) }) },
    "../supabase/admin": { createSupabaseAdmin: () => ({ from: (table: string) => ({ select: (fields: string) => {
      tables.push(table);
      const query = {
        eq: () => query,
        maybeSingle: async () => !invoiceLinkMigrationApplied && fields.includes("website_session_hash")
          ? { error: { code: "42703", message: "column customer_portal_sessions.website_session_hash does not exist" } }
          : { data: { customer_portal_sessions: session, customer_portal_accounts: account }[table] },
      };
      return query;
    } }) }) },
    "./invoices": { getInvoice: async () => ({ id: invoiceId, status: "issued", document: { customerEmail: email } }) },
    "../customer-portal-crypto": { portalEmail, portalHash: (token: string) => token },
    "../customer-portal": {}, "../portal-design": {}, "./portal-design": {}, "./workspace-logo": {},
  });

  assert.equal((await data.portalSession(invoiceId)).invoice.id, invoiceId);
  invoiceLinkMigrationApplied = true;
  assert.equal((await data.portalSession(invoiceId)).invoice.id, invoiceId);
  await assert.rejects(data.portalSession(otherInvoiceId), { status: 401 });

  tables.length = 0;
  session.website_session_hash = "retired-website-session";
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
  await assert.rejects(data.portalSession(invoiceId, true), { status: 401 });
  assert.deepEqual(tables, ["customer_portal_sessions", "customer_portal_sessions"]);

  session.website_session_hash = null;
  session.kind = "qr";
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
  assert.equal((await data.portalSession(invoiceId, true)).session.kind, "qr");
  session.kind = "member";
  account.credential_version++;
  await assert.rejects(data.portalSession(invoiceId), { status: 401 });
});
