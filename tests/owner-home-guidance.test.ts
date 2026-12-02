import assert from "node:assert/strict";
import test from "node:test";
import { homePrompts, ownerHomePrompts } from "../lib/home-prompts.ts";
import { homePromptResponseInstruction, matchOwnerHomePrompt, ownerHomePromptResponseInstruction } from "../lib/ai/home-prompts.ts";
import { conversationTitle } from "../lib/ai/conversation-title.ts";

test("owner guidance matches every submitted localized starter without hijacking other requests", () => {
  assert.equal(ownerHomePrompts.length, 8);
  for (const starter of ownerHomePrompts) {
    assert.equal(matchOwnerHomePrompt(starter.prompt)?.id, starter.id);
    assert.equal(matchOwnerHomePrompt(starter.label)?.id, starter.id);
    assert.equal(matchOwnerHomePrompt(starter.labelZh)?.id, starter.id);
    assert.equal(matchOwnerHomePrompt(`${starter.label} Then send a team email.`), undefined);
    assert.equal(homePromptResponseInstruction(starter.prompt), "");
  }
  for (const starter of homePrompts) assert.equal(matchOwnerHomePrompt(starter.prompt), undefined);
  assert.equal(matchOwnerHomePrompt("Can we still hit this month's target?")?.id, "salesForecast");
});

test("owner prompts require distinct evidence and structured read-only answers", () => {
  for (const { id } of ownerHomePrompts) {
    const guidance = ownerHomePromptResponseInstruction(id);
    assert.match(guidance, /verified workspace evidence/);
    assert.match(guidance, /Markdown headings/);
    assert.match(guidance, /brief coverage note/);
    assert.match(guidance, /Do not send, save, update records/);
  }
  assert.match(ownerHomePromptResponseInstruction("teamPerformance"), /preceding 30 days/);
  assert.match(ownerHomePromptResponseInstruction("keyAccounts"), /commercial stake and a specific blocker/);
  assert.match(ownerHomePromptResponseInstruction("salesForecast"), /If the target is unavailable/);
  assert.match(ownerHomePromptResponseInstruction("winningPlaybook"), /does not establish a causal tactic/);
  assert.match(ownerHomePromptResponseInstruction("orderLoss"), /Separate confirmed losses from risks/);
  assert.match(ownerHomePromptResponseInstruction("weeklyPriorities"), /equivalent portion of the prior week/);
  assert.match(ownerHomePromptResponseInstruction("productBudget"), /Missing cost or campaign spend/);
  assert.match(ownerHomePromptResponseInstruction("europeGrowth"), /recorded customer country/);
});

test("saved owner briefs use the localized reference questions as conversation titles", () => {
  for (const { label, labelZh, prompt } of ownerHomePrompts) {
    assert.equal(conversationTitle(prompt, { language: "en", pathname: "/" }), label);
    assert.equal(conversationTitle(prompt, { language: "zh-CN", pathname: "/" }), labelZh);
  }
});
