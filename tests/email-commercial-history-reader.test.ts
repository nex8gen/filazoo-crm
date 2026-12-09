import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { AiCustomerAccessError, assertAiCustomerAccess } from "../lib/ai/customer-access.ts";
import { projectEmailCommercialEvidence } from "../lib/ai/email-commercial-evidence.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";
import { blankInvoiceDocument } from "../lib/invoices.ts";
import type { QuotationDocument } from "../lib/quotations.ts";
import { currentWorkspaceContext, withWorkspaceViewer } from "../lib/workspace-context.ts";

const code = ts.transpileModule(readFileSync(new URL("../lib/data/email-commercial-evidence.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const viewer: WorkspaceViewer = {
  id: "seller", role: "bd_manager", displayName: "Seller", email: "seller@example.test",
  workspaceId: "a3beb96c-3689-4b5a-814b-f5aa764ffc20", workspaceName: "Workspace", ownerId: "owner",
};
const companyId = "buyer";
const expectedScope = { workspaceId: viewer.workspaceId, userId: viewer.id };
const invoice = { workspace_id: viewer.workspaceId, company_id: companyId, number: 309, status: "issued", document: {
  ...blankInvoiceDocument("2026-10-01"), customerName: "Buyer", shippingMinor: 4500,
  items: [{ description: "PLA Basic - Blue", productSku: "PLA-BASIC", variantSku: "PLA-BLUE", quantity: 50, unitPriceMinor: 799, taxBps: 0 }],
} };
const quotationDocument: QuotationDocument = {
  sellerName: "Seller", sellerAddress: "", customerName: "Buyer", customerEmail: "buyer@example.test",
  issueDate: "2026-12-01", validUntil: "2026-12-15", billingAddress: "", taxId: "", shippingAddress: "Miami, FL 33155",
  shippingRecipient: "", shippingPhone: "", shippingMinor: 0, shippingConfirmed: true,
  preShipmentPercent: 100, paymentTerms: "Payment before dispatch", notes: "", currency: "USD", subtotalMinor: 149000, totalMinor: 149000,
  items: [{ productSku: "PETG-PRO", sku: "PETG-PRO-BL", variantSku: "PETG-PRO-BL", description: "Pro PETG - Blue", pricingMode: "agreed", quantity: 200, unitPriceMinor: 745 }],
};
const quotation = { workspace_id: viewer.workspaceId, company_id: companyId, user_id: viewer.id, version: 1, quote_status: "shared", quote_document: quotationDocument };

type Table = "pipeline" | "invoices" | "catalogs";
type Row = Record<string, unknown>;

function fixture({ reassigned = false, unavailable = [] }: { reassigned?: boolean; unavailable?: Table[] } = {}) {
  const tables: Record<Table, Row[]> = {
    pipeline: [
      { workspace_id: viewer.workspaceId, company_id: companyId, owner_id: reassigned ? "someone-else" : viewer.id },
      { workspace_id: "other-workspace", company_id: companyId, owner_id: viewer.id },
    ],
    invoices: [invoice, { ...invoice, status: "draft", number: 310 }, { ...invoice, status: "void", number: 311 },
      { ...invoice, company_id: "different-buyer", number: 312 }, { ...invoice, workspace_id: "other-workspace", number: 313 }],
    catalogs: [quotation, { ...quotation, quote_status: "accepted", version: 2 }, { ...quotation, quote_status: "draft", version: 3 },
      { ...quotation, company_id: "different-buyer", version: 4 }, { ...quotation, user_id: "another-seller", version: 5 },
      { ...quotation, workspace_id: "other-workspace", version: 6 }],
  };
  const reads: { table: Table; filters: Record<string, unknown>; limit?: number; signal?: AbortSignal }[] = [];
  const db = {
    from(table: Table) {
      const read: typeof reads[number] = { table, filters: {} };
      reads.push(read);
      const currentRows = () => {
        assert.deepEqual(currentWorkspaceContext(), expectedScope);
        return tables[table].filter(row => row.workspace_id === currentWorkspaceContext()?.workspaceId && Object.entries(read.filters).every(([key, value]) =>
          Array.isArray(value) ? value.includes(row[key]) : value === row[key]));
      };
      const query = {
        select() { return query; },
        eq(key: string, value: string) { read.filters[key] = value; return query; },
        in(key: string, value: string[]) { read.filters[key] = Array.from(value); return query; },
        order() { return query; },
        limit(limit: number) { read.limit = limit; return query; },
        abortSignal(signal: AbortSignal) { read.signal = signal; return query; },
        async maybeSingle() { return { data: currentRows()[0] ?? null, error: null }; },
        async throwOnError() {
          const rows = currentRows();
          if (unavailable.includes(table)) throw new Error(`${table} unavailable`);
          read.signal?.throwIfAborted();
          return { data: rows.slice(0, read.limit) };
        },
      };
      return query;
    },
  };
  const deps: Record<string, unknown> = {
    "server-only": {},
    "../ai/customer-access.ts": { assertAiCustomerAccess },
    "../ai/email-commercial-evidence.ts": { projectEmailCommercialEvidence },
    "../quotations.ts": { quotationToday: () => "2026-12-09" },
    "../supabase/admin.ts": { createSupabaseAdmin: () => { assert.deepEqual(currentWorkspaceContext(), expectedScope); return db; } },
    "../workspace-context.ts": { withWorkspaceViewer },
  };
  const exports = {} as { loadEmailCommercialEvidence: (actor: WorkspaceViewer, company: string, includeQuotes: boolean, signal?: AbortSignal) => Promise<ReturnType<typeof projectEmailCommercialEvidence>> };
  vm.runInNewContext(code, { exports, require(name: string) { assert.ok(name in deps, name); return deps[name]; } });
  return { reads, load: (includeQuotes = true, signal?: AbortSignal) => exports.loadEmailCommercialEvidence(viewer, companyId, includeQuotes, signal) };
}

test("history reads the authorized workspace and company with owner and status filters", async () => {
  const app = fixture();
  const { signal } = new AbortController();
  const evidence = await app.load(true, signal);
  assert.deepEqual(app.reads, [
    { table: "pipeline", filters: { owner_id: viewer.id, company_id: companyId } },
    { table: "invoices", filters: { company_id: companyId, status: "issued" }, limit: 12, signal },
    { table: "catalogs", filters: { company_id: companyId, user_id: viewer.id, quote_status: ["shared", "accepted"] }, limit: 12, signal },
  ]);
  assert.deepEqual(evidence.records.map(record => [record.kind, record.number ?? record.version]), [["quotation", 1], ["quotation", 2], ["invoice", 309]]);
  assert.equal(currentWorkspaceContext(), undefined);
});

test("only invoices are fetched when quotation access is disabled", async () => {
  const app = fixture();
  const evidence = await app.load(false);
  assert.deepEqual(app.reads.map(read => read.table), ["pipeline", "invoices"]);
  assert.deepEqual(evidence.records.map(record => record.kind), ["invoice"]);
});

test("reassignment blocks commercial queries even with a matching row in another workspace", async () => {
  const app = fixture({ reassigned: true });
  await assert.rejects(app.load(), AiCustomerAccessError);
  assert.deepEqual(app.reads.map(read => read.table), ["pipeline"]);
});

test("a source outage preserves the other history and an entirely unavailable history fails", async () => {
  const onlyInvoices = await fixture({ unavailable: ["catalogs"] }).load();
  assert.deepEqual(onlyInvoices.records.map(record => record.kind), ["invoice"]);
  const onlyQuotations = await fixture({ unavailable: ["invoices"] }).load();
  assert.deepEqual(onlyQuotations.records.map(record => record.kind), ["quotation", "quotation"]);
  await assert.rejects(fixture({ unavailable: ["invoices", "catalogs"] }).load(), /invoices unavailable/);
  await assert.rejects(fixture({ unavailable: ["invoices"] }).load(false), /invoices unavailable/);
});
