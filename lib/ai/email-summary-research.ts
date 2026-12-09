import { publicResearchUrl, type CustomerResearch, type ResearchIdentity } from "./customer-research.ts";
import { parseEmailSummary, type EmailSummary } from "./email-summary.ts";
import { aiFailure } from "./failure-server.ts";
import { readAiFailureDiagnostic } from "./failure.ts";
import { z } from "zod";

export type SummaryResearch = Omit<CustomerResearch, "status"> & {
  status: NonNullable<EmailSummary["research"]>["status"];
};

const savedResearchSchema = z.object({
  status: z.enum(["complete", "no_results", "unavailable", "disabled", "no_identity"]),
  checkedAt: z.string().datetime({ offset: true }),
  findings: z.string(),
  sources: z.array(z.object({ id: z.string(), label: z.string(), url: z.string(), recordedAt: z.string() })),
  queries: z.array(z.string()),
  warning: z.string().optional(),
  diagnostic: z.unknown().transform(readAiFailureDiagnostic).optional(),
});

export function parseSavedEmailResearch(output: string): SummaryResearch {
  const research = savedResearchSchema.parse(JSON.parse(output));
  return { ...research, sources: research.sources.filter(source => publicResearchUrl(source.url)) };
}

export function summaryResearchEvidence(research: SummaryResearch, companyFindings: EmailSummary["companyFindings"]): Pick<EmailSummary, "research" | "companyFindings"> {
  const sources = research.status === "complete" ? research.sources : [];
  const ids = new Set(sources.map(source => source.id));
  const findings = (companyFindings ?? []).flatMap(finding => {
    const sourceIds = [...new Set(finding.sourceIds.filter(id => ids.has(id)))];
    return sourceIds.length ? [{ ...finding, sourceIds }] : [];
  });
  return {
    companyFindings: findings,
    research: { status: research.status, checkedAt: research.checkedAt, sources: sources.map(({ id, label, url }) => ({ id, label, url })), warning: research.warning, diagnostic: research.diagnostic },
  };
}

/** Send public identity only, never the conversation or private CRM notes. */
export async function loadSummaryResearch({ allowed, identity, research }: {
  allowed: boolean;
  identity: ResearchIdentity;
  research: (identity: ResearchIdentity) => Promise<CustomerResearch>;
}): Promise<SummaryResearch> {
  const empty = { checkedAt: new Date().toISOString(), findings: "", sources: [], queries: [] };
  if (!allowed) return { ...empty, status: "disabled" };
  const name = identity.name?.trim();
  if (!publicResearchUrl(identity.website) && (!name || /^(unknown company|no linked company|unknown|customer)$/i.test(name))) {
    return { ...empty, status: "no_identity" };
  }
  try {
    const result = await research(identity);
    return { ...result, sources: result.sources.filter(source => publicResearchUrl(source.url)) };
  } catch (error) {
    // Research failures must not prevent summarizing the conversation.
    return { ...empty, status: "unavailable", diagnostic: aiFailure(error, "email-summary-research").diagnostic };
  }
}

/** Source links and research status come from the server, never model output. */
export function attachSummaryResearch(output: string, research: SummaryResearch, requireGroundedProducts = false): string {
  const summary = parseEmailSummary(output);
  const evidence = summaryResearchEvidence(research, summary.companyFindings);
  return JSON.stringify({ ...summary, ...evidence, ...groundSummaryProducts(summary, evidence.research, requireGroundedProducts) });
}

export function groundSummaryProducts(summary: Pick<EmailSummary, "productRecommendations" | "productSkus" | "products" | "productMatchStatus">, research: EmailSummary["research"], requireGroundedProducts: boolean) {
  const ids = new Set(research?.sources.map(source => source.id));
  const verifiedIds = (values: string[]) => [...new Set(values.filter(id => ids.has(id)))];
  const selected = new Set(summary.productSkus ?? []);
  const productRecommendations = (summary.productRecommendations ?? []).flatMap(recommendation => {
    const sourceIds = verifiedIds(recommendation.sourceIds);
    if (!selected.has(recommendation.sku) || (recommendation.basis === "opportunity" && !sourceIds.length)) return [];
    return [{ ...recommendation, sourceIds }];
  });
  // A rejected inferred recommendation cannot survive as a context-free product card.
  const valid = new Set(productRecommendations.map(item => item.sku));
  const rejected = new Set((requireGroundedProducts ? summary.productSkus ?? [] : (summary.productRecommendations ?? [])
    .filter(item => item.basis === "opportunity").map(item => item.sku)).filter(sku => !valid.has(sku)));
  return { productRecommendations,
    productSkus: summary.productSkus?.filter(sku => !rejected.has(sku)),
    products: summary.products?.filter(product => !rejected.has(product.sku)),
    productMatchStatus: summary.productMatchStatus === "matched" && !summary.products?.some(product => !rejected.has(product.sku)) ? "no_match" : summary.productMatchStatus,
  };
}
