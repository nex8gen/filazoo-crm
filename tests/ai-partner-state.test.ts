import assert from "node:assert/strict";
import test from "node:test";
import type { AgentProposal } from "../lib/ai/agent-actions.ts";
import type { AssistantActivity } from "../lib/ai/research-progress.ts";
import { aiPartnerActivity } from "../lib/ai/partner-state.ts";

const now = Date.parse("2026-12-03T00:00:00.000Z");
const chat = { role: "chat", readyForDisplay: true, now } as const;
const agent = { role: "agent", readyForDisplay: true, now } as const;
const proposal: AgentProposal = {
  id: "test-proposal",
  approvalMode: "ask",
  expiresAt: "2026-12-03T00:30:00.000Z",
  action: { type: "add_company_note", companyId: "test-company", companyName: "Test company", note: "Follow up next week." },
};

test("the character stays ready when the conversation is opening or its access is unverified", () => {
  assert.deepEqual(aiPartnerActivity({ ...chat, readyForDisplay: false, failed: true, pending: true, researchPhase: "searching" }), {
    state: "ready", label: "Ready to chat",
  });
  assert.deepEqual(aiPartnerActivity({ ...agent, readyForDisplay: false, workLabel: "Sending email…", actions: [{ proposal }] }), {
    state: "ready", label: "Ready to work",
  });
});

test("chat listens, thinks, and responds based on the active turn", () => {
  assert.equal(aiPartnerActivity({ ...chat, hasDraft: true }).state, "listening");
  assert.deepEqual(aiPartnerActivity({ ...chat, pending: true }), { state: "thinking", label: "Thinking…" });
  assert.deepEqual(aiPartnerActivity({ ...chat, pending: true, researchPhase: "reading" }), {
    state: "searching", label: "Reading company websites",
  });
  assert.equal(aiPartnerActivity({ ...chat, pending: true, researchPhase: "writing" }).state, "responding");
  assert.equal(aiPartnerActivity({ ...chat, writing: true }).state, "responding");
  assert.equal(aiPartnerActivity({ ...chat, reconnecting: true, pending: true, researchPhase: "searching" }).state, "thinking");
  assert.equal(aiPartnerActivity({ ...chat, failed: true }).state, "error");
});

test("chat gives priority to the current action over a clarification or finished reply", () => {
  assert.deepEqual(aiPartnerActivity({ ...chat, needsClarification: true }), { state: "clarifying", label: "Waiting for more detail" });
  assert.deepEqual(aiPartnerActivity({ ...chat, replyComplete: true }), { state: "complete", label: "Reply ready" });
  assert.equal(aiPartnerActivity({ ...chat, needsClarification: true, hasDraft: true }).state, "listening");
  assert.equal(aiPartnerActivity({ ...chat, needsClarification: true, pending: true }).state, "thinking");
  assert.equal(aiPartnerActivity({ ...chat, needsClarification: true, failed: true }).state, "error");
  assert.equal(aiPartnerActivity({ ...chat, replyComplete: true, writing: true }).state, "responding");
  assert.equal(aiPartnerActivity({ ...chat, replyComplete: true, readyForDisplay: false }).state, "ready");
});

test("the agent asks for details and completes text replies while giving priority to action results", () => {
  assert.deepEqual(aiPartnerActivity({ ...agent, needsClarification: true, replyComplete: true }), {
    state: "clarifying", label: "Waiting for more detail",
  });
  assert.equal(aiPartnerActivity({ ...agent, needsClarification: true, hasDraft: true }).state, "listening");
  const reply = { ...agent, replyComplete: true };
  assert.deepEqual(aiPartnerActivity(reply), { state: "complete", label: "Reply ready" });
  assert.equal(aiPartnerActivity({ ...reply, writing: true }).state, "responding");
  assert.equal(aiPartnerActivity({ ...reply, readyForDisplay: false }).state, "ready");
  assert.equal(aiPartnerActivity({ ...reply, actions: [{ proposal }] }).state, "reviewing");
  assert.equal(aiPartnerActivity({ ...reply, actions: [{ proposal, result: { status: "running" } }] }).state, "working");
  assert.equal(aiPartnerActivity({ ...reply, actions: [{ proposal, result: { status: "failed" } }] }).state, "error");
  assert.equal(aiPartnerActivity({ ...reply, actions: [{ proposal, result: { status: "declined" } }] }).state, "ready");
  assert.deepEqual(aiPartnerActivity({ ...reply, actions: [{ proposal, result: { status: "completed" } }] }), {
    state: "complete", label: "Work complete",
  });
});

test("real lookup steps win over background planning, and completed steps do not keep the character searching", () => {
  const plan: AssistantActivity = { id: "plan", label: "Preparing the action plan", status: "active" };
  const lookup: AssistantActivity = { id: "lookup", label: "Looking up saved records", status: "active", detail: "private customer detail" };
  assert.deepEqual(aiPartnerActivity({ ...agent, pending: true, steps: [plan, lookup] }), {
    state: "searching", label: "Looking up saved records",
  });
  assert.deepEqual(aiPartnerActivity({ ...agent, pending: true, steps: [plan, { ...lookup, status: "complete" }] }), {
    state: "planning", label: "Preparing the action plan",
  });
  assert.equal(aiPartnerActivity({ ...chat, pending: true, steps: [{ ...lookup, status: "complete" }] }).state, "thinking");
  assert.equal(aiPartnerActivity({ ...chat, pending: true, steps: [{ ...lookup, label: "Preparing your answer" }] }).state, "responding");
});

test("the agent waits for valid manual approval and uses the actual work label during execution", () => {
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal }] }).state, "reviewing");
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal, result: { status: "pending" } }] }).state, "reviewing");
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal: { ...proposal, approvalMode: "auto" } }] }).state, "ready");
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal }], now: Date.parse(proposal.expiresAt) }).state, "ready");
  assert.deepEqual(aiPartnerActivity({ ...agent, pending: true, workLabel: "Sending email…", actions: [{ proposal }] }), {
    state: "working", label: "Sending email…",
  });
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal, result: { status: "running" } }] }).state, "working");
});

test("a paused workflow represents its current reviewable step", () => {
  const awaitingAction = { ...proposal, id: "child-proposal" };
  const result = { status: "pending", awaitingAction, workflow: { completed: 1, total: 2, steps: [] } };
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal, result }] }).state, "reviewing");
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal, result: { ...result, awaitingResult: { status: "completed" } } }] }).state, "ready");
  assert.equal(aiPartnerActivity({ ...agent, actions: [{ proposal, result: { ...result, awaitingResult: { status: "failed" } } }] }).state, "error");
});

test("the agent completes only after each action is confirmed and handles uncertain and declined results", () => {
  const completed = { proposal, result: { status: "completed" } };
  assert.equal(aiPartnerActivity({ ...agent, actions: [completed, { proposal }] }).state, "reviewing");
  assert.equal(aiPartnerActivity({ ...agent, actions: [completed, { proposal, result: { success: "Progress saved." } }] }).state, "reviewing");
  assert.equal(aiPartnerActivity({ ...agent, actions: [completed, { proposal, result: { status: "declined" } }] }).state, "ready");
  assert.equal(aiPartnerActivity({ ...agent, actions: [completed, { proposal, result: { status: "expired" } }] }).state, "error");
  assert.deepEqual(aiPartnerActivity({ ...agent, actions: [{ proposal, result: { status: "unknown" } }] }), {
    state: "ready", label: "Checking needed",
  });
  assert.equal(aiPartnerActivity({ ...agent, actions: [completed] }).state, "complete");
  assert.equal(aiPartnerActivity({ ...agent, hasDraft: true, actions: [completed] }).state, "listening");
});
