import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as invoices from "../lib/invoices.ts";
import * as crypto from "../lib/customer-portal-crypto.ts";
import * as banks from "../lib/invoice-banks.ts";
import * as brandAssets from "../lib/brand-assets.ts";
import * as pdfLogo from "../lib/workspace-logo-pdf.ts";
import { notificationToastModule } from "./helpers/notification-toast.ts";

const require = createRequire(import.meta.url);
function load<T>(file: string, deps: Record<string, unknown>, env: Record<string, string> = {}): T {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { exports, require: (name: string) => name === "@/components/ui/notification-toast" ? notificationToastModule : ((name: string) => name === "server-only" ? {} : deps[name] ?? require(name))(name), process: { env, cwd: () => process.cwd() }, URL, console });
  return exports as T;
}
const links = load<typeof import("../lib/customer-portal-links.ts")>("lib/customer-portal-links.ts", { "./env": { env: { supabaseSecretKey: "test-secret" } }, "./customer-portal-crypto": crypto });
const workspaceId = "00000000-0000-4000-8000-000000000001";
const logoDataUrl = "data:image/webp;base64,fixture";
const draft: invoices.Invoice = {
  id: "c58b80f9-b3c5-4c85-bb80-9c88a38a04dd", number: 4, status: "draft", revision: 1,
  created_at: "", updated_at: "", total_minor: 100, paid_minor: 0,
  document: { ...invoices.blankInvoiceDocument("2026-10-26"), purchaseOrderId: "083bb9b2-a99d-461e-aba2-c3d571598174", customerEmail: "buyer@example.test", items: [{ description: "Test", quantity: 1, unitPriceMinor: 100, taxBps: 0 }] },
};

test("saved draft QR credentials stay usable after issue, payment and void", () => {
  const value = links.customerPortalUrl(draft);
  assert.ok(value);
  const url = new URL(value);
  assert.equal(url.pathname, `/customer/invoices/${draft.id}`);
  assert.equal(url.search, "");
  assert.equal(crypto.validPortalKey(url.hash.slice(5), draft.id, draft.document.customerEmail, "test-secret"), true);
  for (const status of ["issued", "void"] as const) assert.equal(links.customerPortalUrl({ ...draft, status, paid_minor: 100 }), url.href);
  assert.notEqual(links.customerPortalUrl({ ...draft, document: { ...draft.document, customerEmail: "another@example.test" } }), url.href);
  assert.equal(links.customerPortalUrl({ ...draft, document: { ...draft.document, customerEmail: "  " } }), undefined);
});

test("invoice QR links remain reachable from a phone when generated locally", () => {
  const local = load<typeof links>("lib/customer-portal-links.ts", { "./env": { env: { supabaseSecretKey: "test-secret" } }, "./customer-portal-crypto": crypto }, { NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
  assert.equal(new URL(local.customerPortalUrl(draft)!).origin, "https://crm.filazoosupply.com");
});

test("custom portal origins preserve the signed invoice capability in the URL fragment", () => {
  const standard = new URL(links.customerPortalUrl(draft)!);
  const custom = new URL(links.customerPortalUrl(draft, "https://portal.example.com")!);
  assert.equal(custom.origin, "https://portal.example.com");
  assert.equal(custom.pathname, standard.pathname);
  assert.equal(custom.hash, standard.hash);
  assert.equal(custom.search, "");
});

test("PO-linked draft creation, saving, listing and reopening return the same QR; standalone creation is rejected", async () => {
  const query: Record<string, unknown> = {};
  let inserts = 0;
  let logoUnavailable = false;
  const logoReads: string[] = [];
  const getWorkspaceLogo = load<typeof import("../lib/data/workspace-logo.ts")>("lib/data/workspace-logo.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => ({ from(table: string) {
      assert.equal(table, "workspaces");
      return { select(fields: string) {
        assert.equal(fields, "logo_data_url");
        return { eq(column: string, id: string) {
          assert.equal(column, "id");
          logoReads.push(id);
          return { single: async () => logoUnavailable ? { data: null, error: new Error("Temporary failure") } : { data: { logo_data_url: logoDataUrl }, error: null } };
        } };
      } };
    } }) },
  }).getWorkspaceLogo;
  for (const name of ["select", "order", "eq", "insert"]) query[name] = () => { if (name === "insert") inserts++; return query; };
  query.single = query.maybeSingle = async () => ({ data: { ...structuredClone(draft), workspace_id: workspaceId }, error: null });
  query.range = async () => ({ data: [structuredClone(draft)], error: null, count: 1 });
  const data = load<typeof import("../lib/data/invoices.ts")>("lib/data/invoices.ts", {
    "../supabase/admin": { createSupabaseAdmin: () => ({ from: () => query, rpc: async (name: string, args: { p_input?: { action: string } }) => ({ data: name === "invoice_receivables" ? [] : args.p_input?.action === "delete" ? null : structuredClone(draft), error: null }) }) },
    "../invoices": invoices, "../customer-portal-links": links,
    "./invoice-connections": { validateInvoiceConnections: async () => {} },
    "./portal-domain-routing": { connectedPortalOrigin: async () => undefined },
    "./workspace-logo": { getWorkspaceLogo },
    "../invoice-links": {}, "./cached-member-avatars": {}, "../profile-avatar": {},
  });
  const expected = links.customerPortalUrl(draft);
  await assert.rejects(data.createInvoice({ ...draft.document, purchaseOrderId: undefined }, "staff"), { code: "P0001" });
  assert.equal(inserts, 0, "a standalone invoice cannot reach the database insert");
  const created = await data.createInvoice(draft.document, "staff");
  assert.equal(created.document.purchaseOrderId, draft.document.purchaseOrderId);
  assert.equal(created.customer_portal_url, expected);
  assert.equal(inserts, 1);
  assert.equal((await data.mutateInvoice(draft.id, "staff", { action: "save", document: draft.document })).customer_portal_url, expected);
  assert.equal((await data.getInvoice(draft.id))?.customer_portal_url, expected);
  assert.deepEqual(logoReads, []);
  assert.equal((await data.getInvoice(draft.id, { includeWorkspaceLogo: true }))?.workspace_logo_data_url, logoDataUrl);
  assert.deepEqual(logoReads, [workspaceId]);
  logoUnavailable = true;
  assert.equal((await data.getInvoice(draft.id, { includeWorkspaceLogo: true }))?.id, draft.id);
  assert.equal((await data.listInvoices()).invoices[0].customer_portal_url, expected);
  assert.equal(await data.mutateInvoice(draft.id, "staff", { action: "delete" }), null);
});

test("the printed invoice shows a real QR and an activation note only for drafts", () => {
  const { InvoicePaper } = load<typeof import("../components/invoice-paper.tsx")>("components/invoice-paper.tsx", {
    "@/components/brand-mark": { BrandMark: () => createElement("svg", { "aria-label": "NewAI" }) },
    "@/lib/invoices": invoices, "@/lib/invoice-banks": banks,
    "@/lib/invoice-payment-methods": {}, "@/components/payment-method-icon": { PaymentMethodIcon: () => null },
  });
  const invoice = { ...draft, customer_portal_url: links.customerPortalUrl(draft) };
  const html = renderToStaticMarkup(createElement(InvoicePaper, { invoice, today: "2026-10-26" }));
  assert.match(html, /<svg[^>]+height="132"/);
  assert.ok(html.includes(invoice.customer_portal_url!));
  assert.match(html, /Activates when invoice is issued/);
  assert.match(html, /aria-label="NewAI"/);
  const issued = renderToStaticMarkup(createElement(InvoicePaper, { invoice: { ...invoice, status: "issued", workspace_logo_data_url: logoDataUrl }, today: "2026-10-26" }));
  assert.match(issued, /<svg[^>]+height="132"/);
  assert.ok(issued.includes(logoDataUrl));
  assert.match(issued, /alt="Filazoo logo"/);
  assert.doesNotMatch(issued, /aria-label="NewAI"/);
  assert.doesNotMatch(issued, /Activates when/);
});

test("generated draft and issued PDFs embed the same signed customer QR", async () => {
  const renderer = await import("@react-pdf/renderer");
  const sharp = (await import("sharp")).default;
  const logo = await sharp({ create: { width: 97, height: 59, channels: 4, background: "#25865b" } }).webp().toBuffer();
  const qr = require("qrcode") as typeof import("qrcode");
  const encoded: string[] = [];
  const pdf = load<typeof import("../lib/invoice-pdf.tsx")>("lib/invoice-pdf.tsx", {
    "@react-pdf/renderer": renderer,
    qrcode: { ...qr, toDataURL: async (value: string, options: object) => { encoded.push(value); return qr.toDataURL(value, options); } },
    "./customer-portal-links": links, "./brand-assets": brandAssets,
    "./invoice-banks": banks, "./invoice-payment-methods": {},
    "./payment-icons": {}, "./invoices": invoices, "./invoice-links": {},
    "./data/workspace-logo": { getWorkspaceLogo: async (id?: string) => id === workspaceId ? `data:image/webp;base64,${logo.toString("base64")}` : null },
    "./workspace-logo-pdf": pdfLogo,
  });
  for (const status of ["draft", "issued"] as const) {
    const bytes = await pdf.renderInvoicePdf({ ...draft, status, workspace_id: workspaceId }, "2026-10-26");
    assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
    if (process.env.INVOICE_QR_ARTIFACTS) {
      mkdirSync("tmp/pdfs", { recursive: true });
      writeFileSync(`tmp/pdfs/workspace-logo-invoice-${status}.pdf`, bytes);
    }
    const images = bytes.toString("latin1").match(/<<[^<>]*\/Subtype \/Image[^<>]*>>/g) ?? [];
    assert.ok(images.some(image => image.includes("/Width 97\n") && image.includes("/Height 59\n")), "the workspace logo is embedded at its original dimensions");
    assert.ok(images.some(image => image.includes("/Width 396\n") && image.includes("/Height 396\n")), "the customer QR is embedded");
  }
  assert.deepEqual(encoded, [links.customerPortalUrl(draft), links.customerPortalUrl(draft)]);
  const customUrl = links.customerPortalUrl(draft, "https://portal.example.com")!;
  await pdf.renderInvoicePdf({ ...draft, customer_portal_url: customUrl }, "2026-10-26");
  assert.equal(encoded.at(-1), customUrl);
});
