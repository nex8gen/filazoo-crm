import { getLeadCatalogCategoryKeywords } from "../lead-catalog-categories.ts";

const genericCategories = new Set([
  "direct customer", "general", "miscellaneous", "other", "shopify b2b lead", "unclassified", "unknown",
]);

function words(value: string) {
  return value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").replace(/&/g, " and ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Match complete stored labels or known category aliases and return stored labels. */
export function matchLeadCatalogKeywords(product: string, categories: readonly string[]): string[] {
  const productLabel = words(product).join(" ");
  if (!productLabel) return [];
  const phrase = ` ${productLabel} `;
  const matches = new Map<string, { category: string; specificity: number }>();
  for (const category of categories) {
    const label = words(category).join(" ");
    if (!label || matches.has(label)) continue;
    const keywords = [label, ...getLeadCatalogCategoryKeywords(category).map(keyword => words(keyword).join(" "))];
    const matchingKeywords = keywords.filter(keyword =>
      keyword === productLabel || (keyword.length > 1 && !genericCategories.has(keyword) && phrase.includes(` ${keyword} `)));
    if (matchingKeywords.length) {
      matches.set(label, { category, specificity: Math.max(...matchingKeywords.map(keyword => keyword.length)) });
    }
  }
  return [...matches.values()].sort((a, b) => b.specificity - a.specificity).map(match => match.category);
}
