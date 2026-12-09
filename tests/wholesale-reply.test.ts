import assert from "node:assert/strict";
import test from "node:test";
import { wholesaleInquiryTopics, wholesaleReplyProductFacts, wholesaleReplyTopics } from "../lib/ai/wholesale-reply.ts";
import { variantTag, type CrmProductRow } from "../lib/product-utils.ts";

test("captures every Ace Hardware commercial question without assuming a tier or allocation", () => {
  const inquiry = `Could you provide information regarding:
- Wholesale pricing and volume discounts
- Minimum order quantity
- Shipping options and costs to South Florida
- Payment terms
- Lead times and sample availability
- Private-label or custom packaging options (if available)

We are still finalizing whether this will begin as a pilot at our Bird Road location or as a simultaneous rollout across our four stores. We estimate 55–70 spools for one store or 220–280 spools for four stores.`;
  assert.deepEqual(wholesaleInquiryTopics(inquiry), wholesaleReplyTopics);
});

test("does not convert routine correspondence or quoted history into wholesale requests", () => {
  assert.deepEqual(wholesaleInquiryTopics("Please ship our samples to the same address."), []);
  assert.deepEqual(wholesaleInquiryTopics("Thanks!\n\nOn Monday, Karlo wrote:\n> Please send wholesale pricing, MOQ and shipping options."), []);
  assert.deepEqual(wholesaleInquiryTopics("We're opening a wholesale account. Can you quote shipping to South Florida?"), ["shipping"]);
  assert.deepEqual(wholesaleInquiryTopics("For bulk orders, can you provide lead times and payment terms?"), ["payment", "timing"]);
});

const product: CrmProductRow = {
  sku: "PLA-BASIC", name: "Basic PLA", image_url: null, material: "PLA", color: "Black, Blue",
  diameter: "1.75 mm", weight: "1 kg", price: 5.31, currency: "USD", moq: null, lead_time: "Confirm before order",
  stock_status: "Quote available", description: "EXW price tiers: 1+ pcs $5.31. Internal text ignored.", active: true, sheet_updated_at: null,
  tags: [
    "price-tier:1:5.31", "price-tier:100:5.00", "price-tier:500:4.79",
    variantTag([
      { id: "black", name: "Black", sku: "PLA-BASIC-BLK", price: "$5.31", stockStatus: "In stock", imageUrl: null },
      { id: "blue", name: "Blue", sku: "PLA-BASIC-BLU", price: "$5.60", stockStatus: "Backorder", imageUrl: null,
        options: [{ name: "Color", value: "Blue" }], costPerItem: "$3.00", compareAtPrice: "$10.00" },
    ]),
  ],
};

test("projects verified catalog fields and omits pricing when disabled", () => {
  const [result] = wholesaleReplyProductFacts([product, { ...product, sku: "DISABLED-SKU", active: false }], false);
  assert.deepEqual(result, {
    sku: "PLA-BASIC", name: "Basic PLA", material: "PLA", colors: ["Black", "Blue"], diameter: "1.75 mm", weight: "1 kg",
    moq: null, leadTime: "Confirm before order", stockStatus: "Quote available",
    variants: [
      { id: "black", name: "Black", sku: "PLA-BASIC-BLK", stockStatus: "In stock", options: [] },
      { id: "blue", name: "Blue", sku: "PLA-BASIC-BLU", stockStatus: "Backorder", options: [{ name: "Color", value: "Blue" }] },
    ],
  });
  assert.equal(wholesaleReplyProductFacts([product, { ...product, active: false }], false).length, 1);
});

test("preserves line price breaks and explicit EXW basis without exposing internal variant costs", () => {
  const [result] = wholesaleReplyProductFacts([product], true);
  assert.deepEqual(result.pricing, {
    currency: "USD", basis: "EXW", quantityBasis: "line", baseUnitPriceMinor: 531,
    tiers: [
      { minimumQuantity: 1, priceMinor: 531 },
      { minimumQuantity: 100, priceMinor: 500 },
      { minimumQuantity: 500, priceMinor: 479 },
    ],
    variantPrices: [{ variantId: "blue", unitPriceMinor: 560 }],
  });
  assert.doesNotMatch(JSON.stringify(result), /costPerItem|compareAtPrice|Internal text/);
});

test("keeps unusable catalog data unknown instead of inventing a minimum, price or trade basis", () => {
  const [result] = wholesaleReplyProductFacts([{
    ...product, moq: 0, price: null, tags: ["price-tier:1:0"], color: null, lead_time: "Not specified", weight: "—",
  }], true);
  assert.equal(result.moq, null);
  assert.equal(result.pricing, null);
  assert.equal(result.leadTime, null);
  assert.equal(result.weight, null);
  assert.equal(wholesaleReplyProductFacts([{ ...product, description: "Standard filament" }], true)[0].pricing?.basis, null);
});
