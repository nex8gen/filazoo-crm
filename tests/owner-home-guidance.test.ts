import assert from "node:assert/strict";
import test from "node:test";
import { homePrompts, ownerHomePrompts } from "../lib/home-prompts.ts";
import { homePromptResponseInstruction, matchOwnerHomePrompt } from "../lib/ai/home-prompts.ts";

test("the ten owner shortcuts match both languages without hijacking other requests", () => {
  assert.deepEqual(ownerHomePrompts.map(({ id }) => id), [
    "teamPerformance", "repConversion", "salesForecast", "stuckDeals", "overduePayments",
    "decliningAccounts", "reorderTiming", "marketGrowth", "marketConversion", "productMarketFit",
  ]);
  for (const starter of ownerHomePrompts) {
    assert.equal(matchOwnerHomePrompt(starter.prompt)?.id, starter.id);
    assert.equal(matchOwnerHomePrompt(starter.label)?.id, starter.id);
    assert.equal(matchOwnerHomePrompt(starter.labelZh)?.id, starter.id);
    assert.equal(matchOwnerHomePrompt(`${starter.label} Then send a team email.`), undefined);
    assert.equal(homePromptResponseInstruction(starter.prompt), "");
  }
  for (const starter of homePrompts) assert.equal(matchOwnerHomePrompt(starter.prompt), undefined);
  assert.equal(matchOwnerHomePrompt("  Who's improving, and who's falling behind?  ")?.id, "teamPerformance");
  for (const old of ["Who is falling behind?", "Whose approach should we replicate?", "Which key accounts need my help?", "Can we still hit this month's target?", "What should we change this week?", "Where are we losing orders?", "Which products deserve more budget?", "Where is European growth coming from?"]) {
    assert.equal(matchOwnerHomePrompt(old), undefined);
  }
});
