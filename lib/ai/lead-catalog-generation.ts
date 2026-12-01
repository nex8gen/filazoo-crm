import "server-only";
import { quoteAiBudget } from "./budget.ts";
import { budgetedAiFetch, readBudgetRate } from "./budget-server.ts";
import { ProviderAiError } from "./failure-server.ts";
import { resolveGatewayTokenAsync } from "./provider-credentials.ts";

const maxReservationMicros = 20_000;

type CatalogModelResponse = {
  status?: string;
  output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
};

export async function generateLeadCatalogText(userId: string, body: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted();
  const token = await resolveGatewayTokenAsync();
  if (!token) throw new Error("AI classification is not configured.");

  const rate = await readBudgetRate(String(body.model));
  if (quoteAiBudget(body, rate).reservedMicros > maxReservationMicros) {
    throw new Error("The classification request exceeds its AI spending limit.");
  }
  const response = await budgetedAiFetch(userId)("https://ai-gateway.vercel.sh/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal,
  });
  const result = await response.json().catch(() => ({})) as CatalogModelResponse;
  if (!response.ok) throw new ProviderAiError(response, result, "gateway");
  if (result.status === "incomplete") throw new Error("AI classification did not complete.");
  return result.output?.filter(item => item.type === "message").flatMap(item => item.content ?? [])
    .filter(part => part.type === "output_text").map(part => part.text ?? "").join("") ?? "";
}
