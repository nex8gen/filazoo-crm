"use server";

import { aiFailure, ProviderAiError } from "@/lib/ai/failure-server";
import { checkGatewayAdmission, fetchGatewayCredits, gatewayCreditAvailability } from "@/lib/ai/gateway-health";
import { resolveGatewayToken } from "@/lib/ai/provider-credentials";
import { requireWorkspaceMember } from "@/lib/auth";
import { getAiSettings } from "@/lib/data/ai-settings";
import { withWorkspaceViewer } from "@/lib/workspace-context";

async function checkGatewayBalance(token: string) {
  try {
    const response = await fetchGatewayCredits(token);
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new ProviderAiError(response, payload);
    return { credits: gatewayCreditAvailability(payload) };
  } catch (error) {
    return { failure: aiFailure(error, "gateway_health").diagnostic };
  }
}

async function checkGateway() {
  const token = resolveGatewayToken();
  if (!token) return {
    credentials: "missing" as const,
    admission: "unknown" as const,
    failure: aiFailure(new Error("AI Gateway credentials are missing."), "gateway_health", { code: "configuration" }).diagnostic,
  };

  const credentials = process.env.AI_GATEWAY_API_KEY?.trim() ? "api-key" as const : "oidc" as const;
  const [balance, admission] = await Promise.all([checkGatewayBalance(token), checkGatewayAdmission(token)]);
  return { credentials, admission, ...balance };
}

export async function checkAiAvailability() {
  const viewer = await requireWorkspaceMember(["admin"]);
  const [workspaceEnabled, gateway] = await Promise.all([
    withWorkspaceViewer(viewer, async () => {
      try { return (await getAiSettings()).policy.enabled; }
      catch { return null; }
    }),
    checkGateway(),
  ]);
  return { workspaceEnabled, gateway };
}
