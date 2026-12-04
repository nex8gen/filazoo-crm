import test from "node:test";
import assert from "node:assert/strict";
import { companyResearchForRequest, companyResearchTarget, webSearchForRequest } from "../lib/ai/research-request.ts";

const choices = [{ id: "inovecell-brazil", name: "Inovecell", city: "Cachoeirinha", country: "Brazil" }, { id: "other", name: "Example Print", city: "Boston", country: "United States" }];
const messages = (content: string) => [{ role: "user", content }];

test("the reported Chinese background-check request enables search and extracts the full business name", () => {
  const name = "深圳市基石新材料技术有限公司";
  for (const content of [`背调${name}`, `请帮我背调${name}。`, `研究 ${name}`]) {
    assert.equal(webSearchForRequest("auto", content), true);
    assert.deepEqual(companyResearchForRequest({ messages: messages(content) }), { identity: { name } });
    assert.equal(companyResearchForRequest({ messages: messages(content), choices: [{ id: "saved-cn", name }] })?.companyId, "saved-cn");
  }
  assert.equal(webSearchForRequest("off", `背调${name}`), false);
  assert.equal(webSearchForRequest("on", `不要联网，背调${name}`), false);
});

test("a product or workspace question does not require a company even after research or its clarification", () => {
  for (const previous of ["Research Inovecell", "背调深圳市基石新材料技术有限公司"]) {
    for (const content of ["give me the information of PETG-CF", "介绍PETG-CF", "Show saved products", "How many unpaid orders do we have?"]) {
      const conversation = [...messages(previous), { role: "assistant", content: "您想研究哪家公司？请输入公司名称或公开网站。" }, ...messages(content)];
      assert.equal(companyResearchForRequest({ messages: conversation, choices }), undefined);
      assert.equal(companyResearchForRequest({ messages: conversation, choices, currentCompany: { id: "other", fields: { name: "Example Print" } } }), undefined);
    }
  }
});

test("company clarification replies and research retries preserve authorized resolution", () => {
  const clarification = { role: "assistant", content: "Which company should I research? Enter its name or public website." };
  assert.equal(companyResearchForRequest({ messages: [...messages("Research this company"), clarification, ...messages("Inovecell")], choices })?.companyId, "inovecell-brazil");
  assert.equal(companyResearchForRequest({ messages: [...messages("Research Inovecell"), { role: "assistant", content: "Research could not complete." }, ...messages("Try again")], choices })?.companyId, "inovecell-brazil");
  assert.equal(companyResearchForRequest({ messages: [...messages("Research Inovecell"), { role: "assistant", content: "Company report" }, ...messages("Research more about this customer")], choices })?.companyId, "inovecell-brazil");
  assert.equal(companyResearchForRequest({ messages: [...messages("Tell me about PETG-CF"), { role: "assistant", content: "Material details" }, ...messages("Try again")], choices }), undefined);
  assert.match(companyResearchForRequest({ messages: messages("背调这家公司") })?.question ?? "", /Which company/);
});
test("the reported research request enables search before sending, while explicit Off and private-record requests stay off", () => {
  for (const text of ["Research Inovecell again.", "Please research Inovecell", "can you search online for this company", "Find public information about Inovecell", "Search Google for Vercel"]) assert.equal(webSearchForRequest("auto", text), true, text);
  for (const text of ["Summarize Analytics", "Research our invoices", "Research unpaid orders", "Analyze this CRM page", "Do not use web search. Research Inovecell", "Research Inovecell using only saved records"]) assert.equal(webSearchForRequest("auto", text), false, text);
  assert.equal(webSearchForRequest("off", "Research Inovecell again."), false);
  assert.equal(webSearchForRequest("on", "Summarize Analytics"), true);
  assert.equal(webSearchForRequest("on", "Use only CRM data. Research Inovecell"), false);
});
test("a named company resolves from authorized choices without an open company page", () => {
  assert.deepEqual(companyResearchTarget({ messages: messages("Research Inovecell again."), choices }), { companyId: "inovecell-brazil", identity: { name: "Inovecell", city: "Cachoeirinha", country: "Brazil", website: undefined } });
});
test("an explicit new name takes precedence over the open company and previous conversation", () => {
  const target = companyResearchTarget({ messages: [...messages("Research Example Print"), ...messages("Research Inovecell again.")], currentCompany: { id: "other", fields: { name: "Example Print", website: "https://example.com" } }, choices });
  assert.equal(target.companyId, "inovecell-brazil");
  assert.deepEqual(companyResearchTarget({ messages: messages('Research "Vercel" again.'), choices }), { identity: { name: "Vercel" } });
});
test("namesakes and multiple named companies require a choice, and a city disambiguates", () => {
  const duplicates = [choices[0], { ...choices[0], id: "inovecell-niteroi", city: "Niterói" }];
  assert.match(companyResearchTarget({ messages: messages("Research Inovecell"), choices: duplicates }).question!, /Which company/);
  assert.equal(companyResearchTarget({ messages: messages("Research Inovecell in Niterói"), choices: duplicates }).companyId, "inovecell-niteroi");
  const sameCity = [choices[0], { ...choices[0], id: "inovecell-portugal", country: "Portugal" }];
  const previousQuestion = { role: "assistant", content: "Which company should I research?" };
  assert.equal(companyResearchForRequest({ messages: [...messages("Research Inovecell"), previousQuestion, ...messages("Inovecell (Cachoeirinha, Portugal)")], choices: sameCity })?.companyId, "inovecell-portugal");
  assert.match(companyResearchTarget({ messages: messages("Research Inovecell and Example Print"), choices }).question!, /Which company/);
});
test("this-company and retry followups use explicit context without inventing a target from Analytics", () => {
  const currentCompany = { id: "inovecell-brazil", fields: { name: "Inovecell", city: "Cachoeirinha" } };
  assert.equal(companyResearchTarget({ messages: messages("Research this company"), currentCompany, choices }).companyId, currentCompany.id);
  assert.equal(companyResearchTarget({ messages: [...messages("Research Inovecell"), ...messages("Try again")], choices }).companyId, currentCompany.id);
  assert.match(companyResearchTarget({ messages: messages("Research this company"), choices }).question!, /Which company/);
});

test("research about this customer preserves the selected company identity and website", () => {
  const currentCompany = { id: "3d-near-you", fields: { name: "3D Near You", website: "https://3dnearyou.com/", city: "Brooklyn", country: "United States" } };
  for (const request of ["Research about this customer", "Research more about this customer.", "Research information about the selected customer", "Research about the customer", "Research about it"]) {
    assert.deepEqual(companyResearchTarget({ messages: messages(request), currentCompany, choices }), { companyId: currentCompany.id, identity: currentCompany.fields }, request);
    assert.match(companyResearchTarget({ messages: messages(request), choices }).question!, /Which company/, request);
  }
  assert.deepEqual(companyResearchTarget({ messages: messages("Research about Vercel"), currentCompany, choices }), { identity: { name: "Vercel" } });
});

test("email subjects resolve saved business identity or remain email clues for public discovery", () => {
  const company = { id: "3d-near-you", name: "3D Near You", website: "https://3dnearyou.com/", contacts: [{ email: "info@3dnearyou.com" }] };
  const target = companyResearchTarget({ messages: messages("Research info@3dnearyou.com"), choices: [company] });
  assert.equal(target.companyId, company.id);
  assert.equal(target.identity?.name, company.name);
  assert.equal(target.identity?.email, company.contacts[0].email);
  assert.equal(target.identity?.website, company.website);
  assert.deepEqual(companyResearchTarget({ messages: messages("Research info@3dnearyou.com") }), { identity: { email: "info@3dnearyou.com" } });
  assert.equal(companyResearchTarget({ messages: messages("Research info@3dnearyou.com.other"), choices: [company] }).companyId, undefined);
});
