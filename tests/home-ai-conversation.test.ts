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
import * as failures from "../lib/ai/failure.ts";
import type { AgentProposal } from "../lib/ai/agent-actions.ts";
import type { AiProject } from "../lib/ai/projects.ts";
import { aiPartnerActivity } from "../lib/ai/partner-state.ts";
import * as partnerNames from "../lib/ai/partner-names.ts";
import { MAX_CHAT_ATTACHMENTS, type ChatFile } from "../lib/ai/image-input.ts";
import { MAX_IMAGE_PROMPT_LENGTH } from "../lib/ai/image-generation.ts";
import { translateUiText, type AppLanguage } from "../lib/i18n.ts";
import { notificationToastModule } from "./helpers/notification-toast.ts";

const require = createRequire(import.meta.url);
type Element = { type?: unknown; key?: string | null; props?: Record<string, unknown> & { children?: unknown } };
function findMatching(value: unknown, match: (element: Element) => boolean): Element | undefined {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) return value.map(child => findMatching(child, match)).find(Boolean);
  const element = value as Element;
  return match(element) ? element : findMatching(element.props?.children, match);
}
const find = (value: unknown, type: unknown) => findMatching(value, element => element.type === type);
const partnerDock = (tree: Element) => findMatching(tree, element => element.props?.className === "workspace-ai-partner-dock");
const activityDock = (tree: Element) => findMatching(partnerDock(tree), element => element.props?.["data-partner-activity"] === true);
function modeButton(tree: unknown, name: string) {
  const controls = findMatching(tree, element => element.props?.["aria-label"] === "AI assistant mode" || element.props?.["aria-label"] === "AI mode");
  return findMatching(controls, element => element.type === "button" &&
    Boolean(findMatching(element, child => child.type === "span" && child.props?.children === name)));
}
function modeAction(button: Element | undefined) {
  return findMatching(button, element => element.props?.className === "workspace-ai-mode-action")?.props?.children;
}

for (const surface of ["home", "analytics"] as const) for (const mode of ["chat", "agent"] as const) for (const outcome of ["success", "failure", "reconnect", "parallel", "clarification", "agent-action", "image", "dashboard-expand", "dashboard-send", "dashboard-image"] as const) {
  const parallel = outcome === "parallel";
  const clarification = outcome === "clarification";
  const agentAction = outcome === "agent-action";
  const image = outcome === "image";
  const dashboard = outcome.startsWith("dashboard-");
  if ((parallel || image || dashboard) && (surface !== "home" || mode !== "chat")) continue;
  if (clarification && surface !== "home") continue;
  if (agentAction && (surface !== "home" || mode !== "agent")) continue;
  const fail = outcome === "failure";
  const titles = {
    parallel: "two saved chats finish independently across history switches and a closed NewAI view",
    clarification: `${mode === "chat" ? "Chat" : "Agent"} shows clarification choices above the composer and completes a new reply after a choice`,
    "agent-action": "the full-page Agent dock moves from review to execution to confirmed completion",
    image: "Home manages Projects from the rail and composer, and sends image descriptions from Chat",
    "dashboard-expand": "Home and full-page composers share Chat and Agent controls and keep the Agent draft when expanding",
    "dashboard-send": "Home sends an attachment-only draft once through the full-page Chat composer",
    "dashboard-image": "Home opens the full page and sends an image description through image generation",
  };
  const title = outcome in titles ? titles[outcome as keyof typeof titles] : `${surface} ${mode} sends once after context is ready and ${fail ? "preserves a failed prompt" : outcome === "reconnect" ? "recovers a temporary session interruption" : "keeps the reply on the page"}`;
  test(title, async () => {
    const originalPathname = surface === "home" ? "/" : "/workflow/analytics";
    let pathname = originalPathname;
    let language: AppLanguage = "en";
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
      useMemo: (read: () => unknown) => read(), useEffect: (callback: () => unknown) => { effects.push(callback); }, useLayoutEffect: (callback: () => unknown) => { effects.unshift(callback); },
      useEffectEvent: (callback: unknown) => callback, useId: () => "home-conversation",
    };
    function Composer() {}
    function MascotComposer() {}
    function ResizeHandle() {}
    function StreamingText() {}
    function ThinkingState() {}
    function HistoryMenu() {}
    function Failure() {}
    function ImagePicker() {}
    function ImageModeChip() {}
    function ImagePreviews() {}
    function AttachmentPanel() {}
    function ProjectPicker() {}
    function ProjectRail() {}
    function ProjectSettings() {}
    function ApprovalMenu() {}
    function ActionCard() {}
    function SearchOption() {}
    function Partner() {}
    const ui = new Proxy({}, { get: () => () => null });
    const requests: Record<string, unknown>[] = [];
    const actionRequests: Record<string, unknown>[] = [];
    const actionCompletion = Promise.withResolvers<Response>();
    const proposal: AgentProposal = {
      id: "company-note",
      approvalMode: "ask",
      expiresAt: "2099-01-01T00:00:00Z",
      action: { type: "add_company_note", companyId: "customer", companyName: "Customer", note: "Follow up next week." },
    };
    const nextClarification = Promise.withResolvers<void>();
    const periodQuestion = "Which sales period?";
    const periodOptions = ["Last 30 days", "This quarter"];
    const scopeQuestion = "Which sales should I include?";
    const scopeOptions = ["All accessible sales", "My sales only"];
    const imagePrompts: string[] = [];
    const running: Array<{ signal: AbortSignal; complete: (reply: string) => void }> = [];
    const homeTarget = {};
    let portalTarget: unknown;
    let attachedFiles: ChatFile[] = [];
    const sampleFile: ChatFile = { name: "sample.txt", mediaType: "text/plain", dataUrl: "data:text/plain;base64,c2FtcGxl" };
    let creates = 0;
    let sessionInterruptions = 0;
    let selected: history.Conversation | null = null;
    const saved = new Map<string, history.HistoryDetail>();
    const historyProjectIds = new Map<history.ConversationInput["mode"], string | undefined>();
    const projectList = {
      projects: [] as AiProject[],
      remember(project: AiProject) { this.projects = [...this.projects.filter(item => item.id !== project.id), project]; },
      refresh() {},
    };
    let restore: (detail: history.HistoryDetail) => void = () => {};
    const controller = {
      scope: history.conversationScope({ pathname: originalPathname, mode }),
      get conversation() { return selected; },
      get loading() { return !ready; },
      ensure: async (requestId: string, options?: { onConversation?: (conversation: history.Conversation) => void }) => {
        creates++;
        if (!parallel) return { conversationId: "home-history", requestId: "home-request", version: 0 };
        const conversation: history.Conversation = { id: `conversation-${creates}`, pathname: "/", mode: "chat", version: 0, title: "New conversation", summary: "", pinned: false, archived: false, updated_at: new Date().toISOString(), pending: true };
        options?.onConversation?.(conversation);
        selected = conversation;
        saved.set(conversation.id, { conversation, actionResults: {}, messages: [], hasMore: false });
        return { conversationId: conversation.id, requestId, version: 0 };
      },
      accept(result?: { conversationId: string }) {
        if (result && selected?.id === result.conversationId) selected = saved.get(result.conversationId)!.conversation;
      },
      finish() {},
      newConversation() { selected = null; },
      open(id: string) { const detail = saved.get(id)!; selected = detail.conversation; restore(detail); },
    };
    const dependencies: Record<string, unknown> = {
      "@/lib/home-prompts": { homePrompts },
      react, "next/navigation": { usePathname: () => pathname, useRouter: () => ({ refresh() {} }) }, "motion/react": { motion: ui },
      "react-dom": { createPortal: (children: unknown, target: unknown) => { portalTarget = target; return children; } },
      "@/components/language-provider": { useLanguage: () => ({ language, t: (value: string) => translateUiText(value, language) }) },
      "@/components/use-ai-conversation": { useAiConversation: (input: history.ConversationInput, onRestore: typeof restore, _enabled: boolean, all: boolean, resume: boolean, page: boolean) => {
        assert.equal(all, pathname === "/" && currentPresentation === "page", "only Home's full-page AI combines all history");
        assert.equal(page, true);
        assert.equal(resume, false);
        historyProjectIds.set(input.mode, input.projectId);
        if (input.mode === "chat") restore = onRestore;
        return controller;
      } },
      "@/components/home-ai-composer": { HomeAiInput: Composer },
      "@/components/ui/ai-mascot-input": { AiMascotInput: MascotComposer },
      "@/components/column-resize-handle": { ColumnResizeHandle: ResizeHandle },
      "@/components/ai-history-menu": { AiHistoryMenu: HistoryMenu },
      "@/components/ai-conversation-files": { conversationFiles: () => [] },
      "@/components/ui/ai-agent-response": { StreamingText, ThinkingState },
      "@/components/ui/ai-failure": { AiFailure: Failure },
      "@/components/ui/ai-image-generation": { useAiImageGeneration: () => ({ busy: false, generate: async (prompt: string) => { imagePrompts.push(prompt); return true; } }) },
      "@/components/ui/ai-image-attachments": {
        AiImagePicker: ImagePicker, AiImageModeChip: ImageModeChip, AiImagePreviews: ImagePreviews, AiAttachmentToolPanel: AttachmentPanel,
        useAiImageAttachments: () => ({ images: [], files: attachedFiles, setFiles(files: ChatFile[]) { attachedFiles = files; }, processing: false,
          async add(files: File[]) { assert.equal(files[0]?.name, sampleFile.name); attachedFiles = [sampleFile]; return true; },
          clear() { attachedFiles = []; }, setImages() {} }),
      },
      "@/components/ui/ai-project-picker": { AiProjectPicker: ProjectPicker },
      "@/components/ui/ai-project-rail": { AiProjectRail: ProjectRail },
      "@/components/ui/ai-project-settings": { AiProjectSettings: ProjectSettings },
      "@/components/use-ai-projects": { useAiProjects: () => projectList },
      "@/components/agent-approval-menu": { AgentApprovalMenu: ApprovalMenu },
      "@/components/agent-action-card": { AgentActionCard: ActionCard },
      "@/components/ai-partner": { AiPartner: Partner },
      "@/components/ui/customer-research": { WebSearchOption: SearchOption },
      "@/lib/ai/chat-history": history, "@/lib/ai/research-request": researchRequest, "@/lib/ai/research-progress": researchProgress,
      "@/lib/ai/response-presentation": responsePresentation,
      "@/lib/ai/failure": failures,
      "@/lib/ai/partner-state": { aiPartnerActivity },
      "@/lib/ai/partner-names": partnerNames,
      "@/lib/ai/session-recovery-fetch": { ...sessionRecovery, fetchWithSessionRecovery: (url: string, init: RequestInit, options: Parameters<typeof sessionRecovery.fetchWithSessionRecovery>[2]) => sessionRecovery.fetchWithSessionRecovery(url, init, { ...options, wait: async () => {} }) }, "@/lib/workspace-session-response": sessionResponse,
      "@/lib/ai/page-context": { readAssistantPageContext: () => ({}), assistantRecordScope: () => "" },
      "@/lib/ai/image-input": { MAX_CHAT_ATTACHMENTS, chatImageLimitError: () => null },
      "@/lib/ai/image-generation": { MAX_IMAGE_PROMPT_LENGTH },
      "@/lib/ai/agent-progress": {
        requestedWorkProgress: () => undefined, pageWorkArea: () => "home",
        actionWorkProgress: () => ({ area: "company", label: "Adding customer note…", detail: "Customer" }),
      },
    };
    const code = ts.transpileModule(readFileSync(new URL("../components/workspace-ai-assistant.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const exports: Record<string, (props: unknown) => Element> = {};
    vm.runInNewContext(code, {
      exports, require: (name: string) => name === "@/components/ui/notification-toast" ? notificationToastModule : ((name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui)(name),
      AbortController, performance, crypto, CustomEvent, setTimeout() {}, clearTimeout() {},
      requestAnimationFrame: (callback: () => void) => callback(),
      document: { querySelector: () => ({ innerText: "Home sales overview" }) },
      window: { dispatchEvent() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      fetch: async (url: string, init: RequestInit) => {
        if (agentAction && url === "/api/ai/assistant/action") {
          actionRequests.push(JSON.parse(init.body as string));
          return actionCompletion.promise;
        }
        if (agentAction && url === `/api/ai/assistant/action?id=${proposal.id}`) {
          return Response.json({ status: "running", progress: { area: "company", label: "Saving customer note…", detail: "Customer" } });
        }
        assert.equal(url, "/api/ai/assistant");
        if (outcome === "reconnect" && sessionInterruptions === 0) { sessionInterruptions++; return sessionResponse.workspaceSessionUnavailableResponse(); }
        const payload = JSON.parse(init.body as string);
        requests.push(payload);
        if (parallel) {
          const completion = Promise.withResolvers<string>();
          running.push({ signal: init.signal!, complete: completion.resolve });
          const request = new Request("https://crm.test/api/ai/assistant", { headers: init.headers });
          return researchProgress.withResearchProgress(request, async (_report, track, activity, accept) => {
            assert.ok(accept(), "saved replies request server-side continuation");
            const output = await track("Preparing your answer", () => completion.promise);
            const conversation = { ...saved.get(payload.history.conversationId)!.conversation, version: 1, title: payload.messages[0].content, pending: false };
            saved.set(conversation.id, { conversation, actionResults: {}, messages: [
              { id: payload.history.requestId, role: "user", content: payload.messages[0].content },
              { id: `${conversation.id}-answer`, role: "assistant", content: output },
            ], hasMore: false });
            return Response.json({ output, activity, history: { conversationId: conversation.id, title: conversation.title, version: 1 } });
          }, waitUntil => { void waitUntil(); });
        }
        if (fail) return Response.json({ error: "Temporarily unavailable" }, { status: 503 });
        return researchProgress.withResearchProgress(new Request("https://crm.test", { headers: { Accept: researchProgress.researchStreamType } }), async (_report, track, activity) => {
          await track("Loading workspace context", async () => {});
          if (agentAction && requests.length === 1) {
            await track("Preparing the action plan", async () => {});
            return Response.json({ output: "The note is ready for review.", activity, actions: [proposal] });
          }
          await track("Preparing your answer", async () => {});
          if (clarification && requests.length === 1) return Response.json({ output: periodQuestion, clarification: { question: periodQuestion, options: periodOptions }, activity });
          if (clarification && requests.length === 2) {
            await nextClarification.promise;
            return Response.json({ output: scopeQuestion, clarification: { question: scopeQuestion, options: scopeOptions }, activity });
          }
          return Response.json({ output: "Here is your sales summary.", activity });
        });
      },
    });
    let launchRequest = { id: 1, mode, prompt: image ? undefined : surface === "home" ? "Summarize my sales" : "Review workflow performance", submit: !image, ...(surface === "analytics" ? { pathname: originalPathname } : {}) };
    let closes = 0;
    let homeOpen = false;
    const homeModes: string[] = [];
    let currentPresentation: "page" | "sidebar";
    function render(open = !dashboard || homeOpen, presentation: "page" | "sidebar" = surface === "home" ? "page" : "sidebar") {
      currentPresentation = presentation;
      cursor = 0; effects = [];
      portalTarget = undefined;
      const tree = exports.WorkspaceAiAssistant({ open, onOpenChange: (next: boolean) => { homeOpen = next; if (!next) closes++; }, presentation,
        ...(dashboard ? { homeComposerTarget: homeTarget, onHomeModeChange: (value: string) => homeModes.push(value) } : { launchRequest }) });
      for (const effect of effects) effect();
      return tree;
    }
    const initial = render();
    if (image || dashboard) {
      const composerExports: Record<string, (props: unknown) => Element> = {};
      const source = readFileSync(new URL("../components/home-ai-composer.tsx", import.meta.url), "utf8");
      const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
      vm.runInNewContext(outputText, { exports: composerExports, require: (name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui });
      const props = () => find(render(), Composer)!.props!;
      const form = () => composerExports.HomeAiInput(props());
      const typePrompt = (value: string) => (find(form(), "textarea")!.props?.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
      ready = true;
      const switchMode = (label: "Rob" | "Ein" | "萝卜") => {
        const button = modeButton(render(), label);
        assert.ok(button);
        (button.props?.onClick as () => void)();
      };
      if (dashboard) {
        const picker = () => find(props().leadingTools, ImagePicker)!.props!;
        const approval = () => find(props().tools, ApprovalMenu)?.props;
        const search = () => find(props().tools, SearchOption)?.props;
        const previews = () => find(props().children, ImagePreviews)?.props?.files;
        const page = () => findMatching(render(), element => element.props?.id === "workspace-ai-content");
        assert.equal(props().id, "home-ai-question");
        assert.equal(portalTarget, homeTarget);
        assert.equal(props().mode, "chat");
        assert.equal(props().compact, true);
        assert.equal(picker().onOpenAttachmentTool, undefined);
        assert.equal(picker().onOpenProjects, undefined);
        assert.equal(picker().webSearch, undefined);
        assert.equal(approval(), undefined);
        assert.equal(search()?.enabled, false);

        if (outcome === "dashboard-image") {
          (picker().onCreateImage as () => void)();
          const description = "A studio photo of a green sample box";
          typePrompt(description);
          assert.ok(find(form(), ImageModeChip));
          assert.equal(find(form(), "textarea")?.props?.maxLength, MAX_IMAGE_PROMPT_LENGTH);
          (form().props?.onSubmit as (event: unknown) => void)({ preventDefault() {} });
          assert.ok(page());
          for (let i = 0; i < 4; i++) { render(); await new Promise(resolve => setImmediate(resolve)); }
          assert.deepEqual(imagePrompts, [description]);
          assert.equal(creates, 0);
          assert.equal(requests.length, 0);
          return;
        }

        if (outcome === "dashboard-expand") {
          assert.equal(modeAction(modeButton(render(), "Ein")), "Chat");
          assert.equal(modeAction(modeButton(render(), "Rob")), "Work");
          language = "zh-CN";
          assert.equal(modeAction(modeButton(render(), "爱因")), "对话");
          assert.equal(modeAction(modeButton(render(), "萝卜")), "工作");
          switchMode("萝卜");
          assert.equal(find(form(), "textarea")?.props?.placeholder, "告诉萝卜您希望完成的任务……");
          language = "en";
          assert.equal(props().mode, "agent");
          assert.equal(homeModes.at(-1), "agent");
          assert.equal(props().welcome, true);
          assert.equal(typeof picker().onOpenAttachmentTool, "function");
          assert.equal(typeof picker().onOpenProjects, "function");
          assert.equal(approval()?.value, "ask");
          (picker().onOpenAttachmentTool as (tool: string) => void)("library");
          const library = find(render(), AttachmentPanel);
          assert.equal(library?.props?.tool, "library");
          (library?.props?.onClose as () => void)();
          assert.equal(find(render(), AttachmentPanel), undefined);
          typePrompt("Review the attached sample");
          (approval()?.onChange as (value: string) => void)("auto");
          (search()?.onChange as (value: boolean) => void)(true);
        }
        const attachments = picker().attachments as { add: (files: File[]) => Promise<boolean> };
        assert.equal(await attachments.add([new File(["sample"], sampleFile.name, { type: sampleFile.mediaType })]), true);
        assert.deepEqual(previews(), [sampleFile]);

        if (outcome === "dashboard-expand") {
          const openConversation = (element: Element) => element.props?.["aria-label"] === "Open conversation";
          const expand = findMatching(form(), openConversation) ?? findMatching(render(), openConversation);
          assert.ok(expand);
          (expand.props?.onClick as () => void)();
          language = "zh-CN";
          const localizedPage = page();
          assert.ok(localizedPage);
          assert.equal(find(partnerDock(localizedPage), "h1")?.props?.children, "您想让萝卜处理什么？");
          assert.equal(modeButton(localizedPage, "萝卜")?.props?.["aria-pressed"], true);
          assert.equal(modeAction(modeButton(localizedPage, "萝卜")), "工作");
          language = "en";
          assert.equal(portalTarget, undefined);
          assert.equal(props().mode, "agent");
          assert.equal(find(form(), "textarea")?.props?.value, "Review the attached sample");
          assert.deepEqual(previews(), [sampleFile]);
          assert.equal(approval()?.value, "auto");
          assert.equal(search()?.enabled, true);
          assert.equal(requests.length, 0, "expanding must not submit the draft");
        } else {
          assert.equal(find(form(), "textarea")?.props?.value, "");
          assert.equal(props().canSend, true);
          (form().props?.onSubmit as (event: unknown) => void)({ preventDefault() {} });
          assert.ok(page());
          for (let i = 0; i < 4; i++) { render(); await new Promise(resolve => setImmediate(resolve)); }
          assert.equal(requests.length, 1);
          assert.equal(creates, 1);
          assert.equal(requests[0].mode, "analyze");
          assert.deepEqual(requests[0].messages, [{ role: "user", content: "", images: [], files: [sampleFile] }]);
          assert.equal(find(render(), StreamingText)?.props?.text, "Here is your sales summary.");
        }
        return;
      }
      const shortcut = (label: string) => findMatching(render(), element => element.type === "button" && Array.isArray(element.props?.children) && element.props.children.includes(label));
      assert.equal(shortcut("Choose project"), undefined);
      assert.equal(props().welcome, false);
      const project = { id: "a0943685-2b93-4e1d-9544-5c4b91699810", name: "Spring launch" };
      const railProjects = () => find(find(render(), HistoryMenu)!.props?.railAction, ProjectRail)!.props!;
      const pagePanel = () => findMatching(render(), element => element.props?.className === "workspace-ai-page-layout")!.props?.["data-ai-page-panel"];
      const mobileHistory = findMatching(render(), element => element.props?.["aria-label"] === "Conversation history" && typeof element.props.onClick === "function");
      (mobileHistory!.props!.onClick as () => void)();
      assert.equal(pagePanel(), "history");
      assert.equal(railProjects().expanded, true);
      (railProjects().onToggle as () => void)();
      assert.equal(railProjects().expanded, false);
      (railProjects().onAdd as () => void)();
      assert.equal(pagePanel(), undefined, "the mobile rail closes to reveal the picker");
      assert.equal(railProjects().expanded, true);
      assert.equal(railProjects().createOpen, true);
      assert.equal(railProjects().panelId, "home-conversation-tools");
      const projectPicker = () => find(render(), ProjectPicker)!.props!;
      assert.equal(projectPicker().createOnly, true);
      assert.equal(projectPicker().list, railProjects().list);
      (projectPicker().onCreated as (project: AiProject) => void)(project);
      assert.equal(railProjects().selected, project);
      assert.equal(railProjects().createOpen, false);
      assert.deepEqual(projectList.projects, [project]);
      assert.equal(historyProjectIds.get("chat"), project.id);
      assert.equal(historyProjectIds.get("agent"), project.id);
      const otherProject = { id: "16efbe36-ffb0-4e46-b7c0-9aa12245911b", name: "Other launch" };
      (mobileHistory!.props!.onClick as () => void)();
      (railProjects().onSettings as (project: AiProject) => void)(otherProject);
      assert.equal(pagePanel(), undefined, "settings also closes the mobile rail");
      const projectSettings = () => find(render(), ProjectSettings)!;
      assert.equal(projectSettings().key, otherProject.id);
      assert.equal(projectSettings().props?.project, otherProject);
      assert.equal(historyProjectIds.get("chat"), project.id, "settings for a different project preserves chat scope");
      (projectSettings().props?.onClose as () => void)();
      switchMode("Rob");
      assert.equal(props().welcome, true);
      const settingsButton = findMatching(render(), element => element.props?.["aria-label"] === "Project settings");
      (settingsButton!.props!.onClick as () => void)();
      assert.equal(projectSettings().props?.project, project);
      const renamed = { ...project, name: "Renamed launch" };
      (projectSettings().props?.onUpdate as (project: AiProject) => void)(renamed);
      assert.equal(railProjects().selected, renamed);
      assert.deepEqual(projectList.projects, [renamed]);
      assert.ok(findMatching(render(), element => element.props?.["aria-label"] === "Change project (Renamed launch)"));
      (railProjects().onSelect as (project: AiProject | null) => void)(null);
      assert.equal(railProjects().selected, null);
      assert.equal(historyProjectIds.get("chat"), undefined);
      assert.equal(historyProjectIds.get("agent"), undefined);
      for (const [label, tool] of [["Choose project", "projects"], ["Files", "library"], ["Browser tabs", "browser-tab"]]) {
        const trigger = shortcut(label)!;
        assert.equal(trigger.props?.disabled, false);
        (trigger.props?.onClick as () => void)();
        const panel = find(render(), tool === "projects" ? ProjectPicker : AttachmentPanel);
        assert.ok(panel, `${label} opens its panel`);
        if (tool !== "projects") assert.equal(panel.props?.tool, tool);
        assert.equal(shortcut(label)?.props?.["aria-expanded"], true);
        (shortcut(label)?.props?.onClick as () => void)();
        assert.equal(shortcut(label)?.props?.["aria-expanded"], false);
      }
      switchMode("Ein");
      assert.equal(shortcut("Files"), undefined);
      assert.equal(props().welcome, false);
      const picker = find(props().leadingTools, ImagePicker)!;
      assert.equal(picker.props?.onOpenAttachmentTool, undefined);
      assert.equal(picker.props?.onOpenProjects, undefined);
      assert.equal(picker.props?.webSearch, undefined);
      (picker.props?.onCreateImage as () => void)();
      const prompt = "A neutral studio photo of a green sample box";
      typePrompt(prompt);
      const textarea = find(form(), "textarea")!;
      assert.equal(textarea.props?.value, prompt);
      assert.equal(textarea.props?.maxLength, MAX_IMAGE_PROMPT_LENGTH);
      (textarea.props?.onKeyDown as (event: unknown) => void)({ key: "Enter", nativeEvent: { isComposing: false }, preventDefault() {} });
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(imagePrompts, [prompt]);
      assert.equal(requests.length, 0, "image prompts never reach the assistant endpoint");
      assert.equal(creates, 0, "image prompts do not create a text chat turn");

      (find(form(), ImageModeChip)?.props?.onRemove as () => void)();
      typePrompt("Summarize my sales");
      assert.equal(find(form(), "textarea")?.props?.maxLength, 6_000);
      (form().props?.onSubmit as (event: unknown) => void)({ preventDefault() {} });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(requests.length, 1);
      assert.equal((requests[0].messages as { content: string }[])[0].content, "Summarize my sales");
      assert.deepEqual(imagePrompts, [prompt]);
      return;
    }
    const page = surface === "home" ? findMatching(initial, element => element.props?.id === "workspace-ai-content") : initial;
    assert.ok(page);
    if (surface === "home") {
      assert.equal(Boolean(page.props?.["data-ai-agent-welcome"]), mode === "agent");
      assert.equal(find(page, ResizeHandle), undefined, "the full page does not use the floating sidebar resize handle");
      const rail = findMatching(page, element => element.type === "aside" && element.props?.["aria-label"] === "Conversation history");
      assert.equal(find(rail, HistoryMenu)?.props?.presentation, "rail");
      const toolbar = findMatching(page, element => element.type === "header" && element.props?.["aria-label"] === "AI conversation controls");
      const activeControl = modeButton(toolbar, mode === "chat" ? "Ein" : "Rob");
      assert.equal(activeControl?.props?.["aria-pressed"], true);
      assert.equal(modeAction(activeControl), mode === "chat" ? "Chat" : "Work");
      const welcome = findMatching(page, element => element.props?.["data-ai-empty"] === true);
      assert.ok(welcome, "a new conversation groups the welcome heading and composer");
      const dock = partnerDock(welcome);
      assert.equal(find(dock, "h1")?.props?.children, mode === "chat" ? "What are you working on?" : "What should Rob handle?");
      const portrait = find(dock, Partner);
      assert.equal(portrait?.props?.role, mode);
      assert.equal(portrait?.props?.welcome, true);
      assert.equal(portrait?.props?.animate, true);
      assert.equal(find(dock, Composer), find(welcome, Composer));
      assert.equal(find(dock, Composer)?.props?.compact, true);
      assert.ok(findMatching(welcome, element => element.props?.["aria-label"] === "Suggested prompts"));
      assert.equal(findMatching(welcome, element => element.props?.role === "log"), undefined);
      assert.equal(findMatching(page, element => element.props?.["aria-label"] === "Conversation files"), undefined);
    } else if (outcome === "success") {
      const chatTab = modeButton(page, "Ein");
      const workTab = modeButton(page, "Rob");
      assert.equal(chatTab?.props?.role, "tab");
      assert.equal(workTab?.props?.role, "tab");
      assert.equal(chatTab?.props?.["aria-selected"], mode === "chat");
      assert.equal(workTab?.props?.["aria-selected"], mode === "agent");
      assert.equal(modeAction(chatTab), "Chat");
      assert.equal(modeAction(workTab), "Work");
      language = "zh-CN";
      const localizedSidebar = render();
      assert.equal(modeAction(modeButton(localizedSidebar, "爱因")), "对话");
      assert.equal(modeAction(modeButton(localizedSidebar, "萝卜")), "工作");
      language = "en";
    }
    if (clarification) {
      const composer = find(page, Composer)!;
      const inputRef = composer.props?.inputRef as { current: object | null };
      const inputArea = findMatching(page, element => element.props?.className === "workspace-ai-page-input")!;
      const input = { focus() {} };
      inputRef.current = input;
      const event = { target: input };
      (composer.props?.onChange as (value: string) => void)("");
      (inputArea.props?.onFocusCapture as (event: unknown) => void)(event);
      const portrait = () => findMatching(render(), element => element.type === Partner && element.props?.welcome === true);
      assert.equal(portrait()?.props?.state, "ready", "initial programmatic focus preserves the greeting");
      (inputArea.props?.onPointerDownCapture as (event: unknown) => void)(event);
      assert.equal(portrait()?.props?.state, "listening", "an engaged empty draft starts listening");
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
    if (parallel) {
      const pendingChat = render();
      assert.ok(findMatching(pendingChat, element => element.type === Partner && element.props?.state === "responding"), "the real answer-preparation event animates the Chat partner");
      assert.ok(findMatching(pendingChat, element => element.props?.role === "status"), "Chat announces its pending reply");
      assert.equal(find(pendingChat, ThinkingState), undefined, "Chat keeps detailed activity out of pending replies");
      const rail = find(pendingChat, HistoryMenu)!;
      assert.equal(rail.props?.disabled, false, "New Chat and saved history remain usable during a reply");
      (rail.props?.onNew as () => void)();
      const composer = find(render(), Composer)!;
      assert.equal(composer.props?.busy, false);
      (composer.props?.onChange as (prompt: string) => void)("A second request");
      (find(render(), Composer)!.props?.onSend as (prompt: string) => void)("A second request");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(running.length, 2);
      assert.notDeepEqual(requests[0].history, requests[1].history);
      controller.open("conversation-1");
      assert.match(JSON.stringify(render()), /Summarize my sales/, "opening a running chat keeps its optimistic prompt");
      pathname = "/email";
      render(false, "sidebar");
      running[1].complete("Second chat reply");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(running[0].signal.aborted, false);
      assert.equal(running[1].signal.aborted, false);
      pathname = "/";
      assert.doesNotMatch(JSON.stringify(render()), /Second chat reply/);
      running[0].complete("First chat reply");
      await new Promise(resolve => setImmediate(resolve));
      const first = render();
      const reply = find(first, StreamingText)!;
      assert.equal(reply.props?.text, "First chat reply");
      assert.ok(findMatching(first, element => element.type === Partner && element.props?.state === "responding"), "the new reply is still streaming");
      (reply.props?.onComplete as () => void)();
      assert.ok(findMatching(render(), element => element.type === Partner && element.props?.state === "complete"), "a fresh reply completes after streaming");
      controller.open("conversation-1");
      assert.equal(findMatching(render(), element => element.type === Partner && element.props?.state === "complete"), undefined, "opening the saved reply does not replay completion");
      controller.open("conversation-2");
      assert.equal(find(render(), StreamingText)?.props?.text, "Second chat reply");
      assert.equal(findMatching(render(), element => element.type === Partner && element.props?.state === "complete"), undefined, "a reply that finished in another conversation does not animate completion");
      assert.doesNotMatch(JSON.stringify(render()), /First chat reply/);
      return;
    }
    const result = render();
    if (agentAction) {
      const dockPortrait = (tree: Element) => find(activityDock(tree), Partner)?.props;
      const reply = find(result, StreamingText)!;
      assert.equal(reply.props?.text, "The note is ready for review.");
      (reply.props?.onComplete as () => void)();
      const reviewing = render();
      assert.equal(dockPortrait(reviewing)?.role, "agent");
      assert.equal(dockPortrait(reviewing)?.animate, true);
      assert.equal(dockPortrait(reviewing)?.state, "reviewing");
      assert.equal(actionRequests.length, 0, "the proposed action waits for approval");
      const followUp = "Summarize sales first";
      (find(reviewing, Composer)?.props?.onChange as (prompt: string) => void)(followUp);
      (find(render(), Composer)?.props?.onSend as (prompt: string) => void)(followUp);
      await new Promise(resolve => setImmediate(resolve));
      const newerReply = findMatching(render(), element => element.type === StreamingText && element.props?.text === "Here is your sales summary.");
      assert.ok(newerReply);
      (newerReply.props?.onComplete as () => void)();
      const newerTurn = render();
      assert.equal(dockPortrait(newerTurn)?.state, "complete");
      assert.ok(findMatching(activityDock(newerTurn), element => element.props?.children === "Reply ready"));

      const card = find(newerTurn, ActionCard)!;
      (card.props?.onApprove as () => void)();
      const working = render();
      assert.deepEqual(actionRequests, [{ id: proposal.id, decision: "approve", approval: "manual" }]);
      assert.equal(dockPortrait(working)?.state, "working");
      await new Promise(resolve => setImmediate(resolve));
      const progress = find(activityDock(render()), ThinkingState)?.props?.activity as { label?: string } | undefined;
      assert.equal(progress?.label, "Saving customer note…");
      actionCompletion.resolve(Response.json({ status: "completed", success: "Customer note added." }));
      await new Promise(resolve => setImmediate(resolve));
      const completedTurn = render();
      const completed = dockPortrait(completedTurn);
      assert.equal(completed?.state, "complete");
      assert.equal(completed?.animate, true);
      assert.ok(findMatching(activityDock(completedTurn), element => element.props?.children === "Work complete"));
      return;
    }
    if (clarification) {
      const dock = activityDock(result);
      const partner = findMatching(dock, element => element.type === Partner && element.props?.state === "clarifying");
      assert.equal(partner?.props?.role, mode);
      assert.equal(partner?.props?.animate, true);
      assert.equal(typeof partner?.props?.animationKey, "string");
      assert.equal(find(result, StreamingText), undefined, "the structured clarification is not a streamed answer");
      assert.equal(findMatching(result, element => element.type === Partner && element.props?.state === "complete"), undefined);
      const composerArea = (tree: Element) => findMatching(tree, element => element.props?.className === "workspace-ai-page-input");
      const transcript = (tree: Element) => findMatching(tree, element => element.props?.role === "log");
      const isQuestion = (question: string) => (element: Element) => element.props?.question === question && typeof element.props?.onAnswer === "function";
      const chooseOption = (tree: Element, question: string, options: string[], choice: string) => {
        const area = composerArea(tree);
        const panel = findMatching(area, isQuestion(question));
        assert.ok(panel, "the active question sits with the input");
        assert.equal(findMatching(area, element => element === panel || element.type === Composer), panel, "the question precedes the message box");
        assert.equal(findMatching(transcript(tree), isQuestion(question)), undefined);
        assert.deepEqual(panel.props?.options, options);
        assert.equal(panel.props?.disabled, false);
        const renderPanel = panel.type as (props: unknown) => Element;
        const form = renderPanel(panel.props);
        const button = findMatching(form, element => element.props?.type === "button" &&
          Boolean(findMatching(element.props.children, child => child.props?.children === choice)));
        assert.equal(typeof button?.props?.onClick, "function", "each suggested answer has a selectable button");
        return button?.props?.onClick as () => void;
      };

      const choosePeriod = chooseOption(result, periodQuestion, periodOptions, periodOptions[0]);
      choosePeriod();
      choosePeriod();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(requests.length, 2, "a choice immediately submits a single answer");
      assert.equal(requests[1].answeringClarification, true);
      assert.deepEqual(requests[1].history, requests[0].history);
      assert.deepEqual(requests[1].messages, [{ role: "user", content: periodOptions[0], images: [], files: [] }]);
      assert.equal(find(render(), Composer)?.props?.busy, true, "the composer waits for NewAI after a choice");

      nextClarification.resolve();
      await new Promise(resolve => setImmediate(resolve));
      const next = render();
      assert.match(JSON.stringify(transcript(next)), /Which sales period\?/);
      assert.equal(findMatching(composerArea(next), isQuestion(periodQuestion)), undefined);
      chooseOption(next, scopeQuestion, scopeOptions, scopeOptions[1])();
      await new Promise(resolve => setImmediate(resolve));
      const answered = render();
      assert.equal(requests.length, 3);
      assert.equal(requests[2].answeringClarification, true);
      assert.deepEqual(requests[2].messages, [{ role: "user", content: scopeOptions[1], images: [], files: [] }]);
      const reply = find(answered, StreamingText);
      assert.equal(reply?.props?.text, "Here is your sales summary.");
      assert.equal(findMatching(composerArea(answered), isQuestion(scopeQuestion)), undefined);
      assert.equal(find(activityDock(answered), Partner)?.props?.state, "responding");
      (reply?.props?.onComplete as () => void)();
      assert.equal(find(activityDock(render()), Partner)?.props?.state, "complete");
      return;
    }
    if (fail) {
      assert.ok(findMatching(result, element => element.type === Partner && element.props?.state === "error"), "a failed turn shows the active partner's error state");
      assert.equal(find(result, surface === "home" ? Composer : mode === "agent" ? MascotComposer : "textarea")?.props?.value, launchRequest.prompt, "failed sends remain editable for retry");
      const diagnostic = find(result, Failure)?.props?.diagnostic as failures.AiFailureDiagnostic | undefined;
      assert.equal(diagnostic?.code, "provider_unavailable");
      assert.notEqual(diagnostic?.message, "Temporarily unavailable");
    } else {
      assert.equal(find(result, StreamingText)?.props?.text, "Here is your sales summary.");
      const detail = find(result, ThinkingState);
      if (surface === "home" && mode === "chat") {
        assert.equal(detail, undefined, "Chat replies omit the activity disclosure");
      } else {
        const activity = detail?.props?.steps as researchProgress.AssistantActivity[];
        assert.deepEqual(activity.map(step => step.label), ["Loading workspace context", "Preparing your answer"]);
        assert.ok(activity.every(step => step.status === "complete"));
      }
    }
    if (surface === "home") {
      assert.ok(findMatching(result, element => element.props?.role === "log"), "the conversation takes the place of the welcome layout");
      assert.equal(findMatching(result, element => element.props?.["data-ai-empty"] === true), undefined);
      assert.equal(find(result, Composer)?.props?.compact, true);
      assert.equal(find(result, Composer)?.props?.welcome, false);
      const railHeader = find(result, HistoryMenu)?.props?.railHeader as { brand: Element } | undefined;
      const railBackButton = findMatching(railHeader?.brand, element => element.props?.["aria-label"] === "Back to overview");
      assert.ok(railBackButton, "the NewAI history rail shows a back button");
      assert.ok(findMatching(result, element => element.props?.["aria-label"] === "Back to overview"), "the conversation toolbar keeps its mobile back button");
      (railBackButton.props?.onClick as () => void)();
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
