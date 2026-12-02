import assert from "node:assert/strict";
import test from "node:test";
import { conversationTitle } from "../lib/ai/conversation-title.ts";
import { workflowAnalyticsPrompts } from "../lib/flow-analytics-prompts.ts";
import { homePrompts, ownerHomePrompts } from "../lib/home-prompts.ts";
import { getPageAiPrompts } from "../lib/page-ai-prompts.ts";

test("saved starter prompts get their concise labels in recent chats", () => {
  const analytics = workflowAnalyticsPrompts.find(prompt => prompt.id === "workflow-tasks")!;
  const campaign = homePrompts.find(prompt => prompt.id === "campaign")!;
  assert.equal(conversationTitle(analytics.prompt), "Create follow-up tasks");
  assert.equal(conversationTitle(campaign.prompt.slice(0, 120)), "Plan a campaign");
  assert.equal(conversationTitle(campaign.prompt, { language: "zh-CN" }), "策划营销活动");
  for (const starter of ownerHomePrompts) {
    assert.equal(conversationTitle(starter.prompt), starter.label);
    assert.equal(conversationTitle(starter.prompt, { language: "zh-CN" }), starter.labelZh);
  }
  const email = getPageAiPrompts("/email").prompts[0];
  assert.equal(conversationTitle(email.prompt, { pathname: "/email" }), email.label);
});

test("prompts become short readable topics in English and Chinese", () => {
  assert.equal(conversationTitle("hi 👋"), "Greeting");
  assert.equal(conversationTitle("你好！"), "问候");
  assert.equal(conversationTitle("Hi, could you please draft a friendly reply using my notes?"), "Draft a friendly reply");
  assert.equal(conversationTitle("您好， 请帮我整理本周工作重点，并列出后续行动。"), "整理本周工作重点");
  assert.equal(conversationTitle("", { hasAttachments: true }), "Attachment review");
});

test("automatically generated titles omit contact details, links and secrets", () => {
  assert.equal(conversationTitle("Please review the order INV-2026-0095 for sam@example.com"), "Review the order");
  assert.equal(conversationTitle("See customer ID abcd at https://example.com/customer/private"), "See customer");
  assert.equal(conversationTitle("See customer at example.com/customer/private"), "See customer");
  assert.equal(conversationTitle("Review 45e5b9d2-4133-4688-a153-fdec3a36c157"), "Review");
  assert.equal(conversationTitle("My password is 51secret"), "Account security");
  assert.equal(conversationTitle("DB_PASSWORD=51secret"), "Account security");
  assert.equal(conversationTitle("sk-proj-fakefixturevaluex"), "Conversation");
});

test("titles stay within the display length and retain complete words", () => {
  const title = conversationTitle("Review the newest additional 🇨🇳 industrial products for this year's advertising");
  assert.equal(title, "Review the newest additional 🇨🇳 industrial");
  assert.ok(title.length <= 48);
  assert.equal(conversationTitle("界".repeat(80)), "界".repeat(48));
});
