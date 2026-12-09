import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { homePrompts } from "../lib/home-prompts.ts";
import * as history from "../lib/ai/chat-history.ts";
import * as intent from "../lib/ai/assistant-intent.ts";
import * as researchRequest from "../lib/ai/research-request.ts";
import * as researchProgress from "../lib/ai/research-progress.ts";
import * as partnerNames from "../lib/ai/partner-names.ts";
import { aiPartnerActivity } from "../lib/ai/partner-state.ts";
import * as sessionRecovery from "../lib/ai/session-recovery-fetch.ts";
import * as sessionResponse from "../lib/workspace-session-response.ts";
import { notificationToastModule } from "./helpers/notification-toast.ts";

const require = createRequire(import.meta.url);
const sharedAiDependencies = {
  "@/lib/ai/session-recovery-fetch": sessionRecovery,
  "@/lib/workspace-session-response": sessionResponse,
  "@/lib/ai/partner-names": partnerNames,
  "@/lib/ai/partner-state": { aiPartnerActivity },
};
const fileComponents = {} as typeof import("../components/ai-conversation-files");
const fileComponentSource = readFileSync(new URL("../components/ai-conversation-files.tsx", import.meta.url), "utf8");
vm.runInNewContext(ts.transpileModule(fileComponentSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, { exports: fileComponents, require });

test("sidebar history stays enabled across close and reopen while drafts remain editable and survive automatic restore", () => {
  const slots: unknown[] = [];
  let cursor = 0;
  const react = {
    useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useState(initial: unknown) {
      const index = cursor++;
      slots[index] ??= initial && typeof initial === "object" && "pathname" in initial ? { pathname: "/email", context: {} } : initial;
      return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useMemo: (read: () => unknown) => read(), useEffect: () => {}, useLayoutEffect: (callback: () => unknown) => callback(), useEffectEvent: (callback: unknown) => callback, useId: () => "composer",
  };
  function Composer() {}
  const ui = new Proxy({}, { get: () => () => null });
  const enabledValues: boolean[] = [];
  const preparedModes: string[] = [];
  let restore: (detail: unknown, prepend?: boolean, preserveDraft?: boolean) => void = () => {};
  let clears = 0;
  const controller = {
    scope: history.conversationScope({ mode: "chat", pathname: "/email" }),
    conversation: { mode: "agent", pathname: "/email" }, loading: true,
    ensure: () => { throw new Error("Do not send before the saved conversation is ready"); },
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/home-prompts": { homePrompts },
    ...sharedAiDependencies,
    react, "next/navigation": { usePathname: () => "/email", useRouter: () => ({}) }, "motion/react": { motion: ui },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (value: string) => value }) },
    "@/components/use-ai-conversation": { useAiConversation: (input: { mode: string }, callback: typeof restore, enabled: boolean, _browseAll: boolean, autoResume: boolean) => { assert.equal(autoResume, false, "messages must not load until a history title is selected"); if (input.mode === "chat") restore = callback; preparedModes.push(input.mode); enabledValues.push(enabled); return controller; } },
    "@/components/ui/ai-mascot-input": { AiMascotInput: Composer },
    "@/components/ui/ai-image-attachments": { useAiImageAttachments: () => ({ images: [], files: [], setFiles() {}, processing: false, clear: () => { clears++; } }) },
    "@/components/ui/ai-image-generation": { useAiImageGeneration: () => ({ busy: false }) },
    "@/lib/ai/chat-history": history, "@/lib/ai/assistant-intent": intent, "@/lib/ai/research-request": researchRequest,
    "@/lib/ai/agent-progress": { pageWorkArea: () => "email" },
  };
  const code = ts.transpileModule(readFileSync(new URL("../components/workspace-ai-assistant.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: Record<string, (props: unknown) => unknown> = {};
  vm.runInNewContext(code, { exports, require: (name: string) => name === "@/components/ui/notification-toast" ? notificationToastModule : ((name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui)(name) });
  type Element = { type?: unknown; props?: { children?: unknown; busy?: boolean; canSend?: boolean; value?: string; onChange?: (value: string) => void; onSend?: () => void } };
  function findComposer(value: unknown): Element | undefined {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.map(findComposer).find(Boolean);
    const element = value as Element;
    return element.type === Composer ? element : findComposer(element.props?.children);
  }
  function render(open = true) { cursor = 0; return exports.WorkspaceAiAssistant({ open, onOpenChange: () => {} }); }
  const closed = (render(false) as Element).props?.children as [Element | null, Element];
  assert.equal(closed[0], null, "the sidebar does not render the Home composer");
  assert.equal(closed[1].props?.children, null, "background preparation must not mount hidden animations");
  assert.deepEqual(preparedModes, ["chat", "agent"], "both modes prepare before the sidebar is opened");
  const composer = findComposer(render())!;
  assert.equal(composer.props!.busy, false, "history loading must not simulate a working agent or disable typing");
  assert.equal(composer.props!.canSend, false, "sending still waits for saved history");
  composer.props!.onChange!("My draft while history loads");
  findComposer(render())!.props!.onSend!();
  render(false);
  assert.equal(findComposer(render())!.props!.value, "My draft while history loads");
  assert.ok(enabledValues.every(Boolean), "closing the sidebar must not disable and restart history");
  const detail = { conversation: { id: "saved-thread" }, messages: [], actionResults: {} };
  restore(detail, false, true);
  assert.equal(findComposer(render())!.props!.value, "My draft while history loads");
  assert.equal(clears, 0, "automatic history restore must preserve attachments too");
  restore(detail);
  assert.equal(findComposer(render())!.props!.value, "", "explicitly opening another conversation clears the prior draft");
  assert.equal(clears, 1);
});

for (const savedMode of ["agent", "customer"] as const) test(`Home continues saved ${savedMode} history with its original page, record and version`, async () => {
  const companyId = "15693adc-0bdf-4617-b214-71b1861764a9";
  const conversationId = "a37acc59-4a11-47db-ad1e-aa9fe5d72e74";
  const saved: history.HistoryDetail = {
    conversation: { id: conversationId, mode: savedMode, pathname: savedMode === "customer" ? `/companies/${companyId}` : "/companies", pageContext: { companyId }, version: 3, title: "Saved analysis", archived: false, pinned: false, updated_at: "2026-11-30T00:00:00Z", summary: "" },
    messages: [{ id: "recent-message", role: "user", content: "Review pricing", attachmentNames: ["pricing.csv"] }],
    attachments: [{ messageId: "older-message", names: ["quote.pdf"] }, { messageId: "recent-message", names: ["pricing.csv"] }],
    actionResults: {},
    hasMore: true,
  };
  const slots: unknown[] = [];
  let cursor = 0;
  const react = {
    useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useState(initial: unknown) {
      const index = cursor++;
      // The page observer has already read Home in this fixture.
      slots[index] ??= initial && typeof initial === "object" && "pathname" in initial ? { pathname: "/", context: {} } : initial;
      return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useMemo: (read: () => unknown) => read(), useEffect: () => {}, useLayoutEffect: (callback: () => unknown) => callback(), useEffectEvent: (callback: unknown) => callback, useId: () => "composer",
  };
  function Composer() {}
  function HistoryMenu() {}
  const placeholder = () => null;
  const ui = new Proxy({}, { get: () => placeholder });
  let sent: Record<string, unknown> = {};
  let restore: (detail: history.HistoryDetail, prepend?: boolean) => void = () => {};
  let selected = false;
  let openingId: string | undefined;
  let finish: () => void = () => {};
  const completed = new Promise<void>((resolve) => { finish = resolve; });
  const controller = {
    scope: history.conversationScope({ mode: "chat", pathname: "/", pageContext: {} }),
    get conversation() { return selected ? saved.conversation : null; },
    get attachments() { return selected ? saved.attachments : undefined; },
    get loading() { return Boolean(openingId); },
    get openingId() { return openingId; },
    browseAll: true,
    open(id: string) {
      assert.equal(id, conversationId);
      selected = true;
      restore(saved);
    },
    loadOlder: async (messageId: string) => {
      assert.equal(messageId, "older-message");
      restore({ ...saved, messages: [{ id: messageId, role: "user", content: "Review the quote", attachmentNames: ["quote.pdf"] }] }, true);
      return true;
    },
    ensure: async () => ({ conversationId, requestId: "e5555555-5555-4555-8555-555555555555", version: 3 }),
    accept: () => finish(), finish() {},
  };
  const dependencies: Record<string, unknown> = {
    ...sharedAiDependencies,
    react,
    "@/lib/home-prompts": { homePrompts },
    "next/navigation": { usePathname: () => "/", useRouter: () => ({}) },
    "motion/react": { motion: ui },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (text: string) => text }) },
    "@/components/use-ai-conversation": { useAiConversation: ({ mode }: { mode: string }, onRestore: typeof restore) => { if (mode === "chat") restore = onRestore; return controller; } },
    "@/components/ai-history-menu": { AiHistoryMenu: HistoryMenu },
    "@/components/ai-conversation-files": fileComponents,
    "@/components/ui/ai-mascot-input": { AiMascotInput: Composer },
    "@/components/home-ai-composer": { HomeAiInput: Composer },
    "@/components/ui/ai-image-attachments": { useAiImageAttachments: () => ({ images: [], files: [], setFiles() {}, processing: false, clear: () => {} }) },
    "@/components/ui/ai-image-generation": { useAiImageGeneration: () => ({ busy: false }) },
    "@/lib/ai/chat-history": history, "@/lib/ai/research-request": researchRequest, "@/lib/ai/research-progress": researchProgress,
    "@/lib/ai/image-input": { chatImageLimitError: () => null },
    "@/lib/ai/agent-progress": { requestedWorkProgress: () => undefined, pageWorkArea: () => "email" },
    "@/lib/ai/page-context": { readAssistantPageContext: () => { throw new Error("Visible inbox must not replace saved context"); } },
  };
  const source = readFileSync(new URL("../components/workspace-ai-assistant.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: Record<string, (props: unknown) => unknown> = {};
  vm.runInNewContext(code, {
    exports, require: (name: string) => name === "@/components/ui/notification-toast" ? notificationToastModule : ((name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui)(name),
    AbortController, performance, crypto,
    fetch: async (url: string, init: RequestInit) => {
      assert.equal(url, savedMode === "customer" ? `/api/companies/${companyId}/chat` : "/api/ai/assistant");
      sent = JSON.parse(init.body as string);
      return Response.json({ output: "New saved reply", history: { conversationId, version: 4 } });
    },
  });
  type Element = { type?: unknown; props?: Record<string, unknown> & { children?: unknown; onChange?: (value: string) => void; onClick?: () => void; onSend?: () => void } };
  function find(value: unknown, match: (element: Element) => boolean): Element | undefined {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.map(child => find(child, match)).find(Boolean);
    const element = value as Element;
    return match(element) ? element : find(element.props?.children, match);
  }
  function render() { cursor = 0; return exports.WorkspaceAiAssistant({ open: true, onOpenChange: () => {}, presentation: "page" }); }
  const findComposer = (value: unknown) => find(value, element => element.type === Composer);
  const findFileList = (value: unknown) => find(value, element => element.type === fileComponents.AiConversationFiles);
  const findToggle = (value: unknown, label: string) => find(value, element => element.props?.["aria-label"] === label && typeof element.props.onClick === "function");

  const initial = render();
  assert.equal(findFileList(initial), undefined, "new conversations do not display a files panel");
  findToggle(initial, "Conversation history")!.props!.onClick!();
  const historyOpen = render();
  assert.equal(findToggle(historyOpen, "Conversation history")?.props?.["aria-expanded"], true);
  const rail = find(historyOpen, element => element.type === HistoryMenu);
  (rail?.props?.onSelect as () => void)();
  controller.open(conversationId);

  const restored = render();
  assert.equal(findToggle(restored, "Conversation history")?.props?.["aria-expanded"], false);
  if (savedMode === "agent") {
    const filesProps = findFileList(restored)?.props as Parameters<typeof fileComponents.AiConversationFiles>[0];
    assert.deepEqual(Array.from(filesProps.files, file => file.name), ["quote.pdf", "pricing.csv"], "restored Agent files include earlier pages without duplicates");
    findToggle(restored, "Conversation files")!.props!.onClick!();
    assert.equal(findToggle(render(), "Conversation files")?.props?.["aria-expanded"], true);
    const quoteButton = find(fileComponents.AiConversationFiles(filesProps), element => element.type === "button" && Boolean(find(element.props?.children, child => child.props?.title === "quote.pdf")));
    assert.ok(quoteButton);
    quoteButton.props!.onClick!();
    await new Promise(resolve => setImmediate(resolve));
    const jumped = render();
    assert.equal(findToggle(jumped, "Conversation files")?.props?.["aria-expanded"], false);
    assert.ok(find(jumped, element => element.props?.["data-ai-file-message"] === "older-message"), "file selection loads the message that attached it");
  } else {
    assert.equal(findFileList(restored), undefined, "Chat keeps attachments out of the side panel");
    assert.equal(findToggle(restored, "Conversation files"), undefined);
    assert.match(JSON.stringify(restored), /Attached:.*pricing\.csv/, "Chat still shows the saved attachment beside its message");
  }
  openingId = "another-conversation";
  assert.equal(findFileList(render()), undefined, "files from the old conversation are hidden while another loads");
  openingId = undefined;

  const composer = findComposer(render());
  assert.equal(composer?.props?.mode, savedMode === "agent" ? "agent" : "chat");
  composer.props!.onChange!("Continue the saved analysis");
  findComposer(render())!.props!.onSend!();
  await completed;
  if (savedMode === "agent") {
    assert.equal(sent.mode, "work");
    assert.equal(sent.pathname, "/companies");
    assert.equal(sent.pageLabel, "Companies");
    assert.equal(sent.pageText, "");
    assert.deepEqual(sent.pageContext, { companyId });
  } else assert.deepEqual(Object.keys(sent).sort(), ["history", "language", "messages", "webSearch"]);
  assert.deepEqual(sent.history, { conversationId, requestId: "e5555555-5555-4555-8555-555555555555", version: 3 });
  assert.match(JSON.stringify(render()), /New saved reply/);
});

for (const kind of ["invoice", "customer", "blocked customer"] as const) test(`Chat handoff for ${kind} respects the requested action and approval`, async () => {
  const customer = kind !== "invoice";
  const blocked = kind === "blocked customer";
  const pathname = customer ? "/" : "/email";
  const text = customer ? "can you add cusotmer name alex from microsoft company email alex@microsoft.com" : "can create a invoice for abe m for pla basic 500 qty";
  const images = [{ id: "reference", dataUrl: "data:image/png;base64,synthetic", name: "reference.png" }];
  const slots: unknown[] = [];
  const requests: Record<string, unknown>[] = [];
  let effects: (() => unknown)[] = [];
  let cursor = 0, initializedChat = false;
  let freshScope: unknown;
  let attached: unknown = [];
  const react = {
    useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) {
        if (initial && typeof initial === "object" && "pathname" in initial) slots[index] = { pathname, context: {} };
        else if (initial && typeof initial === "object" && Object.keys(initial).length === 0 && !initializedChat) {
          initializedChat = true;
          slots[index] = { [`draft:${pathname}::chat:0`]: [{ id: "user", role: "user", content: text, images }, { id: "reply", role: "assistant", content: "Switch to Agent to continue this request.", agentHandoffBlocked: blocked }] };
        } else if (initial === "ask" && customer) {
          slots[index] = "auto";
        } else slots[index] = initial;
      }
      return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useMemo: (read: () => unknown) => read(), useEffect: (callback: () => unknown) => { effects.push(callback); }, useLayoutEffect: (callback: () => unknown) => { effects.unshift(callback); }, useEffectEvent: (callback: unknown) => callback, useId: () => "composer",
  };
  function Composer() {}
  const ui = new Proxy({}, { get: () => () => null });
  const reference = { conversationId: "fresh-agent-thread", requestId: "new-request", version: 0 };
  const controller = { scope: history.conversationScope({ mode: "agent", pathname, pageContext: {} }), conversation: null, loading: false, newConversation: (target: unknown) => { freshScope = target; }, ensure: async () => reference, accept() {}, finish() {} };
  const chatController = { ...controller, scope: history.conversationScope({ mode: "chat", pathname, pageContext: {} }), newConversation: () => { throw new Error("The handoff must reset the Agent controller, not the Chat controller"); } };
  const dependencies: Record<string, unknown> = {
    "@/lib/home-prompts": { homePrompts },
    ...sharedAiDependencies,
    react, "next/navigation": { usePathname: () => pathname, useRouter: () => ({}) }, "motion/react": { motion: ui },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (value: string) => value }) },
    "@/components/use-ai-conversation": { useAiConversation: (input: { mode: string }) => input.mode === "agent" ? controller : chatController },
    "@/components/home-ai-composer": { HomeAiInput: Composer },
    "@/components/ui/ai-mascot-input": { AiMascotInput: Composer },
    "@/components/ai-conversation-files": fileComponents,
    "@/components/ui/ai-image-attachments": { useAiImageAttachments: () => ({ images: attached, files: [], setFiles() {}, processing: false, setImages: (value: unknown) => { attached = value; }, clear() { attached = []; } }) },
    "@/components/ui/ai-image-generation": { useAiImageGeneration: () => ({ busy: false }) },
    "@/lib/ai/chat-history": history, "@/lib/ai/assistant-intent": intent, "@/lib/ai/research-request": researchRequest,
    "@/lib/ai/research-progress": researchProgress,
    "@/lib/ai/agent-progress": { pageWorkArea: () => "email", requestedWorkProgress: () => undefined },
  };
  const code = ts.transpileModule(readFileSync(new URL("../components/workspace-ai-assistant.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: Record<string, (props: unknown) => unknown> = {};
  vm.runInNewContext(code, {
    exports, require: (name: string) => name === "@/components/ui/notification-toast" ? notificationToastModule : ((name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui)(name),
    AbortController, performance, crypto, document: { querySelector: () => null },
    fetch: async (url: string, init: RequestInit) => {
      assert.equal(url, "/api/ai/assistant", "the handoff can prepare a proposal, never execute an action");
      requests.push(JSON.parse(String(init.body)));
      return Response.json({ output: "Ready for review." });
    },
  });
  type Element = { type?: unknown; props?: { children?: unknown; onClick?: () => void; value?: string } };
  function find(value: unknown, match: (element: Element) => boolean): Element | undefined {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.map((child) => find(child, match)).find(Boolean);
    const element = value as Element;
    return match(element) ? element : find(element.props?.children, match);
  }
  function render() {
    cursor = 0;
    effects = [];
    const tree = exports.WorkspaceAiAssistant({ open: true, onOpenChange: () => {}, presentation: customer ? "page" : "sidebar" });
    for (const effect of effects) effect();
    return tree;
  }
  const label = customer ? "Prepare in Agent" : "Open in Agent";
  const handoff = find(render(), (element) => Boolean(element.props?.onClick) && JSON.stringify(element.props?.children).includes(label));
  if (blocked) {
    assert.equal(handoff, undefined);
    assert.equal(requests.length, 0);
    return;
  }
  assert.ok(handoff);
  handoff.props!.onClick!();
  assert.deepEqual(JSON.parse(JSON.stringify(freshScope)), { mode: "agent", pathname, pageContext: {} });
  assert.deepEqual(attached, images);
  const composer = find(render(), (element) => element.type === Composer);
  assert.equal(composer?.props?.value, text);
  for (let attempt = 0; attempt < 4; attempt++) {
    await new Promise(resolve => setImmediate(resolve));
    render();
  }
  if (customer) {
    assert.equal(requests.length, 1);
    assert.equal(requests[0].mode, "work");
    assert.equal(requests[0].approvalMode, "ask");
    assert.deepEqual(requests[0].history, reference);
    assert.deepEqual(requests[0].messages, [{ role: "user", content: text, images, files: [] }]);
  } else assert.equal(requests.length, 0, "the invoice handoff leaves the original request editable");
});
