import "server-only";
import type { AiPolicy } from "../ai-policy.ts";
import type { AppLanguage } from "../app-language.ts";
import type { WorkspaceViewer } from "../auth.ts";
import type { OwnerHomePrompt } from "../home-prompts.ts";
import { ownerHomeReportSchema } from "./owner-home-report.ts";

export async function readOwnerHomeReport(viewer: WorkspaceViewer, policy: AiPolicy["data"], prompt: OwnerHomePrompt, language: AppLanguage, signal: AbortSignal) {
  if (prompt.group === "performance") {
    const { readOwnerHomePerformanceReport } = await import("./owner-home-performance-report.ts");
    return ownerHomeReportSchema.parse(await readOwnerHomePerformanceReport(viewer, policy, prompt.id, language, undefined, signal));
  }
  if (prompt.group === "customers") {
    const { readOwnerHomeCustomerReport } = await import("./owner-home-customer-report.ts");
    return ownerHomeReportSchema.parse(await readOwnerHomeCustomerReport(viewer, policy, prompt.id, language, undefined, signal));
  }
  const { readOwnerHomeMarketReport } = await import("./owner-home-market-report.ts");
  return ownerHomeReportSchema.parse(await readOwnerHomeMarketReport(viewer, policy, prompt.id, language, undefined, signal));
}
