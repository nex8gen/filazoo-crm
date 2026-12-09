import { splitQuotedEmail } from "../email-content.ts";
import { invoiceProduct, productUnitPrice } from "../invoice-links.ts";
import { variantsFromTags, type CrmProductRow } from "../product-utils.ts";

export const wholesaleReplyTopics = ["pricing", "orderMinimum", "shipping", "payment", "timing", "samples", "customization"] as const;
export type WholesaleInquiryTopic = typeof wholesaleReplyTopics[number];

const wholesaleContext = /\b(?:wholesale|b2b|resell(?:er|ing|ers)?|resale|retail rollout|trade (?:account|pricing)|bulk (?:orders?|buy|purchases?|prices?|pricing|discounts?|quantit(?:y|ies))|distribution (?:partner|agreement))\b/i;
const topicPatterns: Record<WholesaleInquiryTopic, RegExp> = {
  pricing: /\b(?:wholesale pricing|prices?|pricing|price[ -]?list|volume (?:tiers?|discounts?)|quantity breaks?|discounts?|quotes?|quotations?)\b/i,
  orderMinimum: /\b(?:moqs?|minimum (?:opening )?orders?|min\.? order|order minimums?|minimum (?:quantit(?:y|ies)|spools?|units?))\b/i,
  shipping: /\b(?:shipping|freight|delivery (?:options?|costs?|charges?|rates?|to)|ship to|shipped to)\b/i,
  payment: /\b(?:payment (?:terms?|options?|methods?|conditions?|polic(?:y|ies))|credit terms?|net[ -]?(?:terms?|\d+)|pay(?:ment)? in advance|prepay(?:ment)?)\b/i,
  timing: /\b(?:lead[ -]?times?|turnaround|dispatch (?:times?|dates?)|delivery (?:times?|dates?|windows?|estimates?)|ship(?:ping)? (?:times?|dates?|timelines?)|transit times?|how long)\b/i,
  samples: /\b(?:samples?|sample[ -]?kits?)\b/i,
  customization: /\b(?:private[ -]?label(?:ing|ling)?|white[ -]?label(?:ing|ling)?|custom (?:packaging|labels?|branding|colou?rs?)|own brand|branded packaging)\b/i,
};

/** Identify the commercial topics raised in this email for coverage, without inferring quantities or terms. */
export function wholesaleInquiryTopics(text: string): WholesaleInquiryTopic[] {
  const authored = splitQuotedEmail(text).current;
  const withoutFreightPricing = authored.replace(/\b(?:(?:shipping|freight|delivery)\s+(?:prices?|pricing|quotes?|discounts?)|(?:prices?|pricing|quotes?)\s+(?:for\s+)?(?:shipping|freight|delivery))\b/gi, "");
  const topics = wholesaleReplyTopics.filter(topic => topicPatterns[topic].test(topic === "pricing" ? withoutFreightPricing : authored));
  const multiTopicCommercialInquiry = topics.length > 1 && (topics.includes("orderMinimum")
    || topics.includes("customization") || (topics.includes("pricing") && topics.includes("payment")));
  return wholesaleContext.test(authored) || multiTopicCommercialInquiry ? topics : [];
}

function knownProductText(value: string | null) {
  const text = value?.trim();
  return text && !/^(?:[—–-]|n\/?a|not specified|unknown)$/i.test(text) ? text : null;
}

function priceEvidence(row: CrmProductRow) {
  const product = invoiceProduct({ ...row, tags: row.tags ?? [] });
  if (!/^[A-Z]{3}$/.test(product.currency)) return null;
  const baseUnitPriceMinor = product.priceMinor != null && product.priceMinor > 0 ? product.priceMinor : null;
  const tiers = product.tiers.filter(tier => Number.isSafeInteger(tier.minimumQuantity) && tier.priceMinor > 0);
  const variantPrices = product.variants.flatMap(variant => {
    // The existing price resolver applies a distinct variant price at every tier.
    if (variant.priceMinor === product.priceMinor) return [];
    const priceMinor = productUnitPrice(product, product.moq, variant.id);
    return [{ variantId: variant.id, unitPriceMinor: priceMinor != null && priceMinor > 0 ? priceMinor : null }];
  });
  if (baseUnitPriceMinor === null && !tiers.length && !variantPrices.some(variant => variant.unitPriceMinor !== null)) return null;
  const basis = row.description?.match(/^\s*(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\s+(?:unit\s+)?(?:price(?:s|\s+tiers)?|pricing|quote)\b/i)?.[1]?.toUpperCase() ?? null;
  return { currency: product.currency, basis, quantityBasis: "line", baseUnitPriceMinor, tiers, variantPrices } as const;
}

/** Project active CRM rows into prompt evidence. Retail presentation and binding quotes still need exact matches. */
export function wholesaleReplyProductFacts(rows: readonly CrmProductRow[], includePricing: boolean) {
  return rows.filter(row => row.active).map(row => {
    const colors = (row.color ?? "").split(",").map(knownProductText).filter(color => color !== null);
    const stockStatus = knownProductText(row.stock_status);
    return {
      sku: row.sku,
      name: row.name,
      material: knownProductText(row.material),
      colors,
      diameter: knownProductText(row.diameter),
      weight: knownProductText(row.weight),
      moq: row.moq != null && Number.isSafeInteger(row.moq) && row.moq > 0 ? row.moq : null,
      leadTime: knownProductText(row.lead_time),
      stockStatus,
      variants: variantsFromTags(row.tags ?? [], colors, row.sku, "", stockStatus ?? "").map(variant => ({
        id: variant.id, sku: variant.sku, name: variant.name, options: variant.options ?? [], stockStatus: knownProductText(variant.stockStatus),
      })),
      ...(includePricing ? { pricing: priceEvidence(row) } : {}),
    };
  });
}
