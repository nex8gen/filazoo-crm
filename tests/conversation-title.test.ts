import assert from "node:assert/strict";
import test from "node:test";
import { conversationTitle, conversationTitleDraft, normalizeGeneratedConversationTitle } from "../lib/ai/conversation-title.ts";
import { workflowAnalyticsPrompts } from "../lib/flow-analytics-prompts.ts";
import { bdHomePrompts, homePrompts, ownerHomePrompts } from "../lib/home-prompts.ts";
import { getPageAiPrompts } from "../lib/page-ai-prompts.ts";

test("saved starter prompts get their concise labels in recent chats", () => {
  const analytics = workflowAnalyticsPrompts.find(prompt => prompt.id === "workflow-tasks")!;
  const campaign = homePrompts.find(prompt => prompt.id === "campaign")!;
  assert.equal(conversationTitle(analytics.prompt), "Create follow-up tasks");
  assert.equal(conversationTitle(campaign.prompt.slice(0, 120)), "Plan a campaign");
  assert.equal(conversationTitle(campaign.prompt, { language: "zh-CN" }), "策划营销活动");
  const email = getPageAiPrompts("/email").prompts[0];
  assert.equal(conversationTitle(email.prompt, { pathname: "/email" }), email.label);
});

test("sidebar titles describe the prompt's topic in English and Chinese", () => {
  const team = ownerHomePrompts.find(prompt => prompt.id === "teamPerformance")!;
  const quickAnalyze = "Analyze the customer shown on this page: their business, likely filament needs, and sales opportunities.";
  assert.equal(conversationTitle(team.prompt), "Sales team performance");
  assert.equal(conversationTitle(team.labelZh), "销售团队业绩");
  assert.equal(conversationTitle(quickAnalyze), "Customer analysis");
  assert.equal(conversationTitle(quickAnalyze, { language: "zh-CN" }), "客户分析");
  assert.equal(conversationTitle("create a invoice"), "Invoice creation");
  assert.equal(conversationTitle("请帮我开具一张发票"), "创建发票");
  assert.equal(conversationTitle("Could you help? Compare payment deadlines for unpaid invoices."), "Compare payment deadlines for unpaid invoices");
});

test("owner and BD reports get concise localized topics without a model request", () => {
  for (const starter of [...ownerHomePrompts, ...bdHomePrompts]) {
    const english = conversationTitleDraft(starter.prompt, { language: "en", pathname: "/" });
    const chinese = conversationTitleDraft(starter.prompt, { language: "zh-CN", pathname: "/" });
    assert.doesNotMatch(english.title, /[?]$/u);
    assert.match(chinese.title, /^[\p{Script=Han}\s]+$/u);
    assert.equal(english.title, conversationTitle(starter.label));
    assert.equal(chinese.title, conversationTitle(starter.labelZh));
    assert.equal(english.modelPrompt, undefined);
    assert.equal(chinese.modelPrompt, undefined);
  }
});

test("prompts become short readable topics in English and Chinese", () => {
  assert.equal(conversationTitle("hi 👋"), "Greeting");
  assert.equal(conversationTitle("Hello Ein!"), "Greeting");
  assert.equal(conversationTitle("Good morning, Rob!"), "Greeting");
  assert.equal(conversationTitle("Hey NewAI!"), "Greeting");
  assert.equal(conversationTitle("你好！"), "问候");
  assert.equal(conversationTitle("你好爱因👋"), "问候");
  assert.equal(conversationTitle("Good morning, 萝卜!", { language: "en" }), "Greeting");
  assert.equal(conversationTitle("Hi, could you please draft a friendly reply using my notes?"), "Draft a friendly reply");
  assert.equal(conversationTitle("Hi Rob, draft a friendly reply using my notes"), "Draft a friendly reply");
  assert.equal(conversationTitle("你好，Ein，请帮我整理本周工作重点"), "整理本周工作重点");
  assert.equal(conversationTitle("你好，萝卜，请帮我整理本周工作重点"), "整理本周工作重点");
  assert.equal(conversationTitle("你好萝卜糕的订单还剩多少"), "萝卜糕的订单还剩多少");
  assert.equal(conversationTitle("Hi Roberta"), "Roberta");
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

test("model title drafts only include bounded and redacted prompt text", () => {
  const draft = conversationTitleDraft("Plan an order review for sam@example.com. Start with https://example.com/orders/abc; call +1 (555) 123-4567. ```pasted internal notes``` Then check the expected delivery. " + "details ".repeat(200));
  assert.equal(draft.language, "en");
  assert.ok(draft.modelPrompt && draft.modelPrompt.length <= 800);
  assert.doesNotMatch(draft.modelPrompt, /sam|example\.com|123-4567|internal notes/);
  assert.match(draft.modelPrompt, /check the expected delivery/);
  for (const [prompt, options] of [
    ["hi", undefined],
    ["create a invoice", undefined],
    ["My password is private-fixture", undefined],
    ["", { hasAttachments: true }],
  ] as const) assert.equal(conversationTitleDraft(prompt, options).modelPrompt, undefined);
});

test("model titles must be short, single-line plain text without sensitive details", () => {
  assert.equal(normalizeGeneratedConversationTitle("“overdue invoice follow-up”", "en"), "Overdue invoice follow-up");
  assert.equal(normalizeGeneratedConversationTitle("客户跟进计划。", "zh-CN"), "客户跟进计划");
  for (const invalid of ["", "Heading\nExplanation", "# Markdown heading", "Title: Invoice review", "Invoice for sam@example.com", "My password is private-fixture", "Invoice 123456789", "word ".repeat(30)]) {
    assert.equal(normalizeGeneratedConversationTitle(invalid, "en"), undefined);
  }
});
