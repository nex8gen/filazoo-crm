import { z } from "zod";
import { invoiceDocumentSchema } from "../invoices.ts";
import { quotationDocumentSchema, type QuotationDocument } from "../quotations.ts";

type InvoiceHistoryRow = { number: number; status: string; document: unknown };
type QuotationHistoryRow = { version: number; quote_status: string; quote_document: unknown };
type Destination = { state: string; postalCode: string };
type EvidenceItem = {
  description: string;
  sku: string | null;
  variantSku: string | null;
  quantity: number;
  unitPriceMinor: number;
  amountReference: string;
};
type CommercialRecord = {
  kind: "invoice" | "quotation";
  status: "issued" | "shared" | "accepted" | "expired";
  use: "historical" | "existing_offer";
  issueDate: string;
  currency: string;
  number?: number;
  version?: number;
  validUntil?: string;
  dueDate?: string;
  dueDays?: number;
  paymentTerms?: string;
  preShipmentPercent?: number;
  itemCount: number;
  totalQuantity: number;
  items: EvidenceItem[];
  shipping: { amountMinor: number; destination: Destination | null; amountReference: string } | null;
};
type Candidate =
  | { kind: "invoice"; document: z.infer<typeof invoiceEvidenceSchema>; number: number }
  | { kind: "quotation"; document: QuotationDocument; version: number; status: "shared" | "accepted" };

const invoiceEvidenceSchema = invoiceDocumentSchema.safeExtend({
  items: invoiceDocumentSchema.shape.items.element.extend({ sku: z.string().trim().max(200).optional() }).array().min(1).max(100),
});
const usStates = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
const presentDate = (date: string) => dateFormat.format(new Date(`${date}T00:00:00Z`));
const presentMoney = (minor: number, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "code" }).format(minor / 100).replace(/\s+/g, " ");
const compactLine = (value: string) => value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);

/** Keep only an unambiguous US state and base ZIP from the saved ship-to address. */
function shippingDestination(value: string | undefined): Destination | null {
  const match = value?.trim().match(/\b([A-Z]{2})\s*,?\s+(\d{5})(?:-\d{4})?(?:[\s,]+(?:US|USA|United States(?: of America)?))?$/i);
  const state = match?.[1].toUpperCase();
  return state && match && usStates.has(state) ? { state, postalCode: match[2] } : null;
}

function invoiceFreightItem(line: z.infer<typeof invoiceEvidenceSchema>["items"][number]) {
  // Order invoices preserve the canonical description even when the builder strips its original order SKU.
  return !line.productSku && !line.variantSku && !line.variantId && (
    /^(?:shipping|freight)$/i.test(line.sku ?? "") || /^(?:shipping(?:\s*\/\s*delivery)?|freight)$/i.test(line.description)
  );
}

/** Project records from an already authorized, single-company read into bounded prompt evidence. */
export function projectEmailCommercialEvidence({ invoices, quotations, today }: {
  invoices: readonly InvoiceHistoryRow[];
  quotations: readonly QuotationHistoryRow[];
  today: string;
}): { records: CommercialRecord[]; amountReferences: { id: string; text: string }[] } {
  const candidates: Candidate[] = [];
  for (const invoice of invoices) {
    if (invoice.status !== "issued" || !Number.isSafeInteger(invoice.number)) continue;
    const result = invoiceEvidenceSchema.safeParse(invoice.document);
    if (result.success && result.data.issueDate <= today) candidates.push({ kind: "invoice", document: result.data, number: invoice.number });
  }
  for (const quote of quotations) {
    if ((quote.quote_status !== "shared" && quote.quote_status !== "accepted") || !Number.isSafeInteger(quote.version)) continue;
    const result = quotationDocumentSchema.safeParse(quote.quote_document);
    if (result.success && result.data.issueDate <= today) candidates.push({ kind: "quotation", document: result.data, status: quote.quote_status, version: quote.version });
  }

  const records: CommercialRecord[] = [];
  const amountReferences: { id: string; text: string }[] = [];
  const sequence = { invoice: 0, quotation: 0 };
  for (const candidate of candidates.sort((left, right) => right.document.issueDate.localeCompare(left.document.issueDate)).slice(0, 8)) {
    const document = candidate.document;
    const { issueDate, currency } = document;
    const kind = candidate.kind;
    const prefix = `${kind === "invoice" ? "invoice" : "quote"}:${++sequence[kind]}`;
    const merchandise = candidate.kind === "invoice" ? candidate.document.items.filter(line => !invoiceFreightItem(line)) : candidate.document.items;
    const items = merchandise.slice(0, 12);
    const validUntil = candidate.kind === "quotation" ? candidate.document.validUntil : undefined;
    const isExistingOffer = candidate.kind === "quotation" && candidate.status === "shared" && candidate.document.validUntil >= today
      && candidate.document.shippingConfirmed && Boolean(candidate.document.paymentTerms.trim()) && items.length === document.items.length;
    const label = kind === "invoice" ? `The invoice dated ${presentDate(issueDate)}` : `The ${isExistingOffer ? "" : "previous "}quotation dated ${presentDate(issueDate)}`;
    const qualification = isExistingOffer && validUntil ? `, valid through ${presentDate(validUntil)} for that quoted order` : " for that order";
    const amountReference = (suffix: string, text: string) => {
      const id = `${prefix}:${suffix}`;
      amountReferences.push({ id, text });
      return id;
    };

    const invoiceLineFreight = candidate.kind === "invoice" && !document.shippingMinor
      ? candidate.document.items.filter(invoiceFreightItem).reduce((sum, line) => sum + line.quantity * line.unitPriceMinor, 0)
      : 0;
    const shippingMinor = candidate.kind === "invoice"
      ? document.shippingMinor || invoiceLineFreight || null
      : candidate.document.shippingConfirmed ? document.shippingMinor : null;
    const destination = shippingDestination(document.shippingAddress);
    const lines = items.map((line, index) => {
      const description = compactLine(line.description) || "the specified item";
      const sku = line.productSku ? compactLine(line.productSku) : null;
      const variantSku = line.variantSku ? compactLine(line.variantSku) : null;
      const identity = variantSku || sku;
      const text = `${label} listed ${line.quantity} ${line.quantity === 1 ? "unit" : "units"} of ${description}${identity ? ` (${identity})` : ""} at ${presentMoney(line.unitPriceMinor, currency)} per unit${qualification}.`;
      return { description, sku, variantSku, quantity: line.quantity, unitPriceMinor: line.unitPriceMinor, amountReference: amountReference(`line:${index + 1}`, text) };
    });
    const shipping = shippingMinor === null ? null : {
      amountMinor: shippingMinor,
      destination,
      amountReference: amountReference("freight", `${label} listed ${presentMoney(shippingMinor, currency)} in freight${destination ? ` to ${destination.state} ${destination.postalCode}` : ""}${qualification}.`),
    };
    const details = candidate.kind === "invoice" ? {
      status: "issued" as const,
      number: candidate.number,
      dueDate: candidate.document.dueDate,
      dueDays: (Date.parse(candidate.document.dueDate) - Date.parse(issueDate)) / 86_400_000,
    } : {
      status: candidate.status === "shared" && candidate.document.validUntil < today ? "expired" as const : candidate.status,
      version: candidate.version,
      validUntil: candidate.document.validUntil,
      preShipmentPercent: candidate.document.preShipmentPercent,
      paymentTerms: compactLine(candidate.document.paymentTerms),
    };
    records.push({
      kind,
      use: isExistingOffer ? "existing_offer" : "historical",
      issueDate,
      currency,
      ...details,
      itemCount: merchandise.length,
      totalQuantity: merchandise.reduce((quantity, item) => quantity + item.quantity, 0),
      items: lines,
      shipping,
    });
  }
  return { records, amountReferences };
}
