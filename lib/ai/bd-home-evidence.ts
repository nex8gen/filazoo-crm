import "server-only";
import type { AiPolicy } from "@/lib/ai-policy";
import type { WorkspaceViewer } from "@/lib/auth";
import type { BdHomePrompt } from "@/lib/home-prompts";
import { readBdHomeCustomerEvidence } from "./bd-home-customer-evidence";
import { readBdHomeTradeEvidence } from "./bd-home-trade-evidence";

export async function readBdHomeEvidence(viewer: WorkspaceViewer, data: AiPolicy["data"], id: BdHomePrompt["id"], signal: AbortSignal) {
  switch (id) {
    case "repeatQuoteViews":
    case "deliveryRisk":
    case "dealWin":
      return readBdHomeTradeEvidence(viewer, data, id, undefined, signal);
    case "todayFollowups":
    case "urgentReplies":
    case "dormantReturns":
    case "nextMeeting":
    case "germanyInterest":
      return readBdHomeCustomerEvidence(viewer, data, id, undefined, signal);
  }
}
