import type { AgentActionResult, AgentProposal } from "./agent-actions.ts";
import type { AssistantActivity, ResearchProgress } from "./research-progress.ts";

export type AiPartnerState = "ready" | "listening" | "thinking" | "searching" | "responding" | "clarifying" | "planning" | "working" | "reviewing" | "complete" | "error";

type PartnerAction = { proposal: AgentProposal; result?: AgentActionResult };
type PartnerActivity = { state: AiPartnerState; label: string };
type PartnerActivityInput = {
  role: "chat" | "agent";
  readyForDisplay: boolean;
  hasDraft?: boolean;
  pending?: boolean;
  reconnecting?: boolean;
  writing?: boolean;
  needsClarification?: boolean;
  replyComplete?: boolean;
  failed?: boolean;
  imageBusy?: boolean;
  workLabel?: string;
  researchPhase?: ResearchProgress["phase"];
  steps?: readonly AssistantActivity[];
  actions?: readonly PartnerAction[];
  now?: number;
};

const lookupSteps = new Set([
  "Loading workspace context",
  "Loading customer records",
  "Looking up saved records",
  "Screening the customer population",
  "Reviewing sales activity",
  "Reviewing customer conversations and sales",
  "Reading customer email exchanges",
  "Searching customer emails",
  "Finding conversation-based opportunities",
  "Checking customer buying signals",
]);

const planningSteps = new Set([
  "Preparing the action plan",
  "Checking available actions",
  "Checking proposed action",
  "Preparing actions for review",
]);

const answerSteps = new Set([
  "Preparing your answer",
  "Writing sales review",
  "Finalizing your answer",
  "Preparing a follow-up question",
]);

function hasPendingReview({ proposal, result }: PartnerAction, now: number) {
  return proposal.approvalMode === "ask" && (!result?.status || result.status === "pending") &&
    !result?.error && !result?.workflow && Date.parse(proposal.expiresAt) > now;
}

function currentWorkflowStep(action: PartnerAction): PartnerAction {
  const { result } = action;
  return result?.status === "pending" && result.awaitingAction
    ? { proposal: result.awaitingAction, result: result.awaitingResult }
    : action;
}

export function aiPartnerActivity(input: PartnerActivityInput): PartnerActivity {
  const ready: PartnerActivity = { state: "ready", label: input.role === "chat" ? "Ready to chat" : "Ready to work" };
  if (!input.readyForDisplay) return ready;
  if (input.failed) return { state: "error", label: "Request interrupted" };
  if (input.reconnecting) return { state: "thinking", label: "Reconnecting to your workspace… Your request will continue automatically." };
  if (input.imageBusy) return { state: "working", label: "Generating image…" };
  if (input.role === "agent" && input.workLabel) return { state: "working", label: input.workLabel };

  if (input.pending) {
    if (input.researchPhase === "searching") return { state: "searching", label: "Searching the web" };
    if (input.researchPhase === "reading") return { state: "searching", label: "Reading company websites" };
    const step = input.steps?.findLast(activity => activity.status === "active");
    if (step && lookupSteps.has(step.label)) return { state: "searching", label: step.label };
    if (step && input.role === "agent" && planningSteps.has(step.label)) return { state: "planning", label: step.label };
    if (step && answerSteps.has(step.label)) return { state: "responding", label: step.label };
    if (input.researchPhase === "writing") return { state: "responding", label: "Writing reply…" };
    return { state: "thinking", label: step?.label ?? "Thinking…" };
  }

  const actions = input.role === "agent" ? input.actions ?? [] : [];
  const currentActions = actions.map(currentWorkflowStep);
  if (currentActions.some(({ result }) => result?.status === "running")) return { state: "working", label: "Working…" };
  if (input.writing) return { state: "responding", label: "Writing reply…" };
  if (currentActions.some(({ result }) => result?.status === "failed")) return { state: "error", label: "Needs attention" };
  if (currentActions.some(({ result }) => result?.status === "expired")) {
    return { state: "error", label: "This proposal expired. Ask the agent to prepare it again." };
  }
  if (currentActions.some(({ result }) => result?.status === "unknown")) return { state: "ready", label: "Checking needed" };
  if (currentActions.some(action => hasPendingReview(action, input.now ?? Date.now()))) return { state: "reviewing", label: "Ready for review" };
  if (input.hasDraft) return { state: "listening", label: "Listening…" };
  if (input.role === "chat") {
    if (input.needsClarification) return { state: "clarifying", label: "Waiting for more detail" };
    if (input.replyComplete) return { state: "complete", label: "Reply ready" };
  }
  if (actions.length && actions.every(({ result }) => result?.status === "completed")) return { state: "complete", label: "Work complete" };
  return ready;
}
