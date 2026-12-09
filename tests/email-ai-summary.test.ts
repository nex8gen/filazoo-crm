import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import type { EmailSummary } from "../lib/ai/email-summary.ts";
import type { EmailSummaryProgress } from "../lib/ai/email-summary-progress.ts";
import { notificationToastModule } from "./helpers/notification-toast.ts";
import * as failures from "../lib/ai/failure.ts";
import { ResearchResponseError } from "../lib/ai/research-progress.ts";
import * as sourceCitations from "../lib/ai/source-citations.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test" });
for (const key of ["window", "document", "navigator", "HTMLElement", "Event", "MouseEvent"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
Object.defineProperty(globalThis, "self", { configurable: true, value: dom.window });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const output: EmailSummary = { title: "Conversation analysis", summary: "The sender asks about PLA.", nextStep: "Confirm the requested quantity.", followUpAt: null, followUpReason: "No follow-up required." };
function compileComponent(file: string) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
const code = compileComponent("../components/email-ai-summary.tsx");
const researchCode = compileComponent("../components/ui/customer-research.tsx");

async function mount(autoAnalyze: boolean, ready = true, failFirst = false, stream?: (progress: (event: EmailSummaryProgress) => void) => Promise<EmailSummary>) {
  const requests: string[] = [];
  const exports = {} as typeof import("../components/email-ai-summary.tsx");
  const researchUi = {};
  const load = (name: string) => {
    if (name === "@/components/language-provider") return { useLanguage: () => ({ language: "en", t: (value: string) => value }) };
    if (name === "@/components/ai-icon") return { AiIcon: () => null };
    if (name === "@/components/ui/notification-toast") return notificationToastModule;
    if (name === "@/components/ui/ai-failure") return { AiFailure: () => null };
    if (name === "@/components/ui/customer-research") return researchUi;
    if (name === "@/lib/ai/failure") return failures;
    if (name === "@/lib/ai/research-progress") return { ResearchResponseError };
    if (name === "@/lib/ai/source-citations") return sourceCitations;
    if (name === "@/lib/email-summary-client") return { requestEmailSummary: async (body: string, _refresh: boolean, _fetcher: typeof fetch, onProgress: (event: EmailSummaryProgress) => void) => {
      requests.push(body);
      if (failFirst && requests.length === 1) throw new Error("Temporary failure");
      return { summary: stream ? await stream(onProgress) : output, cached: false };
    } };
    return require(name);
  };
  vm.runInNewContext(researchCode, { exports: researchUi, require: load });
  vm.runInNewContext(code, { exports, Error, require: load });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  async function render(nextAuto = autoAnalyze, nextReady = ready, key = "first") {
    await React.act(async () => root.render(React.createElement(exports.EmailAiSummary, {
      key, context: JSON.stringify({ messageId: key }), autoAnalyze: nextAuto, ready: nextReady,
      configured: true, currentFollowUpAt: null, scheduleFollowUp: false,
      onAnalyzed: async () => assert.fail("Reading a summary must not schedule a follow-up"),
    })));
  }
  async function click(label: string) {
    const button = [...host.querySelectorAll("button")].find(item => item.textContent === label);
    assert.ok(button, `Missing ${label} button`);
    await React.act(async () => button.click());
  }
  await render();
  return { host, requests, render, click, close: async () => { await React.act(async () => root.unmount()); host.remove(); } };
}

test("unlinked emails wait for a click and do not carry approval to another conversation", async () => {
  const ui = await mount(false);
  try {
    assert.equal(ui.requests.length, 0);
    assert.match(ui.host.textContent!, /Analyze with AI/);
    await ui.render(false, true);
    assert.equal(ui.requests.length, 0);
    await ui.click("Analyze with AI");
    assert.equal(ui.requests.length, 1);
    assert.match(ui.host.textContent!, /Conversation analysis/);
    await ui.render(false, true, "second");
    assert.equal(ui.requests.length, 1);
    assert.match(ui.host.textContent!, /Analyze with AI/);
  } finally { await ui.close(); }
});

test("linked company emails analyze automatically once their message is ready", async () => {
  const ui = await mount(true, false);
  try {
    assert.equal(ui.requests.length, 0);
    await ui.render(true, true);
    assert.equal(ui.requests.length, 1);
    assert.match(ui.host.textContent!, /Conversation analysis/);
  } finally { await ui.close(); }
});

test("manual analysis waits for message loading and supports retry after failure", async () => {
  const ui = await mount(false, false, true);
  try {
    assert.equal(ui.host.querySelector("button")?.disabled, true);
    await ui.click("Analyze with AI");
    assert.equal(ui.requests.length, 0);
    await ui.render(false, true);
    assert.equal(ui.requests.length, 0);
    await ui.click("Analyze with AI");
    assert.equal(ui.requests.length, 1);
    assert.match(ui.host.textContent!, /Temporary failure/);
    await ui.click("Try again");
    assert.equal(ui.requests.length, 2);
    assert.match(ui.host.textContent!, /Conversation analysis/);
  } finally { await ui.close(); }
});

test("real progress reveals the email, Google sources and catalog matches before the final next step", async () => {
  let report!: (event: EmailSummaryProgress) => void;
  const result = Promise.withResolvers<EmailSummary>();
  const ui = await mount(true, true, false, progress => {
    report = progress;
    return result.promise;
  });
  const source = { id: "W1", label: "Filazoo", url: "https://filazoo.com/about", recordedAt: "2026-12-09T00:00:00Z" };
  const sources = [source, { ...source, id: "W2", label: "Industry directory", url: "https://example.org/business" }];
  const company = {
    research: { status: "complete" as const, sources, warning: "Some requested pages were not verified." },
    companyFindings: [{ text: "The company stocks filament.", sourceIds: ["W1", "W2"] }],
  };
  const productMatches = { products: [{ sku: "PLA WHITE", title: "White PLA", imageUrl: null }], productMatchStatus: "matched" as const };
  try {
    assert.match(ui.host.querySelector('[aria-current="step"]')?.textContent ?? "", /Preparing email analysis/);
    await React.act(async () => report({ stage: "email" }));
    assert.match(ui.host.querySelector('[aria-current="step"]')?.textContent ?? "", /Reading the email/);
    assert.doesNotMatch(ui.host.textContent!, /Confirm the requested quantity/);
    await React.act(async () => report({ stage: "company", email: output, queries: ["Filazoo filament"], sources }));
    assert.match(ui.host.textContent!, /The sender asks about PLA/);
    assert.match(ui.host.querySelector('[aria-current="step"]')?.textContent ?? "", /Searching Google/);
    const dropdown = ui.host.querySelector("details[data-research-sources]");
    const trigger = dropdown?.querySelector("summary");
    assert.ok(dropdown && trigger);
    assert.equal(dropdown.hasAttribute("open"), false);
    assert.equal(trigger.textContent, "Sources");
    assert.equal(trigger.querySelectorAll("img").length, 2);
    await React.act(async () => trigger.click());
    assert.equal(dropdown.hasAttribute("open"), true);
    assert.deepEqual([...dropdown.querySelectorAll("li a")].map(link => link.getAttribute("href")), sources.map(item => item.url));
    await React.act(async () => report({ stage: "products", email: output, company }));
    assert.match(ui.host.querySelector('[aria-current="step"]')?.textContent ?? "", /Searching the product catalog/);
    assert.match(ui.host.textContent!, /The company stocks filament/);
    const inlineCitations = [...ui.host.querySelectorAll('a[aria-label^="Source "]')];
    assert.deepEqual(inlineCitations.map(link => link.getAttribute("href")), sources.map(item => item.url));
    assert.ok(inlineCitations.every(link => link.querySelector("img") && !link.textContent?.trim()));
    assert.doesNotMatch(ui.host.textContent!, /Some requested pages|\bW[12]\b/);
    await React.act(async () => report({ stage: "next-step", email: output, company, productMatches }));
    assert.equal(ui.host.querySelector('a[aria-label="View product White PLA"]')?.getAttribute("href"), "/products/PLA%20WHITE");
    assert.doesNotMatch(ui.host.textContent!, /Confirm the requested quantity/);
    await React.act(async () => result.resolve({ ...output, ...company, ...productMatches }));
    assert.match(ui.host.textContent!, /Confirm the requested quantity/);
    assert.equal(ui.host.querySelector('[aria-current="step"]'), null);
  } finally { await ui.close(); }
});

test("a lost access response clears already displayed streaming results", async () => {
  let report!: (event: EmailSummaryProgress) => void;
  const result = Promise.withResolvers<EmailSummary>();
  const ui = await mount(true, true, false, progress => {
    report = progress;
    return result.promise;
  });
  try {
    await React.act(async () => report({ stage: "company", email: output }));
    assert.match(ui.host.textContent!, /The sender asks about PLA/);
    await React.act(async () => result.reject(new ResearchResponseError(403, { error: "Access changed." })));
    assert.doesNotMatch(ui.host.textContent!, /The sender asks about PLA/);
    assert.match(ui.host.textContent!, /Access changed/);
  } finally { await ui.close(); }
});
