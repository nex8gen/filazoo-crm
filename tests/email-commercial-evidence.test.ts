import assert from "node:assert/strict";
import test from "node:test";
import { projectEmailCommercialEvidence } from "../lib/ai/email-commercial-evidence.ts";
import { blankInvoiceDocument } from "../lib/invoices.ts";
import type { QuotationDocument } from "../lib/quotations.ts";

const today = "2026-12-09";
const shipTo = "123 Shipping Avenue\nMiami, FL 33155-1234\nUnited States";
const invoice = {
  number: 309,
  status: "issued",
  document: {
    ...blankInvoiceDocument("2026-10-01"),
    buyerName: "Private name alias",
    customerName: "Synthetic buyer",
    customerEmail: "synthetic@example.test",
    customerAddress: "Confidential billing address",
    customerTaxId: "Confidential tax ID",
    shippingAddress: shipTo,
    shippingRecipient: "Synthetic receiver",
    shippingPhone: "555-0100",
    paymentInstructions: "Confidential payment details",
    notes: "Confidential notes",
    dueDate: "2026-10-31",
    shippingMinor: 4500,
    items: [{ description: "PLA Basic - Blue", productSku: "PLA-BASIC", variantSku: "PLA-BLUE", quantity: 50, unitPriceMinor: 799, taxBps: 0 }],
  },
};
const quotationDocument: QuotationDocument = {
  sellerName: "Synthetic seller", sellerAddress: "Confidential seller address", customerName: "Synthetic buyer", customerEmail: "synthetic@example.test",
  issueDate: "2026-12-01", validUntil: "2026-12-15", billingAddress: "Confidential billing address", taxId: "Confidential tax ID",
  shippingAddress: shipTo, shippingRecipient: "Synthetic receiver", shippingPhone: "555-0100", shippingMinor: 0, shippingConfirmed: true,
  preShipmentPercent: 100, paymentTerms: "Payment before dispatch", notes: "Confidential notes", currency: "USD", subtotalMinor: 149000, totalMinor: 149000,
  items: [{ productSku: "PETG-PRO", sku: "PETG-PRO-BL", variantSku: "PETG-PRO-BL", description: "Pro PETG - Blue", pricingMode: "agreed", quantity: 200, unitPriceMinor: 745 }],
};
const quotation = { version: 1, quote_status: "shared", quote_document: quotationDocument };

test("issued invoice evidence retains exact product history and a dated, minimized freight record", () => {
  const report = projectEmailCommercialEvidence({ invoices: [invoice], quotations: [], today });
  assert.equal(report.records.length, 1);
  const record = report.records[0];
  assert.equal(record.use, "historical");
  assert.equal(record.status, "issued");
  assert.equal(record.dueDays, 30);
  assert.deepEqual(record.items[0], { description: "PLA Basic - Blue", sku: "PLA-BASIC", variantSku: "PLA-BLUE", quantity: 50, unitPriceMinor: 799, amountReference: "invoice:1:line:1" });
  assert.deepEqual(record.shipping, { amountMinor: 4500, destination: { state: "FL", postalCode: "33155" }, amountReference: "invoice:1:freight" });
  assert.match(report.amountReferences[0].text, /invoice dated October 1, 2026.*50 units.*USD 7\.99 per unit for that order/);
  assert.match(report.amountReferences[1].text, /invoice dated October 1, 2026.*USD 45\.00 in freight to FL 33155 for that order/);
  assert.doesNotMatch(JSON.stringify(report), /Confidential|Shipping Avenue|1234|555-0100|example\.test|Private name alias/);
});

test("quotes retain explicit zero freight and payment terms, with active status reserved for complete shared offers", () => {
  const response = projectEmailCommercialEvidence({ invoices: [], quotations: [quotation, { ...quotation, quote_status: "accepted" }, { ...quotation, quote_document: { ...quotationDocument, validUntil: "2026-12-03" } }], today });
  assert.deepEqual(response.records.map(({ status, use }) => ({ status, use })), [
    { status: "shared", use: "existing_offer" }, { status: "accepted", use: "historical" }, { status: "expired", use: "historical" },
  ]);
  assert.equal(response.records[0].paymentTerms, "Payment before dispatch");
  assert.equal(response.records[0].preShipmentPercent, 100);
  assert.equal(response.records[0].shipping?.amountMinor, 0);
  assert.match(response.amountReferences.find(ref => ref.id === "quote:1:freight")!.text, /USD 0\.00 in freight to FL 33155, valid through December 15, 2026 for that quoted order/);
  assert.match(response.amountReferences.find(ref => ref.id === "quote:3:line:1")!.text, /previous quotation dated December 1, 2026.*200 units.*USD 7\.45 per unit for that order/);
  assert.doesNotMatch(JSON.stringify(response), /Confidential|Shipping Avenue|555-0100|example\.test/);
});

test("unissued, superseded, future and invalid records supply no amounts", () => {
  const result = projectEmailCommercialEvidence({
    invoices: [{ ...invoice, status: "draft" }, { ...invoice, status: "void" }, { ...invoice, document: { ...invoice.document, issueDate: "2026-12-10", dueDate: "2026-12-12" } }, { ...invoice, document: {} }],
    quotations: [{ ...quotation, quote_status: "draft" }, { ...quotation, quote_status: "superseded" }, { ...quotation, quote_status: "cancelled" }, { ...quotation, quote_document: { ...quotationDocument, totalMinor: 1 } }],
    today,
  });
  assert.deepEqual(result, { records: [], amountReferences: [] });
});

test("unknown and default freight stays unconfirmed, and line bounds cannot turn a partial quote into an existing offer", () => {
  const manyItems = Array.from({ length: 13 }, () => quotationDocument.items[0]);
  const result = projectEmailCommercialEvidence({
    invoices: [{ ...invoice, document: { ...invoice.document, shippingMinor: 0, shippingAddress: "Only a reference 33155" } }],
    quotations: [{ ...quotation, quote_document: { ...quotationDocument, shippingConfirmed: false } }, { ...quotation, quote_document: { ...quotationDocument, items: manyItems, subtotalMinor: 149000 * 13, totalMinor: 149000 * 13 } }],
    today,
  });
  assert.equal(result.records[0].shipping, null);
  assert.equal(result.records[0].use, "historical");
  assert.equal(result.records[1].itemCount, 13);
  assert.equal(result.records[1].items.length, 12);
  assert.equal(result.records[1].use, "historical");
  assert.equal(result.records[2].shipping, null);
  assert.equal(result.amountReferences.some(ref => ref.id === "invoice:1:freight"), false);
});

test("order-invoice freight lines remain historical, and a separate charge takes precedence", () => {
  const items = [
    ...invoice.document.items,
    { description: "Shipping / delivery", quantity: 2, unitPriceMinor: 1000, taxBps: 0 },
    { description: "Other delivery", sku: "FREIGHT", quantity: 1, unitPriceMinor: 1230, taxBps: 0 },
    { description: "Freight", productSku: "PLA-FREIGHT", quantity: 5, unitPriceMinor: 790, taxBps: 0 },
  ];
  const result = projectEmailCommercialEvidence({ invoices: [
    { ...invoice, document: { ...invoice.document, items, shippingMinor: 0 } },
    { ...invoice, document: { ...invoice.document, items, shippingMinor: 1500 } },
  ], quotations: [], today });
  assert.equal(result.records[0].shipping?.amountMinor, 3230);
  assert.equal(result.records[1].shipping?.amountMinor, 1500);
  assert.equal(result.records[0].itemCount, 2);
  assert.equal(result.records[0].totalQuantity, 55);
  assert.deepEqual(result.records[0].items.map(item => item.sku), ["PLA-BASIC", "PLA-FREIGHT"]);
  assert.match(result.amountReferences.find(ref => ref.id === "invoice:1:freight")!.text, /October 1, 2026.*USD 32\.30.*for that order/);
});
