import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { homePrompts } from "../lib/home-prompts.ts";
import * as history from "../lib/ai/chat-history.ts";
import * as researchRequest from "../lib/ai/research-request.ts";
import * as researchProgress from "../lib/ai/research-progress.ts";
import * as responsePresentation from "../lib/ai/response-presentation.ts";
import * as sessionRecovery from "../lib/ai/session-recovery-fetch.ts";
import * as sessionResponse from "../lib/workspace-session-response.ts";
import { notificationToastModule } from "./helpers/notification-toast.ts";

const require = createRequire(import.meta.url);
type Element = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
function findMatching(value: unknown, match: (element: Element) => boolean): Element | undefined {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) return value.map(child => findMatching(child, match)).find(Boolean);
  const element = value as Element;
  return match(element) ? element : findMatching(element.props?.children, match);
}
const find = (value: unknown, type: unknown) => findMatching(value, element => element.type === type);

for (const surface of ["home", "analytics"] as const) for (const mode of ["chat", "agent"] as const) for (const outcome of ["success", "failure", "reconnect"] as const) {
  const fail = outcome === "failure";
  test(`${surface} ${mode} sends once after context is ready and ${fail ? "preserves a failed prompt" : outcome === "reconnect" ? "recovers a temporary session interruption" : "keeps the reply on the page"}`, async () => {
    const originalPathname = surface === "home" ? "/" : "/workflow/analytics";
    let pathname = originalPathname;
    const slots: unknown[] = [];
    let cursor = 0, ready = false;
    let effects: (() => unknown)[] = [];
    const react = {
      useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
      useState(initial: unknown) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = initial;
        return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
      },
      useMemo: (read: () => unknown) => read(), useEffect: (callback: () => unknown) => { effects.push(callback); },
      useEffectEvent: (callback: unknown) => callback, useId: () => "home-conversation",
    };
    function Composer() {}
    function MascotComposer() {}
    function ResizeHandle() {}
    function StreamingText() {}
    function ThinkingState() {}
    function HistoryMenu() {}
    const ui = new Proxy({}, { get: () => () => null });
    const requests: Record<string, unknown>[] = [];
    let creates = 0;
    let sessionInterruptions = 0;
    const controller = {
      scope: history.conversationScope({ pathname: originalPathname, mode }), conversation: null,
      get loading() { return !ready; },
      ensure: async () => { creates++; return { conversationId: "home-history", requestId: "home-request", version: 0 }; },
      accept() {},
    };
    const dependencies: Record<string, unknown> = {
      "@/lib/home-prompts": { homePrompts },
      react, "next/navigation": { usePathname: () => pathname, useRouter: () => ({}) }, "motion/react": { motion: ui },
      "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (value: string) => value }) },
      "@/components/use-ai-conversation": { useAiConversation: (_input: unknown, _restore: unknown, _enabled: boolean, all: boolean, resume: boolean, page: boolean) => {
        assert.equal(all, pathname === "/" && currentPresentation === "page", "only Home's full-page AI combines all history");
        assert.equal(page, true);
        assert.equal(resume, false);
        return controller;
      } },
      "@/components/home-ai-composer": { HomeAiInput: Composer },
      "@/components/ui/ai-mascot-input": { AiMascotInput: MascotComposer },
      "@/components/column-resize-handle": { ColumnResizeHandle: ResizeHandle },
      "@/components/ai-history-menu": { AiHistoryMenu: HistoryMenu },
      "@/components/ai-conversation-files": { conversationFiles: () => [] },
      "@/components/ui/ai-agent-response": { StreamingText, ThinkingState },
      "@/components/ui/ai-image-attachments": { useAiImageAttachments: () => ({ images: [], files: [], setFiles() {}, processing: false, clear() {}, setImages() {} }) },
      "@/lib/ai/chat-history": history, "@/lib/ai/research-request": researchRequest, "@/lib/ai/research-progress": researchProgress,
      "@/lib/ai/response-presentation": responsePresentation,
      "@/lib/ai/session-recovery-fetch": { ...sessionRecovery, fetchWithSessionRecovery: (url: string, init: RequestInit, options: Parameters<typeof sessionRecovery.fetchWithSessionRecovery>[2]) => sessionRecovery.fetchWithSessionRecovery(url, init, { ...options, wait: async () => {} }) }, "@/lib/workspace-session-response": sessionResponse,
      "@/lib/ai/page-context": { readAssistantPageContext: () => ({}), assistantRecordScope: () => "" },
      "@/lib/ai/image-input": { chatImageLimitError: () => null },
      "@/lib/ai/agent-progress": { requestedWorkProgress: () => undefined, pageWorkArea: () => "home" },
    };
    const code = ts.transpileModule(readFileSync(new URL("../components/workspace-ai-assistant.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const exports: Record<string, (props: unknown) => Element> = {};
    vm.runInNewContext(code, {
      exports, require: (name: string) => name === "@/components/ui/notification-toast" ? notificationToastModule : ((name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui)(name),
      AbortController, performance, crypto,
      document: { querySelector: () => ({ innerText: "Home sales overview" }) },
      MutationObserver: class { observe() {} disconnect() {} },
      fetch: async (url: string, init: RequestInit) => {
        assert.equal(url, "/api/ai/assistant", "opening Home must never execute an agent action");
        if (outcome === "reconnect" && sessionInterruptions === 0) { sessionInterruptions++; return sessionResponse.workspaceSessionUnavailableResponse(); }
        requests.push(JSON.parse(init.body as string));
        if (fail) return Response.json({ error: "Temporarily unavailable" }, { status: 503 });
        return researchProgress.withResearchProgress(new Request("https://crm.test", { headers: { Accept: researchProgress.researchStreamType } }), async (_report, track, activity) => {
          await track("Loading workspace context", async () => {});
          await track("Preparing your answer", async () => {});
          return Response.json({ output: "Here is your sales summary.", activity });
        });
      },
    });
    let launchRequest = { id: 1, mode, prompt: surface === "home" ? "Summarize my sales" : "Review workflow performance", submit: true, ...(surface === "analytics" ? { pathname: originalPathname } : {}) };
    let closes = 0;
    let currentPresentation: "page" | "sidebar";
    function render(open = true, presentation: "page" | "sidebar" = surface === "home" ? "page" : "sidebar") {
      currentPresentation = presentation;
      cursor = 0; effects = [];
      const tree = exports.WorkspaceAiAssistant({ open, onOpenChange: () => { closes++; }, launchRequest, presentation });
      for (const effect of effects) effect();
      return tree;
    }
    const initial = render();
    const page = surface === "home" ? find(initial, "main") : initial;
    assert.ok(page);
    if (surface === "home") {
      assert.equal(page.props?.id, "workspace-ai-content");
      assert.equal(find(page, ResizeHandle), undefined, "the full page does not use the floating sidebar resize handle");
      const rail = findMatching(page, element => element.type === "aside" && element.props?.["aria-label"] === "Conversation history");
      assert.equal(find(rail, HistoryMenu)?.props?.presentation, "rail");
      const toolbar = findMatching(page, element => element.type === "header" && element.props?.["aria-label"] === "AI conversation controls");
      const modeGroup = findMatching(toolbar, element => element.props?.["aria-label"] === "AI assistant mode");
      const activeControl = findMatching(modeGroup, element => element.type === "button" && element.props?.["aria-pressed"] === true);
      assert.equal((activeControl?.props?.children as unknown[] | undefined)?.at(-1), mode === "chat" ? "Chat" : "Agent");
      const welcome = findMatching(page, element => element.props?.["data-ai-empty"] === true);
      assert.ok(welcome, "a new conversation groups the welcome heading and composer");
      assert.ok(find(welcome, "h1"));
      assert.equal(find(welcome, Composer)?.props?.compact, true);
      assert.ok(findMatching(welcome, element => element.props?.["aria-label"] === "Suggested prompts"));
      assert.equal(findMatching(welcome, element => element.props?.role === "log"), undefined);
      assert.equal(findMatching(page, element => element.props?.["aria-label"] === "Conversation files"), undefined);
    }
    if (surface === "home") assert.equal(find(page, Composer)?.props?.busy, true, "queue waits for context and history readiness");
    assert.equal(requests.length, 0);
    ready = true;
    if (surface === "analytics") pathname = "/workflow";
    render(true, "sidebar");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 0, "a delayed launch must not send after leaving its originating page");
    pathname = originalPathname;
    for (let i = 0; i < 6; i++) { render(); await new Promise(resolve => setImmediate(resolve)); }
    assert.equal(creates, 1);
    assert.equal(sessionInterruptions, outcome === "reconnect" ? 1 : 0);
    assert.equal(requests.length, 1, "rerenders must not submit the initial prompt again");
    assert.equal(requests[0].pathname, originalPathname);
    assert.equal(requests[0].mode, mode === "agent" ? "work" : "analyze");
    assert.equal(requests[0].approvalMode, "ask");
    assert.equal((requests[0].messages as { content: string }[])[0].content, launchRequest.prompt);
    const result = render();
    if (fail) assert.equal(find(result, surface === "home" ? Composer : mode === "agent" ? MascotComposer : "textarea")?.props?.value, launchRequest.prompt, "failed sends remain editable for retry");
    else {
      assert.equal(find(result, StreamingText)?.props?.text, "Here is your sales summary.");
      const activity = find(result, ThinkingState)?.props?.steps as researchProgress.AssistantActivity[];
      assert.deepEqual(activity.map(step => step.label), ["Loading workspace context", "Preparing your answer"]);
      assert.ok(activity.every(step => step.status === "complete"));
    }
    if (surface === "home") {
      assert.ok(findMatching(result, element => element.props?.role === "log"), "the conversation takes the place of the welcome layout");
      assert.equal(findMatching(result, element => element.props?.["data-ai-empty"] === true), undefined);
      assert.equal(find(result, Composer)?.props?.compact, true);
      const backButton = findMatching(result, element => element.props?.["aria-label"] === "Back to overview");
      assert.ok(backButton);
      (backButton.props?.onClick as () => void)();
    } else (find(result, HistoryMenu)?.props?.onClose as () => void)();
    assert.equal(closes, 1, "back to overview closes the page view");
    render(false); render();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1, "back and reopen keep the conversation without resubmitting");
    if (!fail) {
      launchRequest = { ...launchRequest, id: 2, prompt: "Show the next steps" };
      render();
      assert.equal(requests.length, 1, "a new launch waits for the current reply to finish");
      (find(render(), StreamingText)?.props?.onComplete as () => void)();
      for (let i = 0; i < 6; i++) { render(); await new Promise(resolve => setImmediate(resolve)); }
      assert.equal(requests.length, 2, "a prompt submitted during an active reply must not be dropped");
      assert.equal((requests[1].messages as { content: string }[])[0].content, "Show the next steps");
    }
  });
}
