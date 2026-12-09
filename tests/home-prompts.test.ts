import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { bdHomePrompts, homePrompts, ownerHomePrompts } from "../lib/home-prompts.ts";
import { homePromptResponseInstruction } from "../lib/ai/home-prompts.ts";
import * as partnerNames from "../lib/ai/partner-names.ts";
import { buildWorkspaceAssistantPrompt, workspaceAssistantSchema } from "../lib/ai/workspace-assistant.ts";
import { translateUiText, type AppLanguage } from "../lib/i18n.ts";
import { zhCNHome } from "../lib/i18n-home.ts";
import type { HomeOwnerAnswer } from "../components/use-home-owner-answer.ts";
import type { OwnerHomeReport } from "../lib/ai/owner-home-report.ts";

const require = createRequire(import.meta.url);
type Element = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object") return [];
  const element = value as Element;
  return [element, ...elements(element.props?.children)];
}

test("every visible starter has a translated label and a bounded assistant request in both modes", () => {
  assert.equal(new Set(homePrompts.map(item => item.id)).size, 8);
  for (const starter of homePrompts) {
    assert.ok(zhCNHome[starter.label], starter.label);
    assert.ok(zhCNHome[starter.description]);
    for (const mode of ["analyze", "work"] as const) {
      const input = workspaceAssistantSchema.parse({ mode, pathname: "/", pageLabel: "Home", pageText: "", messages: [{ role: "user", content: starter.prompt }] });
      const prompt = buildWorkspaceAssistantPrompt(input);
      assert.ok(prompt.includes("HOME_PROMPT_RESPONSE_GUIDANCE"), `${mode}: ${starter.label}`);
      assert.match(prompt, /permission-scoped CRM lookups/);
      assert.match(prompt, /coverage is incomplete/);
      assert.match(prompt, /recommendations do not authorize changes or sending/);
    }
    assert.equal(homePromptResponseInstruction(`  ${starter.label.toUpperCase()}?  `), homePromptResponseInstruction(starter.prompt), "typing the label receives the same guidance");
  }
});

test("homepage text, previous requests and partial matches cannot select unrelated response guidance", () => {
  const input = workspaceAssistantSchema.parse({ mode: "analyze", pathname: "/", pageLabel: "Home", pageText: homePrompts.map(item => item.label).join("\n"), messages: [
    { role: "user", content: homePrompts[0].prompt }, { role: "assistant", content: "What is the campaign goal?" }, { role: "user", content: "Explain how quotations work." },
  ] });
  assert.ok(!buildWorkspaceAssistantPrompt(input).includes("HOME_PROMPT_RESPONSE_GUIDANCE"));
  assert.equal(homePromptResponseInstruction("Do not plan a campaign"), "");
  assert.equal(homePromptResponseInstruction(`${homePrompts[0].prompt} Send it now.`), "", "edits remain the user's own request");
});

test("BD manager shortcuts match the reference and request read-only assigned customer evidence", () => {
  assert.deepEqual(bdHomePrompts.map(prompt => zhCNHome[prompt.label]), [
    "今天先跟进谁？", "谁正在反复查看报价？", "哪些消息必须马上回复？", "哪些沉睡客户回来了？",
    "哪些交付可能延期？", "下个会议要准备什么？", "怎样提高这单的胜率？", "德国客户在关注什么？",
  ]);
  assert.equal(new Set(bdHomePrompts.map(prompt => prompt.id)).size, 8);
  for (const item of bdHomePrompts) {
    assert.equal(zhCNHome[item.description], item.descriptionZh);
    assert.match(item.prompt, /currently assigned customer/);
    assert.match(item.prompt, /read-only/);
  }
});

test("response guidance covers payment, quotation, inventory and drafting edge cases", () => {
  assert.match(homePromptResponseInstruction("Find overdue invoices"), /due today is not overdue/);
  assert.match(homePromptResponseInstruction("Find overdue invoices"), /total_minor minus paid_minor/);
  assert.match(homePromptResponseInstruction("Follow up on quotations"), /Check customer messages before claiming there has been no reply/);
  assert.match(homePromptResponseInstruction("Check product stock"), /missing snapshot as zero stock/);
  assert.match(homePromptResponseInstruction("Draft a customer reply"), /Do not choose a random recent customer/);
  assert.match(homePromptResponseInstruction("Plan a campaign"), /\/email\/campaigns/);
});

const promptClick = { currentTarget: { getBoundingClientRect: () => ({ left: 130, top: 130, width: 180, height: 48 }) } };

function composerFixture({ reducedMotion = true, context = null }: { reducedMotion?: boolean; context?: { mode: "chat" | "agent"; partnerState: string; partnerMotionEnabled: boolean; register: () => void } | null } = {}) {
  const slots: unknown[] = [];
  let cursor = 0;
  let language: AppLanguage = "en";
  const launches: unknown[] = [];
  const reports: unknown[] = [];
  const ReportText = () => null;
  const HomeOwnerReport = () => null;
  const AiPartner = () => null;
  let answer: HomeOwnerAnswer | null = null;
  const react = {
    useContext: () => context,
    useEffect() {},
    useId: () => "answer-heading",
    useRef: () => ({ current: null }),
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
  };
  const ui = new Proxy({}, { get: () => () => null });
  const dependencies: Record<string, unknown> = {
    react, "react/jsx-runtime": require("react/jsx-runtime"), "lucide-react": ui,
    "next/image": { default: "img" }, "next/link": { default: "a" }, "next/dynamic": { default: () => ReportText },
    "@/components/ai-partner": { AiPartner },
    "@/components/home-prompt-icon": ui,
    "@/components/home-ai-composer-context": { HomeAiComposerContext: {} },
    "@/components/home-owner-report": { HomeOwnerReport },
    "@/components/language-provider": { useLanguage: () => ({ language, t: (value: string) => translateUiText(value, language) }) },
    "@/components/use-home-owner-answer": { useHomeOwnerAnswer: () => ({
      answer,
      run(prompt: HomeOwnerAnswer["prompt"], mode: string, language: string) { reports.push({ prompt, mode, language }); answer = { prompt, status: "loading" }; },
      stop() { if (answer) answer = { prompt: answer.prompt, status: "stopped" }; },
      clear() { answer = null; },
    }) },
    "@/components/ui/button": ui, "@/components/ui/popover": ui,
    "@/lib/ai/launch": { launchWorkspaceAi: (detail: unknown) => launches.push(detail) },
    "@/lib/ai/partner-names": partnerNames,
    "@/lib/home-prompts": { bdHomePrompts, homePrompts, ownerHomePrompts },
    "./analytics-surface.module.css": { default: { chartSurface: "chart-surface" } },
  };
  const exports: Record<string, (props: Record<string, unknown>) => unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL("../components/home-ai-composer.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, {
    exports, Intl, Date, document: { documentElement: { dataset: {} } }, window: { matchMedia: () => ({ matches: reducedMotion }) },
    require: (name: string) => { if (!(name in dependencies)) throw new Error(name); return dependencies[name]; },
  });
  return {
    launches, reports, AiPartner, ReportText, HomeOwnerReport, exports,
    setLanguage(locale: AppLanguage) { language = locale; },
    complete(output: string, report?: OwnerHomeReport) { if (answer) answer = { prompt: answer.prompt, status: "ready", output, report }; },
    progress(label: string) { if (answer?.status === "loading") answer = { ...answer, progress: label }; },
    render(isWorkspaceOwner = false, isBdManager = false) {
      cursor = 0;
      const tree = elements(exports.HomeAiComposer({ name: "Sourav", asOf: "2026-11-13T04:00:00Z", isWorkspaceOwner, isBdManager, sales: "Sales overview" }));
      const stage = tree.find(element => element.props?.className === "home-owner-prompt-stage");
      Object.assign(stage!.props!.ref as object, { current: { getBoundingClientRect: () => ({ left: 100, top: 100, width: 600, height: 500 }) } });
      return tree;
    },
  };
}

test("Home shortcuts match the role and submit once in the selected mode", () => {
  for (const { isWorkspaceOwner, isBdManager, prompts } of [
    { isWorkspaceOwner: false, isBdManager: false, prompts: homePrompts },
    { isWorkspaceOwner: true, isBdManager: false, prompts: ownerHomePrompts },
    { isWorkspaceOwner: false, isBdManager: true, prompts: bdHomePrompts },
  ]) {
    for (const mode of ["chat", "agent"]) {
      const fixture = composerFixture();
      let tree = fixture.render(isWorkspaceOwner, isBdManager);
      const input = tree.find(element => element.type === fixture.exports.HomeAiInput)!;
      assert.equal(input.props?.quickPrompts, prompts);
      (input.props!.onModeChange as (mode: string) => void)(mode);
      tree = fixture.render(isWorkspaceOwner, isBdManager);
      assert.equal(tree.find(element => element.type === fixture.AiPartner)?.props?.role, mode);
      const grid = tree.find(element => element.props?.className === "home-ai-prompt-grid");
      assert.equal(tree.find(element => element.props?.className === "home-ai-suggestions")?.props?.["data-owner-prompts"], isWorkspaceOwner || undefined);
      assert.equal(tree.some(element => element.props?.className === "home-prompt-radar"), isWorkspaceOwner);
      const buttons = elements(grid?.props?.children).filter(element => element.type === "button" && element.props?.className === "home-ai-prompt-chip");
      assert.equal(buttons.length, prompts.length);
      for (let index = 0; index < buttons.length; index++) {
        const button = buttons[index];
        const prompt = prompts[index];
        assert.equal(button.props?.["data-home-prompt"], prompt.id);
        assert.equal(button.props?.["aria-label"], prompt.label);
        const description = elements(button.props?.children).find(element => element.props?.className === "home-ai-prompt-description");
        if ("description" in prompt) {
          assert.equal(description?.props?.children, prompt.description);
          assert.equal(button.props?.["aria-describedby"], description?.props?.id);
        } else {
          assert.equal(description, undefined);
          assert.equal(button.props?.["aria-describedby"], undefined);
        }
        (button.props!.onClick as (event: typeof promptClick) => void)(promptClick);
        if (isWorkspaceOwner || isBdManager) {
          assert.equal(fixture.launches.length, 0);
          assert.equal(fixture.reports.length, index + 1);
          assert.equal(JSON.stringify(fixture.reports.at(-1)), JSON.stringify({ prompt, mode, language: "en" }));
        } else {
          assert.equal(fixture.reports.length, 0);
          assert.equal(fixture.launches.length, index + 1);
          assert.equal(JSON.stringify(fixture.launches.at(-1)), JSON.stringify({ mode, prompt: prompt.prompt, submit: true }));
        }
      }
    }
  }
});

test("the dashboard portrait follows the registered composer's mode and state", () => {
  const fixture = composerFixture({ context: { mode: "agent", partnerState: "working", partnerMotionEnabled: true, register() {} } });
  const tree = fixture.render();
  const portrait = tree.find(element => element.type === fixture.AiPartner);
  assert.equal(portrait?.props?.role, "agent");
  assert.equal(portrait?.props?.state, "working");
  assert.equal(portrait?.props?.animate, true);
  assert.equal(tree.find(element => element.type === fixture.exports.HomeAiInput), undefined);
});

test("the owner prompt hub uses the selected mode and reflects the report state", () => {
  for (const mode of ["chat", "agent"] as const) {
    const context = { mode, partnerState: "listening", partnerMotionEnabled: true, register() {} };
    const fixture = composerFixture({ context });
    const render = () => fixture.render(true);
    const portraits = (tree: Element[]) => tree.filter(element => element.type === fixture.AiPartner);
    const tree = render();
    assert.equal(portraits(tree)[0].props?.state, "listening");
    assert.equal(portraits(tree)[0].props?.animate, true);

    const prompt = tree.find(element => element.props?.["data-home-prompt"] === ownerHomePrompts[0].id)!;
    (prompt.props!.onClick as (event: typeof promptClick) => void)(promptClick);
    fixture.progress("Looking up saved records");
    const [report, extraPortrait] = portraits(render());
    assert.equal(extraPortrait, undefined);
    assert.equal(report.props?.role, mode);
    assert.equal(report.props?.state, "searching");
    assert.equal(report.props?.animate, true);

    context.partnerMotionEnabled = false;
    assert.ok(portraits(render()).every(portrait => portrait.props?.animate === false));
  }
});

test("inline answers replace the prompt panel and can be stopped, retried, and dismissed", () => {
  const fixture = composerFixture();
  let tree = fixture.render(true);
  function click(label: string) {
    const button = tree.find(element => element.type === "button" && (element.props?.["aria-label"] === label || element.props?.children === label || (Array.isArray(element.props?.children) && element.props.children.includes(label))));
    assert.ok(button, label);
    (button.props?.onClick as (event: typeof promptClick) => void)(promptClick);
    tree = fixture.render(true);
  }

  const { label } = ownerHomePrompts[0];
  click(label);
  assert.ok(tree.some(element => element.type === "h3" && element.props?.["aria-label"] === label));
  assert.ok(tree.some(element => element.props?.role === "status" && element.props?.children === "Connecting to assistant…"));
  assert.ok(tree.some(element => element.type === fixture.AiPartner && element.props?.role === "chat" && element.props?.state === "thinking"));
  assert.equal(tree.find(element => element.props?.className === "home-owner-transition")?.props?.["data-entering"], undefined);
  assert.ok(tree.some(element => element.props?.className === "home-dashboard-sales" && element.props?.children === "Sales overview"));
  const composer = tree.find(element => element.type === fixture.exports.HomeAiInput);
  assert.ok(composer);
  assert.equal(tree.find(element => element.props?.className === "home-ai-suggestions")?.props?.inert, false);
  assert.ok(tree.filter(element => element.props?.["data-home-prompt"]).every(element => element.props?.disabled));

  click("Stop response");
  assert.ok(tree.some(element => element.props?.role === "status" && element.props?.children === "Response stopped"));
  click("Try again");
  assert.equal(fixture.reports.length, 2);
  assert.deepEqual(fixture.reports[0], fixture.reports[1]);
  const markdown = "Confirmed orders fell in the reviewed period.\n\n## Evidence\n\n- One fewer order.";
  fixture.complete(markdown);
  tree = fixture.render(true);
  assert.equal(tree.find(element => element.type === fixture.ReportText)?.props?.text, markdown);
  assert.equal(tree.find(element => String(element.props?.className).endsWith(" home-owner-answer"))?.props?.["data-phase"], "expanded");
  assert.equal(fixture.launches.length, 0);

  const report: OwnerHomeReport = { summary: "Confirmed orders fell.", sections: [{ kind: "table", title: "Order comparison", columns: ["Period", "Orders"], rows: [["Current", "2"], ["Previous", "3"]] }] };
  fixture.complete(markdown, report);
  tree = fixture.render(true);
  assert.equal(tree.find(element => element.type === fixture.HomeOwnerReport)?.props?.report, report);
  assert.ok(!tree.some(element => element.type === fixture.ReportText), "structured reports replace the Markdown fallback");
  const heading = tree.find(element => element.props?.className === "home-owner-answer-heading");
  const [back, portrait, title] = heading?.props?.children as Element[];
  assert.equal(back.type, "button");
  assert.equal(back.props?.["aria-label"], "Back to prompts");
  assert.equal((back.props?.children as Element).props?.["aria-hidden"], "true");
  assert.equal(portrait.type, fixture.AiPartner);
  assert.equal(portrait.props?.state, "complete");
  assert.equal(title.type, "h3");

  click("Back to prompts");
  assert.equal(tree.find(element => element.type === fixture.ReportText), undefined);
  assert.equal(tree.filter(element => element.props?.className === "home-ai-prompt-chip").length, ownerHomePrompts.length);
  (composer.props?.onSend as (draft: string) => void)("A separate question");
  assert.equal(JSON.stringify(fixture.launches.at(-1)), JSON.stringify({ mode: "chat", prompt: "A separate question", submit: true }));
});

test("the owner radar stays in the prompt panel while a report loads", () => {
  const fixture = composerFixture({ reducedMotion: false });
  let tree = fixture.render(true);
  const first = tree.find(element => element.props?.["data-home-prompt"] === ownerHomePrompts[0].id)!;
  (first.props!.onClick as (event: typeof promptClick) => void)(promptClick);
  tree = fixture.render(true);
  const value = (className: string) => tree.find(element => element.props?.className === className)?.props;
  const panel = () => value("chart-surface home-owner-answer");
  assert.equal(value("home-owner-prompt-stage")?.style, undefined);
  assert.equal(value("home-owner-transition")?.["data-entering"], undefined);
  assert.equal(value("home-ai-suggestions")?.["data-report-open"], true);
  assert.equal(value("home-ai-suggestions")?.["data-owner-scan"], "scanning");
  assert.equal(value("home-prompt-radar-field")?.["aria-hidden"], "true");
  assert.equal(tree.find(element => element.props?.["data-home-prompt"] === ownerHomePrompts[0].id)?.props?.["data-selected"], true);

  fixture.progress("Looking up saved records");
  tree = fixture.render(true);
  assert.equal(value("home-prompt-radar-progress")?.children, "Looking up saved records");
  assert.ok(tree.some(element => element.type === fixture.AiPartner && element.props?.state === "searching"));
  fixture.progress("Preparing your answer");
  tree = fixture.render(true);
  assert.equal(value("home-ai-suggestions")?.["data-owner-scan"], "settling");
  fixture.complete("A fast result");
  tree = fixture.render(true);
  assert.equal(panel()?.["data-phase"], "expanded");
  assert.equal(panel()?.inert, false);
  assert.equal(value("home-owner-transition"), undefined);
  assert.equal(value("home-ai-suggestions")?.["data-report-expanded"], true);
});

test("BD manager report travels, shows actual progress, and expands in the Home panel", () => {
  const fixture = composerFixture({ reducedMotion: false });
  const render = () => fixture.render(false, true);
  const prompt = bdHomePrompts[2];
  const selected = render().find(element => element.props?.["data-home-prompt"] === prompt.id)!;
  (selected.props!.onClick as (event: typeof promptClick) => void)(promptClick);

  fixture.progress("Checking recent customer conversations");
  const loading = render();
  const selectClass = (tree: Element[], className: string) => tree.find(element => element.props?.className === className)?.props;
  const style = selectClass(loading, "home-owner-prompt-stage")?.style as Record<string, string>;
  assert.equal(style["--home-prompt-start-x"], "-180px");
  assert.equal(style["--home-prompt-start-y"], "-196px");
  assert.equal(style["--home-prompt-center-y"], "250px");
  assert.equal(selectClass(loading, "home-ai-suggestions")?.["data-report-open"], true);
  assert.equal(selectClass(loading, "home-owner-transition")?.["data-entering"], true);
  assert.ok((selectClass(loading, "home-owner-transition-thinking")?.children as unknown[])?.includes("Checking recent customer conversations"));
  const target = {};
  function finishAnimation(props: Element["props"], animationName: string) {
    (props!.onAnimationEnd as (event: { target: object; currentTarget: object; animationName: string }) => void)({ target, currentTarget: target, animationName });
  }
  finishAnimation(selectClass(loading, "home-owner-transition-chip"), "home-owner-prompt-arrive");

  const report: OwnerHomeReport = { summary: "One verified customer message needs a reply today.", sections: [{ kind: "list", title: "Reply first", items: [{ title: "Delivery date request", detail: "Confirm the shipment date before replying." }] }] };
  fixture.complete(report.summary, report);
  const expanding = render();
  const panel = selectClass(expanding, "chart-surface home-owner-answer");
  assert.equal(panel?.["data-phase"], "expanding");
  assert.equal(expanding.find(element => element.type === fixture.HomeOwnerReport)?.props?.report, report);
  finishAnimation(panel, "home-owner-answer-expand");
  assert.equal(selectClass(render(), "chart-surface home-owner-answer")?.["data-phase"], "expanded");
  assert.equal(fixture.launches.length, 0);
});

test("Home uses the Chinese partner names in the mode controls, prompts, and composer labels", () => {
  const fixture = composerFixture();
  for (const [language, chat, agent, heading, placeholder, inputLabel, sendLabel] of [
    ["en", "Ein", "Rob", "Ask Ein", "Ask Ein anything…", "Message Ein", "Send to Ein"],
    ["zh-CN", "爱因", "萝卜", "咨询爱因", "向爱因提问……", "向爱因发送消息", "发送至爱因"],
    ["en", "Ein", "Rob", "Ask Ein", "Ask Ein anything…", "Message Ein", "Send to Ein"],
  ] as const) {
    fixture.setLanguage(language);
    const dashboard = fixture.render();
    assert.equal(dashboard.find(element => element.type === "h3")?.props?.children, heading);
    const composer = elements(fixture.exports.HomeAiInput(dashboard.find(element => element.type === fixture.exports.HomeAiInput)!.props!));
    const modeButtons = composer.filter(element => element.type === "button" && typeof element.props?.["aria-pressed"] === "boolean");
    assert.deepEqual(modeButtons.map(element => (element.props?.children as unknown[]).at(-1)), [chat, agent]);
    assert.equal(composer.find(element => element.type === "textarea")?.props?.placeholder, placeholder);
    assert.equal(composer.find(element => element.type === "label")?.props?.children, inputLabel);
    assert.ok(composer.some(element => element.props?.["aria-label"] === sendLabel));
  }
});

test("quick-prompt menu fills an editable draft and focuses input without submitting", () => {
  const fixture = composerFixture();
  const changes: string[] = [];
  let focuses = 0;
  for (const quickPrompts of [undefined, ownerHomePrompts, bdHomePrompts]) {
    const prompts = quickPrompts ?? homePrompts;
    const tree = elements(fixture.exports.HomeAiInput({
      id: "test", inputRef: { current: { focus: () => { focuses++; } } }, mode: "chat", onModeChange() {}, value: "", onChange: (value: string) => changes.push(value), onSend() { assert.fail("must not submit from menu"); }, canSend: false, quickPrompts,
    }));
    assert.equal(tree.find(element => element.type === "textarea")?.props?.placeholder, "Ask Ein anything…");
    const buttons = tree.filter(element => element.type === "button");
    const menuItems = buttons.filter(element => prompts.some(item => item.label === (element.props?.children as Element[] | undefined)?.[1]));
    assert.equal(menuItems.length, prompts.length);
    for (const item of menuItems) (item.props!.onClick as () => void)();
  }
  assert.deepEqual(changes, [...homePrompts, ...ownerHomePrompts, ...bdHomePrompts].map(item => item.prompt));
  assert.equal(focuses, homePrompts.length + ownerHomePrompts.length + bdHomePrompts.length);
  assert.equal(fixture.launches.length, 0);
});

test("the compact composer keeps attachment and send controls alongside the draft", () => {
  const fixture = composerFixture();
  const sent: string[] = [];
  const tree = elements(fixture.exports.HomeAiInput({
    id: "compact-draft",
    inputRef: { current: null },
    compact: true,
    mode: "agent",
    value: "Review the uploaded price sheet",
    onChange() {},
    onSend: (value: string) => sent.push(value),
    canSend: true,
    leadingTools: "attachment control",
    tools: "approval control",
  }));
  const row = tree.find(element => String(element.props?.className).includes("home-composer-compact-row"));
  assert.ok(row);
  const controls = row.props?.children as Element[];
  assert.equal(controls[0].props?.children, "attachment control");
  assert.equal(controls[1].type, "textarea");
  assert.equal(controls[2].props?.children, "approval control");
  assert.equal(controls[1].props?.placeholder, "Tell Rob what to do…");
  assert.equal(controls[3].props?.["aria-label"], "Send to Rob");
  assert.ok(!tree.some(element => ["AI assistant mode", "Quick prompts"].includes(String(element.props?.["aria-label"]))));

  let prevented = 0;
  const onKeyDown = controls[1].props?.onKeyDown as (event: { key: string; shiftKey: boolean; nativeEvent: { isComposing: boolean }; preventDefault: () => void }) => void;
  const enter = { key: "Enter", shiftKey: false, nativeEvent: { isComposing: false }, preventDefault: () => { prevented++; } };
  onKeyDown({ ...enter, shiftKey: true });
  onKeyDown({ ...enter, nativeEvent: { isComposing: true } });
  assert.deepEqual(sent, []);
  assert.equal(prevented, 0);
  onKeyDown(enter);
  assert.deepEqual(sent, ["Review the uploaded price sheet"]);
  assert.equal(prevented, 1);
});
