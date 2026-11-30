"use client";
import { NotificationToast } from "@/components/ui/notification-toast";


import "./workspace-ai-assistant.css";

import { useLanguage } from "@/components/language-provider";

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { ArrowLeft, ArrowUp, ChartNoAxesCombined, ChevronDown, Copy, FileText, Files, Lightbulb, ListChecks, Map as MapIcon, PanelLeft, PenLine, RotateCcw, Search, Settings2, TriangleAlert, Users } from "lucide-react";
import { AiIcon } from "@/components/ai-icon";
import { AgentIcon } from "@/components/agent-icon";
import { ColumnResizeHandle } from "@/components/column-resize-handle";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StreamingText, ThinkingState } from "@/components/ui/ai-agent-response";
import { AiResponsePresentation } from "@/components/ui/ai-response-presentation";
import { parseResponsePresentation, type ResponsePresentation } from "@/lib/ai/response-presentation";
import { AiMascotInput } from "@/components/ui/ai-mascot-input";
import OrbitingCirclesGlobe from "@/components/ui/orbiting-circles-02";
import { AgentActionCard } from "@/components/agent-action-card";
import type { AgentActionResult, AgentProposal } from "@/lib/ai/agent-actions";
import { recoverAgentAction } from "@/lib/ai/action-recovery";
import { actionWorkProgress, pageWorkArea, requestedWorkProgress, type AgentWorkProgress } from "@/lib/ai/agent-progress";
import { AgentWorkIcon } from "@/components/agent-work-icon";
import { AgentApprovalMenu } from "@/components/agent-approval-menu";
import { CustomerResearchSources, ResearchSearching, WebSearchOption, type ResearchResult } from "@/components/ui/customer-research";
import { AiImageFeedback, AiImagePicker, AiImagePreviews, useAiImageAttachments } from "@/components/ui/ai-image-attachments";
import { chatImageLimitError, type ChatImage, type ChatFile } from "@/lib/ai/image-input";
import { assistantRecordScope, readAssistantPageContext } from "@/lib/ai/page-context";
import { conversationScope, savedPageContext, type HistoryDetail, type HistoryMessage } from "@/lib/ai/chat-history";
import { useAiConversation } from "@/components/use-ai-conversation";
import { AiHistoryMenu, AiHistoryThreadTools, HistoryFailure } from "@/components/ai-history-menu";
import { AiConversationFiles, conversationFiles } from "@/components/ai-conversation-files";
import { HomeAiInput } from "@/components/home-ai-composer";
import { HomePromptIcon } from "@/components/home-prompt-icon";
import { homePrompts } from "@/lib/home-prompts";
import { createHistoryListCache, type HistoryListCache } from "@/lib/ai/history-list-cache";
import { isCustomerCreationRequest, isInvoiceCreationRequest } from "@/lib/ai/assistant-intent";
import { webSearchForRequest, type WebSearchPreference } from "@/lib/ai/research-request";
import { readResearchResponse, researchStreamType, type ResearchProgress, type AssistantActivity } from "@/lib/ai/research-progress";
import { fetchWithSessionRecovery, AssistantSessionError } from "@/lib/ai/session-recovery-fetch";
import { isWorkspaceSessionRetry } from "@/lib/workspace-session-response";
import { notifyAiCreditsChanged } from "@/lib/billing/credit-events";

type Mode = "chat" | "agent";
export type WorkspaceAiLaunchRequest = { id: number; mode: Mode; prompt?: string; submit?: boolean; pathname?: string };
type QueuedAiRequest = Pick<WorkspaceAiLaunchRequest, "mode" | "prompt" | "pathname">;
type Message = { id: string; role: "user" | "assistant"; content: string; images?: ChatImage[]; files?: ChatFile[]; attachmentNames?: string[]; actions?: AgentProposal[]; durationMs?: number; activity?: AssistantActivity[]; work?: AgentWorkProgress; research?: ResearchResult; presentation?: ResponsePresentation; clarification?: HistoryMessage["clarification"]; agentHandoffBlocked?: HistoryMessage["agentHandoffBlocked"] };
type AssistantReply = { output: string; error?: string; actions?: AgentProposal[]; activity?: AssistantActivity[]; research?: ResearchResult; presentation?: ResponsePresentation; clarification?: HistoryMessage["clarification"]; agentHandoffBlocked?: HistoryMessage["agentHandoffBlocked"]; history?: Parameters<ReturnType<typeof useAiConversation>["accept"]>[0] };

const pageNames: Array<[RegExp, string]> = [
  [/^\/$/, "Home"],
  [/^\/companies\/[^/]+/, "Company profile"],
  [/^\/companies/, "Companies"],
  [/^\/segments/, "Segments"],
  [/^\/invoices/, "Invoices"],
  [/^\/email(?:\/|$)/, "Email"],
  [/^\/messenger/, "Messenger"],
  [/^\/workflow\/analytics(?:\/|$)/, "Workflow analytics"],
  [/^\/workflow(?:\/|$)/, "Workflow"],
  [/^\/company-quotations(?:\/|$)/, "Company Quotations"],
  [/^\/products(?:\/|$)/, "Products"],
  [/^\/settings/, "Settings"],
  [/^\/overview\/pages$/, "Pages"],
  [/^\/overview\/sections$/, "Sections"],
  [/^\/analytics$/, "Analytics"],
];

const chatStarters = [
  { label: "Analyze customer", icon: Users, tone: "text-ai-foreground dark:text-ai-foreground", prompt: "Analyze the customer shown on this page: their business, likely filament needs, and sales opportunities. Separate verified facts from estimates. If no customer is selected, ask which customer to analyze." },
  { label: "Summarize page", icon: FileText, tone: "text-pink-600 dark:text-pink-400", prompt: "Summarize this page in a few concise bullets. Highlight key facts, outstanding items, and anything that needs attention." },
  { label: "Make a plan", icon: MapIcon, tone: "text-ai-foreground", prompt: "Based on this page, suggest a short action plan with priorities and clear next steps. Explain what information is missing before any action can be taken." },
  { label: "Find risks", icon: TriangleAlert, tone: "text-orange-600 dark:text-orange-400", prompt: "Review this page for risks, missing information, and inconsistencies. Rank the most important issues and suggest practical ways to address them." },
  { label: "Help me write", icon: PenLine, tone: "text-amber-600 dark:text-amber-400", prompt: "Help me draft a concise, professional customer message using the context on this page. If the recipient or purpose is unclear, ask me to clarify first. Show the draft for review." },
];

const moreChatStarters = [
  { label: "Recommend next steps", icon: ListChecks, prompt: "Based on this page, what are the three most useful next steps? Explain why each matters and flag any missing information." },
  { label: "Compare options", icon: ChartNoAxesCombined, prompt: "Compare the relevant options shown on this page. Summarize their tradeoffs and recommend a choice based only on the available facts." },
  { label: "Find opportunities", icon: Lightbulb, prompt: "Identify the strongest customer or sales opportunities supported by this page. Explain the evidence and suggest a useful follow-up for each." },
  { label: "Explain this page", icon: Search, prompt: "Explain the information on this page in plain language, including key terms and what I should pay attention to." },
];

const pageChatStarters = chatStarters.filter(({ label }) => ["Analyze customer", "Summarize page", "Help me write"].includes(label));
const pageAgentStarters = homePrompts.filter(({ id }) => ["followups", "reply", "day"].includes(id));

function visiblePageText() {
  const main = document.querySelector<HTMLElement>("#workspace-content");
  if (!main) return "";
  return (main.innerText || "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 14_000);
}

function AnimatedAiSidebar(props: ComponentProps<typeof motion.aside>) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  return <motion.aside {...props} inert={!present} aria-hidden={!present || undefined}
    initial={{ x: reducedMotion ? 0 : "100%", opacity: reducedMotion ? 1 : 0 }}
    animate={{ x: 0, opacity: 1 }} exit={{ x: reducedMotion ? 0 : "100%", opacity: 0 }}
    transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }} />;
}

function RecheckPageConversation({ recheckAccess }: { recheckAccess: () => void }) {
  const check = useEffectEvent(recheckAccess);
  useLayoutEffect(() => { check(); }, []);
  return null;
}

function AiClarification({ question, onAnswer, disabled }: { question: string; onAnswer?: (value: string) => void; disabled: boolean }) {
  const { t } = useLanguage();
  const [answer, setAnswer] = useState("");
  const answerId = useId();
  const content = answer.trim();
  const questionText = <span data-no-translate className="whitespace-pre-wrap break-words text-sm leading-6 [overflow-wrap:anywhere]">{question}</span>;

  if (!onAnswer) return <p>{questionText}</p>;

  const submit = () => { if (!disabled && content) onAnswer(content); };

  return <form className="grid gap-3 rounded-xl border border-border bg-card p-4" onSubmit={event => { event.preventDefault(); submit(); }}>
    <label htmlFor={answerId} className="font-medium">{questionText}</label>
    <textarea id={answerId} value={answer} onChange={event => setAnswer(event.target.value)} disabled={disabled} rows={2} maxLength={6_000} required
      onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }}
      placeholder={t("Type your answer…")} className="block max-h-40 min-h-16 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60 sm:text-sm" />
    <Button type="submit" size="sm" className="justify-self-end" disabled={disabled || !content}>
      <ArrowUp aria-hidden="true" />{t("Send answer")}
    </Button>
  </form>;
}

export function WorkspaceAiAssistant({ open, onOpenChange, launchRequest, presentation = "sidebar" }: { open: boolean; onOpenChange: (open: boolean) => void; launchRequest?: WorkspaceAiLaunchRequest; presentation?: "sidebar" | "page" }) {
  const { language, t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const fullPage = presentation === "page";
  const [pagePanel, setPagePanel] = useState<"history" | "files" | null>(null);
  const [fileJump, setFileJump] = useState<{ messageId: string } | null>(null);
  const pageLabel = useMemo(() => pageNames.find(([pattern]) => pattern.test(pathname))?.[1] ?? "Workspace", [pathname]);
  const [mode, setMode] = useState<Mode>(launchRequest?.mode ?? "chat");
  const handledLaunch = useRef(launchRequest?.id);
  const [recordScope, setRecordScope] = useState("");
  const [historyContext, setHistoryContext] = useState<{ pathname: string; context: ReturnType<typeof savedPageContext> }>({ pathname: "", context: {} });
  const [approvalMode, setApprovalMode] = useState<"ask" | "auto">("ask");
  const [question, setQuestion] = useState(launchRequest?.prompt ?? "");
  const [queuedLaunch, setQueuedLaunch] = useState<QueuedAiRequest | null>(launchRequest?.submit ? launchRequest : null);
  const submittedLaunch = useRef<QueuedAiRequest | null>(null);
  const attachments = useAiImageAttachments();
  const [webSearchPreference, setWebSearchPreference] = useState<WebSearchPreference>("auto");
  const webSearch = webSearchForRequest(webSearchPreference, question);
  const setWebSearch = (enabled: boolean) => setWebSearchPreference(enabled ? "on" : "off");
  const [chats, setChats] = useState<Record<string, Message[]>>({});
  const [pending, setPending] = useState(false);
  const [requestActivity, setRequestActivity] = useState<{ chatKey: string; steps: AssistantActivity[] } | null>(null);
  const [activeResearch, setActiveResearch] = useState<{ chatKey: string; progress?: ResearchProgress } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessionProblem, setSessionProblem] = useState<{ status: number; inline: boolean } | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [actionResults, setActionResults] = useState<Record<string, AgentActionResult>>({});
  const [activeWork, setActiveWork] = useState<AgentWorkProgress | null>(null);
  const [workPage, setWorkPage] = useState(pageLabel);
  const actionLock = useRef(false);
  const proposalContexts = useRef(new Map<string, ReturnType<typeof readAssistantPageContext>>());
  const [animation, setAnimation] = useState<{ id: string; run: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const historyScroll = useRef<{ chatKey: string; height: number; top: number } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pageToolbar = useRef<HTMLElement>(null);
  const composerId = useId();
  const historyCache = useRef<HistoryListCache | null>(null);
  if (!historyCache.current) historyCache.current = createHistoryListCache();
  useEffect(() => () => historyCache.current?.dispose(), []);
  const chatKey = `${pathname}:${recordScope}:${mode}`;
  const visibleChatKey = useRef(chatKey);
  const messages = useMemo(() => chats[chatKey] ?? [], [chatKey, chats]);
  // A reply animation from another conversation must not keep this composer busy.
  if (animation && !messages.some(message => message.id === animation.id)) setAnimation(null);
  function restoreHistory(targetMode: Mode, detail: HistoryDetail, prepend?: boolean, preserveDraft?: boolean) {
    const targetKey = `${pathname}:${recordScope}:${targetMode}`;
    const selected = targetKey === visibleChatKey.current;
    if (selected && (pending || applying)) return;
    if (selected && prepend && log.current) historyScroll.current = { chatKey: targetKey, height: log.current.scrollHeight, top: log.current.scrollTop };
    setChats((current) => ({ ...current, [targetKey]: prepend ? [...detail.messages as Message[], ...(current[targetKey] ?? [])] : detail.messages as Message[] }));
    setActionResults((current) => ({ ...current, ...detail.actionResults }));
    if (selected && !prepend) {
      setAnimation(null); setError(null);
      setSessionProblem(null);
      if (!preserveDraft) { setQuestion(""); attachments.clear(); }
    }
  }
  // Start fresh; saved messages load only after a title is selected in History.
  const historyReady = historyContext.pathname === pathname;
  const browseAll = pathname === "/" && fullPage;
  const chatHistory = useAiConversation({ mode: "chat", pathname, pageContext: historyContext.context }, (detail, prepend, preserveDraft) => restoreHistory("chat", detail, prepend, preserveDraft), historyReady, browseAll, false, true, fullPage);
  const agentHistory = useAiConversation({ mode: "agent", pathname, pageContext: historyContext.context }, (detail, prepend, preserveDraft) => restoreHistory("agent", detail, prepend, preserveDraft), historyReady, browseAll, false, true, fullPage);
  const history = mode === "agent" ? agentHistory : chatHistory;
  const activeMode = history.conversation ? history.conversation.mode === "agent" ? "agent" : "chat" : mode;
  const restoredElsewhere = Boolean(history.conversation && conversationScope(history.conversation) !== history.scope);
  const busy = pending || Boolean(animation) || Boolean(applying);
  const loadingHistory = history.loading || historyContext.pathname !== pathname;
  const openingHistory = history.loading && Boolean(history.openingId);
  const historyAccessLost = history.accessUnverified || (Boolean(history.error) && (history.errorStatus === 401 || history.errorStatus === 403 || history.errorStatus === 404));
  const files = useMemo(() => fullPage && !openingHistory && !historyAccessLost && !history.error ? conversationFiles(messages, history.attachments) : [], [fullPage, openingHistory, historyAccessLost, history.error, messages, history.attachments]);
  const visiblePagePanel = pagePanel === "files" && !files.length ? null : pagePanel;

  const selectLaunchMode = useEffectEvent((request: WorkspaceAiLaunchRequest) => {
    const { mode: value, prompt } = request;
    if (busy) return;
    if (prompt !== undefined && restoredElsewhere && value === activeMode) newChat();
    changeMode(value);
    if (prompt !== undefined) {
      setQuestion(prompt);
      attachments.clear();
    }
    setQueuedLaunch(request.submit ? request : null);
    input.current?.focus();
  });
  useEffect(() => {
    if (!launchRequest || handledLaunch.current === launchRequest.id || busy) return;
    handledLaunch.current = launchRequest.id;
    selectLaunchMode(launchRequest);
  }, [launchRequest, busy]);

  const submitLaunch = useEffectEvent(() => {
    if (!queuedLaunch?.prompt || activeMode !== queuedLaunch.mode || submittedLaunch.current === queuedLaunch) return;
    submittedLaunch.current = queuedLaunch;
    setQueuedLaunch(null);
    void send(queuedLaunch.prompt);
  });
  useEffect(() => {
    const launchIsCurrent = queuedLaunch?.pathname ? queuedLaunch.pathname === pathname : presentation === "page";
    if (open && launchIsCurrent && queuedLaunch && !busy && !loadingHistory && !attachments.processing) submitLaunch();
  }, [open, pathname, presentation, queuedLaunch, busy, loadingHistory, attachments.processing, activeMode]);
  useEffect(() => { if (open && presentation === "page") input.current?.focus(); }, [open, presentation]);

  useEffect(() => { visibleChatKey.current = chatKey; }, [chatKey]);

  useEffect(() => {
    const main = document.querySelector("#workspace-content");
    if (!main) return;
    const readScope = () => {
      const context = savedPageContext(readAssistantPageContext(main));
      setRecordScope(assistantRecordScope(context));
      setHistoryContext((current) => current.pathname === pathname && JSON.stringify(current.context) === JSON.stringify(context) ? current : { pathname, context });
    };
    readScope();
    const observer = new MutationObserver(readScope);
    observer.observe(main, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "hidden", "data-ai-email-id", "data-ai-mailbox-id", "data-ai-invoice-id", "data-ai-company-id", "data-ai-conversation-id", "data-ai-flow-id", "data-ai-flow-draft", "data-ai-flow-unsaved", "data-ai-flow-step-id", "data-ai-flow-analytics"] });
    return () => observer.disconnect();
  }, [pathname]);

  useEffect(() => () => abort.current?.abort(), [language]);
  useEffect(() => {
    const savedPosition = historyScroll.current;
    if (savedPosition) {
      historyScroll.current = null;
      if (savedPosition.chatKey === chatKey && log.current) {
        log.current.scrollTop = savedPosition.top + log.current.scrollHeight - savedPosition.height;
        return;
      }
    }
    log.current?.scrollTo({ top: messages.length || pending || animation || applying ? log.current.scrollHeight : 0, behavior: "smooth" });
  }, [chatKey, messages, pending, animation, applying, open]);
  useEffect(() => {
    if (!fileJump || !log.current) return;
    const message = log.current.querySelector<HTMLElement>(`[data-ai-file-message="${CSS.escape(fileJump.messageId)}"]`);
    message?.focus({ preventScroll: true });
    message?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [fileJump]);
  useEffect(() => {
    if (!applying) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function readProgress() {
      let finished = false;
      try {
        const response = await fetch(`/api/ai/assistant/action?id=${encodeURIComponent(applying!)}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (response.ok && !controller.signal.aborted) {
          if (result.progress?.label) setActiveWork(result.progress);
          finished = ["completed", "failed", "declined"].includes(result.status);
        }
      } catch { /* The action response remains authoritative if progress is unavailable. */ }
      if (!controller.signal.aborted && !finished) timer = setTimeout(() => void readProgress(), 1_000);
    }
    void readProgress();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [applying]);
  useEffect(() => {
    const viewport = log.current;
    if (pending && viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 160) viewport.scrollTop = viewport.scrollHeight;
  }, [requestActivity, pending]);
  async function send(value = question, clarificationId?: string) {
    const content = value.trim();
    if (busy || loadingHistory || abort.current || actionLock.current) return;
    if (clarificationId && (!content || messages.at(-1)?.id !== clarificationId)) return;
    if (!clarificationId && ((!content && !(attachments.images.length + (attachments.files?.length ?? 0))) || attachments.processing)) return;
    const requestWebSearch = webSearchForRequest(webSearchPreference, content);
    if (requestWebSearch && webSearchPreference === "auto") setWebSearchPreference("on");
    const pageContext = restoredElsewhere ? history.conversation!.pageContext ?? {} : readAssistantPageContext(document.querySelector("#workspace-content"));
    const requestPathname = restoredElsewhere ? history.conversation!.pathname : pathname;
    const requestPageLabel = pageNames.find(([pattern]) => pattern.test(requestPathname))?.[1] ?? "Workspace";
    const requestChatKey = chatKey;
    const sentImages = clarificationId ? [] : attachments.images;
    const sentFiles = clarificationId ? [] : attachments.files;
    const userMessage: Message = { id: crypto.randomUUID(), role: "user", content, ...((sentImages.length || sentFiles.length) ? { images: sentImages, files: sentFiles } : {}) };
    const next = [...messages, userMessage];
    const imageError = chatImageLimitError([userMessage]);
    if (imageError) { setError(imageError); return; }
    setChats((current) => ({ ...current, [requestChatKey]: next }));
    if (!clarificationId) {
      setQuestion("");
      attachments.clear();
    }
    setError(null);
    const work = activeMode === "agent" ? requestedWorkProgress(content, requestPageLabel) : undefined;
    setSessionProblem(null);
    setActiveWork(work ?? null);
    setWorkPage(requestPageLabel);
    setPending(true);
    setRequestActivity({ chatKey: requestChatKey, steps: [] });
    let activity: AssistantActivity[] = [];
    setActiveResearch(requestWebSearch ? { chatKey: requestChatKey } : null);
    const controller = new AbortController();
    abort.current = controller;
    const started = performance.now();
    try {
      const reference = await history.ensure(userMessage.id);
      if (controller.signal.aborted) return;
      const customerChat = history.conversation?.mode === "customer";
      const response = await fetchWithSessionRecovery(customerChat ? `/api/companies/${history.conversation!.pageContext!.companyId}/chat` : "/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: researchStreamType },
        body: JSON.stringify(customerChat ? {
          language, history: reference, webSearch: requestWebSearch,
          messages: [{ role: "user", content, images: sentImages, files: sentFiles }],
        } : {
          language,
          history: reference,
          webSearch: requestWebSearch,
          mode: activeMode === "agent" ? "work" : "analyze",
          approvalMode,
          completedActionIds: Object.values(chats).flat().flatMap((message) => message.actions ?? []).filter((proposal) => ["completed", "failed", "unknown"].includes(actionResults[proposal.id]?.status ?? "")).map((proposal) => proposal.id).slice(-20),
          pageContext,
          pathname: requestPathname,
          pageLabel: requestPageLabel,
          pageText: restoredElsewhere ? "" : visiblePageText(),
          messages: [{ role: "user", content, images: sentImages, files: sentFiles }],
        }),
        signal: controller.signal,
      }, { fetcher: fetch, onRetry: () => setReconnecting(true) });
      setReconnecting(false);
      const result = await readResearchResponse<AssistantReply>(response, progress => {
        if (!controller.signal.aborted) setActiveResearch({ chatKey: requestChatKey, progress });
      }, steps => {
        if (!controller.signal.aborted) { activity = steps; setRequestActivity({ chatKey: requestChatKey, steps }); }
      });
      if (controller.signal.aborted) return;
      if (response.status === 401 || isWorkspaceSessionRetry(response, result)) throw new AssistantSessionError(response.status);
      if (!response.ok || typeof result?.output !== "string") throw new Error(result?.error || "Unable to reach NewAI.");
      history.accept(result.history);
      const id = crypto.randomUUID();
      for (const proposal of (result.actions ?? []) as AgentProposal[]) proposalContexts.current.set(proposal.id, pageContext);
      setChats((current) => ({
        ...current,
        [requestChatKey]: [...(current[requestChatKey] ?? next), { id, role: "assistant", content: result.output, clarification: result.clarification, agentHandoffBlocked: result.agentHandoffBlocked, actions: result.actions, durationMs: performance.now() - started, work, activity: result.activity ?? activity, research: result.research, presentation: parseResponsePresentation(result.presentation) }],
      }));
      if (visibleChatKey.current === requestChatKey && !result.clarification) setAnimation({ id, run: 1 });
      // Auto approval applies only to proposals created by this request. Changing
      // the selector never executes older proposals waiting for review.
      if (activeMode === "agent" && approvalMode === "auto") {
        for (const proposal of (result.actions ?? []) as AgentProposal[]) {
          if (controller.signal.aborted) break;
          if (proposal.approvalMode !== "auto") break;
          if (!await applyAction(proposal, "approve", "auto")) break;
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        const sessionFailure = reason instanceof AssistantSessionError ? reason
          : reason && typeof reason === "object" && "status" in reason && reason.status === 401 ? new AssistantSessionError(401) : null;
        setError(sessionFailure?.message ?? (reason instanceof Error ? reason.message : "Unable to reach NewAI."));
        setSessionProblem(sessionFailure ? { status: sessionFailure.status, inline: Boolean(clarificationId) } : null);
        setRequestActivity({ chatKey: requestChatKey, steps: activity.map(step => step.status === "active" ? { ...step, status: "failed" } : step) });
        setChats((current) => ({ ...current, [requestChatKey]: (current[requestChatKey] ?? []).filter((message) => message.id !== userMessage.id) }));
        if (!clarificationId) {
          setQuestion(content);
          attachments.setImages(sentImages);
          attachments.setFiles(sentFiles);
        }
      }
    } finally {
      if (clarificationId && controller.signal.aborted) {
        setChats(current => current[requestChatKey]?.at(-1)?.id === userMessage.id
          ? { ...current, [requestChatKey]: current[requestChatKey].slice(0, -1) }
          : current);
      }
      if (abort.current === controller) abort.current = null;
      notifyAiCreditsChanged();
      setPending(false);
      setReconnecting(false);
      setActiveResearch(current => current?.chatKey === requestChatKey ? null : current);
    }
  }

  function newChat() {
    setPagePanel(null);
    history.newConversation();
    setQueuedLaunch(null);
    setRequestActivity(null);
    abort.current?.abort();
    abort.current = null;
    setPending(false);
    setAnimation(null);
    setChats((current) => ({ ...current, [chatKey]: [] }));
    setQuestion("");
    attachments.clear();
    setError(null);
    setSessionProblem(null);
    if (fullPage) requestAnimationFrame(() => input.current?.focus());
    else input.current?.focus();
  }

  async function showFileMessage(messageId: string) {
    if (!messages.some((message) => message.id === messageId) && !await history.loadOlder(messageId)) return;
    if (visibleChatKey.current !== chatKey) return;
    setPagePanel(current => current === "files" ? null : current);
    setFileJump({ messageId });
  }

  function closePage() {
    setPagePanel(null);
    onOpenChange(false);
  }

  function changeMode(value: Mode) {
    if (busy || value === activeMode) return;
    if (restoredElsewhere) newChat();
    setQueuedLaunch(null);
    setMode(value);
    setAnimation(null);
    setError(null);
    setSessionProblem(null);
    setQuestion("");
    attachments.clear();
  }

  function openInAgent(request: Message, prepareCustomer: boolean) {
    if (busy || loadingHistory || restoredElsewhere || request.role !== "user") return;
    agentHistory.newConversation({ mode: "agent", pathname, pageContext: historyContext.context });
    setChats((current) => ({ ...current, [`${pathname}:${recordScope}:agent`]: [] }));
    setAnimation(null);
    setError(null);
    setSessionProblem(null);
    setMode("agent");
    setQuestion(request.content);
    attachments.setImages(request.images ?? []);
    attachments.setFiles(request.files ?? []);
    if (prepareCustomer) {
      setApprovalMode("ask");
      setQueuedLaunch({ mode: "agent", prompt: request.content, pathname });
    }
  }

  async function copy(message: Message) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((current) => current === message.id ? null : current), 1_500);
    } catch {
      setError("Copy is unavailable. Select the response and copy it manually.");
    }
  }

  function openActionResult(proposal: AgentProposal, result: AgentActionResult) {
    router.refresh();
    window.dispatchEvent(new CustomEvent("filazoo:agent-action", { detail: { draftId: result.draft ? proposal.id : undefined, draftMessage: result.draftMessage, flowId: result.flowId, flowEditorBefore: proposalContexts.current.get(proposal.id)?.flowDraft } }));
    if (result.draft && !document.querySelector(".email-workspace")) router.push(`/email?agentDraft=${proposal.id}`);
  }

  function continueParentWorkflow(childId: string) {
    const parent = Object.values(chats).flat().flatMap(message => message.actions ?? []).find(proposal => actionResults[proposal.id]?.awaitingAction?.id === childId);
    if (parent) setTimeout(() => void applyAction(parent, "resume", "manual"), 0);
  }

  function currentActionResult(id: string) {
    const result = actionResults[id];
    return result?.awaitingAction ? { ...result, awaitingResult: actionResults[result.awaitingAction.id] ?? result.awaitingResult } : result;
  }

  async function checkAction(proposal: AgentProposal) {
    const actionId = proposal.id;
    if (actionLock.current) return;
    actionLock.current = true;
    setApplying(actionId);
    try {
      const result = await recoverAgentAction(actionId);
      setActionResults(current => ({ ...current, [actionId]: result.status === "pending" && !result.workflow ? {} : result }));
      if (result.status === "completed") { openActionResult(proposal, result); continueParentWorkflow(actionId); }
    } finally { setApplying(null); actionLock.current = false; }
  }

  async function applyAction(proposal: AgentProposal, decision: "approve" | "decline" | "resume" = "approve", approval: "manual" | "auto" = "manual") {
    const actionId = proposal.id;
    if (actionLock.current || (actionResults[actionId]?.status && !(decision === "resume" && actionResults[actionId]?.canResume))) return false;
    actionLock.current = true;
    setApplying(actionId);
    const progress = actionWorkProgress(proposal.action);
    setActiveWork(decision === "decline" ? { ...progress, label: "Declining action…" } : progress);
    setWorkPage(pageLabel);
    setActionResults((current) => ({ ...current, [actionId]: {} }));
    try {
      const response = await fetch("/api/ai/assistant/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: actionId, decision, approval }),
      });
      let result = await response.json().catch(() => null);
      // An interrupted response may follow a committed write. Reconcile the
      // same stored action before showing a failure or attempting other work.
      if (!result || (result.status === "running" && !result.workflow) || (!result.status && (response.ok || response.status >= 500))) result = await recoverAgentAction(actionId);
      if (result?.status !== "completed" && result?.status !== "declined") {
        setActionResults((current) => ({ ...current, [actionId]: result?.status === "pending" && !result.workflow ? {} : { ...result, error: result?.error || (result?.workflow || result?.status === "running" ? undefined : "The action could not be confirmed. Check its saved result."), status: result?.status || "unknown" } }));
        if (result?.workflow && result.canResume && !result.awaitingAction && result.workflow.completed > (actionResults[actionId]?.workflow?.completed ?? -1)) setTimeout(() => void applyAction(proposal, "resume", "manual"), 0);
        router.refresh();
        return false;
      }
      setActionResults((current) => ({ ...current, [actionId]: result }));
      if (result.status === "declined") continueParentWorkflow(actionId);
      if (decision !== "decline") {
        openActionResult(proposal, result);
        continueParentWorkflow(actionId);
      }
      return true;
    } catch {
      const result = await recoverAgentAction(actionId);
      setActionResults(current => ({ ...current, [actionId]: result.status === "pending" && !result.workflow ? {} : result }));
      if (result.status === "completed") { openActionResult(proposal, result); continueParentWorkflow(actionId); }
      return result.status === "completed" || result.status === "declined";
    } finally {
      setApplying(null);
      actionLock.current = false;
    }
  }

  // Keep history hooks alive; presence unmounts visuals after the closing motion.
  const Container = fullPage ? "main" : AnimatedAiSidebar;
  const pageName = openingHistory || historyAccessLost ? undefined : history.conversation?.title;
  const pageWelcome = fullPage && !messages.length && !openingHistory && !busy && !history.error && !error;
  return <AnimatePresence>{open ? <Container key={presentation} id={fullPage ? "workspace-ai-content" : undefined} tabIndex={-1} data-ai-workspace data-ai-presentation={presentation} aria-label="NewAI workspace" className={fullPage ? "workspace-ai-page fixed inset-y-0 right-0 left-0 z-40 flex h-dvh min-h-0 flex-col overflow-hidden bg-background outline-none lg:left-[var(--workspace-sidebar-width)]" : "fixed inset-y-0 right-0 z-[60] flex h-dvh min-h-0 w-full flex-col overflow-hidden border-l bg-background lg:w-[var(--workspace-ai-width)]"}>
      {!fullPage ? <>
        <ColumnResizeHandle label="AI sidebar width" variable="--workspace-ai-preferred-width" container="[data-workspace-shell]" panel="[data-ai-workspace]" min={320} max={720} reverse className="ai-sidebar-resize" />
        <AiHistoryMenu key={history.scope} cache={historyCache.current} history={history} disabled={busy} onNew={newChat} onRetry={() => setError(null)} onClose={() => onOpenChange(false)} onSettings={() => router.push("/settings/ai")} />
      </> : null}
      <div className={fullPage ? "workspace-ai-page-layout" : "flex min-h-0 flex-1 flex-col"} data-ai-page-panel={fullPage ? visiblePagePanel ?? undefined : undefined} data-ai-has-files={fullPage && files.length ? true : undefined}>
        {fullPage ? <RecheckPageConversation recheckAccess={history.recheckAccess} /> : null}
        {fullPage ? <aside id={`${composerId}-history`} aria-label="Conversation history" className="workspace-ai-history min-h-0 min-w-0 overflow-hidden">
          <header className="workspace-ai-rail-header">
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Back to overview" title="Back to overview" onClick={closePage}><ArrowLeft aria-hidden="true" /></Button>
            <div className="flex min-w-0 flex-1 items-center gap-2"><AiIcon aria-hidden="true" className="size-5 shrink-0" /><span className="truncate text-[15px] font-semibold tracking-tight" data-no-translate>NewAI</span></div>
            <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="AI settings" title="AI settings" onClick={() => router.push("/settings/ai")}><Settings2 aria-hidden="true" /></Button>
          </header>
          <div className="min-h-0 flex-1">
            <AiHistoryMenu key={history.scope} cache={historyCache.current} history={history} disabled={busy} presentation="rail" onNew={newChat} onRetry={() => setError(null)} onSelect={() => { setPagePanel(null); pageToolbar.current?.focus(); }} />
          </div>
        </aside> : null}
        {fullPage ? <header ref={pageToolbar} tabIndex={-1} className="workspace-ai-page-header" aria-label={pageName || "AI conversation controls"}>
          <div className="flex min-w-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon-sm" className="workspace-ai-mobile-control" aria-label="Back to overview" title="Back to overview" onClick={closePage}><ArrowLeft aria-hidden="true" /></Button>
            <Button type="button" variant={visiblePagePanel === "history" ? "secondary" : "ghost"} size="icon-sm" className="workspace-ai-mobile-control" aria-label="Conversation history" aria-controls={`${composerId}-history`} aria-expanded={visiblePagePanel === "history"} title="Conversation history" onClick={() => setPagePanel(current => current === "history" ? null : "history")}><PanelLeft aria-hidden="true" /></Button>
            {pageName ? <h1 className="workspace-ai-thread-title truncate text-sm font-medium" title={pageName} data-no-translate>{pageName}</h1> : null}
          </div>
          <div className="workspace-ai-page-modes" role="group" aria-label="AI assistant mode">
            {(["chat", "agent"] as const).map(value => <button key={value} type="button" aria-pressed={activeMode === value} disabled={busy || openingHistory} onClick={() => { setPagePanel(null); changeMode(value); }}>
              {value === "chat" ? <AiIcon aria-hidden="true" className="size-4" /> : <AgentIcon aria-hidden="true" className="size-4" />}
              {value === "chat" ? "Chat" : "Agent"}
            </button>)}
          </div>
          <div className="flex min-w-0 items-center justify-end gap-1">
            {files.length ? <Button type="button" variant={visiblePagePanel === "files" ? "secondary" : "ghost"} size="icon-sm" className="workspace-ai-files-toggle" aria-label="Conversation files" aria-controls={`${composerId}-files`} aria-expanded={visiblePagePanel === "files"} title="Conversation files" onClick={() => setPagePanel(current => current === "files" ? null : "files")}><Files aria-hidden="true" /></Button> : null}
            <Button type="button" variant="ghost" size="icon-sm" className="workspace-ai-mobile-control" aria-label="AI settings" title="AI settings" onClick={() => router.push("/settings/ai")}><Settings2 aria-hidden="true" /></Button>
          </div>
        </header> : null}
        <div className={fullPage ? "workspace-ai-page-thread" : "flex min-h-0 flex-1 flex-col"} data-ai-empty={pageWelcome || undefined}>
        {fullPage && history.error ? <div className="shrink-0 px-5 py-2">
          <HistoryFailure message={history.error} signIn={history.errorStatus === 401} disabled={busy || loadingHistory} onRetry={() => { setError(null); history.retry(); }} />
          {history.errorStatus !== 401 ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={newChat}>Start a new conversation</Button> : null}
        </div> : null}
        {pageWelcome ? <h1 className="workspace-ai-welcome-title">{activeMode === "agent" ? "What should the agent handle?" : "What are you working on?"}</h1> : <div className="relative isolate min-h-0 flex-1">
          {presentation === "sidebar" ? <div className="workspace-ai-mode-tabs absolute top-2 left-1/2 z-10 inline-flex -translate-x-1/2 gap-0.5 rounded-lg bg-muted/85 p-0.5" role="tablist" aria-label="AI mode">
            {(["chat", "agent"] as const).map((value) => <button key={value} type="button" role="tab" aria-selected={activeMode === value} disabled={busy} onClick={() => changeMode(value)} className={`flex min-h-8 items-center gap-2 rounded-md px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${activeMode === value ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}>
              {value === "chat" ? <AiIcon aria-hidden="true" className="size-4" /> : <AgentIcon aria-hidden="true" className="size-5" />}{value === "chat" ? "Chat" : "Agent"}
            </button>)}
          </div> : null}
        <div ref={log} role="log" aria-live="polite" aria-busy={busy || openingHistory} className={`relative h-full min-h-0 overflow-y-auto overscroll-y-contain px-5 pb-6 ${fullPage ? "workspace-ai-page-log pt-6" : "pt-16"}`}>
          {fullPage && !openingHistory && !historyAccessLost && (history.hasMore || history.conversation?.summary) ? <AiHistoryThreadTools history={history} disabled={busy || loadingHistory} /> : null}
          {openingHistory ? <p role="status" className="text-sm text-muted-foreground">Loading conversation…</p> : fullPage && (historyAccessLost || !messages.length) ? null : !messages.length ? activeMode === "agent" ? <div className="flex min-h-full flex-col items-center justify-center py-4 text-center">
            <div className="w-full max-w-sm"><OrbitingCirclesGlobe active={open} /></div>
            <h2 className="mt-5 text-lg font-semibold tracking-tight text-balance">What should I take care of?</h2>
            <p className="mt-2 max-w-xs text-sm leading-6 text-pretty text-muted-foreground">Create invoices, draft emails, and update customers.</p>
          </div> : <div className="relative flex min-h-full flex-col items-center justify-center overflow-hidden rounded-3xl py-8 before:pointer-events-none before:absolute before:inset-x-8 before:top-[18%] before:h-56 before:rounded-full before:bg-ai-accent/5 before:blur-3xl">
            <div className="mx-auto flex w-full max-w-sm flex-col items-center text-center">
              <motion.div animate={{ y: [0, -5, 0] }} transition={{ duration: 3, ease: "easeInOut", repeat: Infinity }} className="relative z-10 mb-5 flex items-center justify-center"><AiIcon className="size-12" /></motion.div>
              <h2 className="relative z-10 text-lg font-semibold tracking-tight text-balance">What would you like to know?</h2>
              <p className="relative z-10 mt-2 max-w-xs text-pretty text-sm leading-6 text-muted-foreground">{`Ask about ${pageLabel}, find patterns, or get a concise recommendation.`}</p>
            </div>
            <div role="group" aria-label="Suggested questions" className="relative z-10 mx-auto mt-6 flex w-full max-w-sm flex-wrap justify-center gap-2">
              {chatStarters.map(({ label, prompt, icon: Icon, tone }) => <button key={label} type="button" disabled={busy || loadingHistory} onClick={() => void send(t(prompt))} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-muted/80 px-2.5 py-1.5 text-xs font-medium leading-4 transition-colors hover:bg-ai-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"><Icon aria-hidden="true" className={`size-3.5 shrink-0 ${tone}`} /><span>{label}</span></button>)}
              <DropdownMenu>
                <DropdownMenuTrigger disabled={busy} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-muted/80 px-2.5 py-1.5 text-xs font-medium leading-4 hover:bg-ai-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50" aria-label="More suggested questions"><AiIcon aria-hidden="true" className="size-3.5 text-ai-foreground" /><span>More</span></DropdownMenuTrigger>
                <DropdownMenuContent side="bottom" align="end" positionerClassName="z-[70]" className="w-56">
                  {moreChatStarters.map(({ label, prompt, icon: Icon }) => <DropdownMenuItem key={label} disabled={busy || loadingHistory} onClick={() => void send(t(prompt))}><Icon aria-hidden="true" className="size-4 text-ai-foreground" />{label}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {activeMode === "chat" ? <motion.button type="button" aria-label="Focus the AI message box" onClick={() => input.current?.focus()} animate={{ y: [0, 5, 0], opacity: [0.45, 1, 0.45] }} transition={{ duration: 1.8, ease: "easeInOut", repeat: Infinity }} className="mt-7 grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"><ChevronDown className="size-5" /></motion.button> : null}
          </div> : <div className="space-y-5">{messages.map((message, index) => {
            const request = messages[index - 1];
            const canOpenInAgent = message.role === "assistant" && request?.role === "user" && activeMode === "chat" && !restoredElsewhere && !message.agentHandoffBlocked;
            const prepareCustomer = canOpenInAgent && isCustomerCreationRequest(request.content);
            const openInvoice = canOpenInAgent && !prepareCustomer && isInvoiceCreationRequest(request.content);
            return <div key={message.id} data-ai-file-message={fullPage && message.role === "user" ? message.id : undefined} tabIndex={fullPage && message.role === "user" ? -1 : undefined} className={message.role === "user" ? "ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-muted px-4 py-3" : "group max-w-full"}>
            {message.role === "user" ? <><AiImagePreviews images={message.images} files={message.files} />{message.attachmentNames?.length ? <p className="mb-2 text-xs text-muted-foreground">Attached: {message.attachmentNames.join(", ")}. Files are not retained; reattach to inspect them again.</p> : null}<p data-no-translate className="whitespace-pre-wrap text-sm leading-6">{message.content}</p></> : <>
              <ThinkingState working={false} writing={animation?.id === message.id} durationMs={message.durationMs} scope={t(pageLabel)} steps={message.activity} activity={message.work} className="mb-2" />
              {message.clarification ? <AiClarification question={message.clarification.question} disabled={busy || loadingHistory} onAnswer={index === messages.length - 1 ? value => void send(value, message.id) : undefined} /> : <StreamingText key={`${message.id}-${animation?.id === message.id ? animation.run : 0}`} text={message.content} onFollowUp={value => void send(value)} followUpsDisabled={busy || loadingHistory || attachments.processing} sources={message.research?.sources} animate={animation?.id === message.id} onProgress={() => { const viewport = log.current; if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120) viewport.scrollTop = viewport.scrollHeight; }} onComplete={() => setAnimation((current) => current?.id === message.id ? null : current)} />}
              <CustomerResearchSources research={message.research} />
              <AiResponsePresentation presentation={message.presentation} legacyText={message.content} />
              {prepareCustomer || openInvoice ? <Button type="button" variant="outline" size="sm" className="mt-3" disabled={busy || loadingHistory} onClick={() => openInAgent(request, prepareCustomer)}><AgentIcon className="size-5" />{prepareCustomer ? t("Prepare in Agent") : language === "zh-CN" ? "转到 Agent" : "Open in Agent"}</Button> : null}
              {animation?.id === message.id ? <Button type="button" variant="ghost" size="xs" className="mt-2" onClick={() => setAnimation(null)}>Show full reply</Button> : <>
              <div className="mt-2 flex gap-1">{!message.clarification ? <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" disabled={busy} onClick={() => setAnimation({ id: message.id, run: performance.now() })}><RotateCcw />Replay</Button> : null}<Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={() => void copy(message)}><Copy />{copiedId === message.id ? "Copied" : "Copy"}</Button></div>
              </>}
              {message.actions?.length ? <div className="mt-4 space-y-3">{message.actions.map((proposal) => <AgentActionCard key={proposal.id} proposal={proposal} result={currentActionResult(proposal.id)} executing={applying === proposal.id} progress={applying === proposal.id ? activeWork ?? undefined : undefined} disabled={pending || Boolean(applying)} onApprove={() => void applyAction(proposal)} onDecline={() => void applyAction(proposal, "decline")} onCheck={() => void checkAction(proposal)} onResume={() => void applyAction(proposal, "resume")} onChildApprove={child => void applyAction(child)} onChildDecline={child => void applyAction(child, "decline")} onChildCheck={child => void checkAction(child)} onChildResume={child => void applyAction(child, "resume")} />)}</div> : null}
            </>}
          </div>;
          })}</div>}
          {(pending || error) && requestActivity?.chatKey === chatKey ? <div className="mt-5"><ThinkingState key={messages.at(-1)?.id} working={pending} failed={!pending && Boolean(error)} errorMessage={error ?? undefined} scope={t(workPage || pageLabel)} steps={requestActivity.steps} activity={activeMode === "agent" ? activeWork ?? undefined : undefined} /></div> : null}
          {reconnecting ? <p role="status" className="mt-3 text-sm text-muted-foreground">Reconnecting to your workspace… Your request will continue automatically.</p> : null}
          {pending && activeResearch?.chatKey === chatKey ? <ResearchSearching progress={activeResearch.progress} /> : null}
          {error && error !== history.error ? <NotificationToast>{error}</NotificationToast> : null}
          {sessionProblem && error ? <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{sessionProblem.inline ? t("Your answer is preserved in the question above.") : t("Your prompt is preserved in the message box.")}</p>{sessionProblem.status === 401 ? <a className="text-xs font-medium text-ai-foreground underline" href={`/login?next=${encodeURIComponent(pathname)}`} target="_blank" rel="noopener noreferrer">Sign in to continue</a> : null}{!sessionProblem.inline ? <Button type="button" variant="outline" size="sm" disabled={busy || loadingHistory} onClick={() => void send()}>Retry request</Button> : null}</div> : null}
        </div>
        </div>}

        <div className={fullPage ? "workspace-ai-page-input" : "shrink-0 bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"}>
          {activeMode === "agent" && applying && activeWork ? <div className="mb-3 rounded-xl border border-ai-border bg-ai-soft px-3 py-2"><ThinkingState key={applying} working scope={t(workPage)} activity={activeWork} /></div> : null}
          {presentation === "sidebar" ? <div className="mb-2.5 flex min-h-7 min-w-0 items-center justify-between gap-3 px-1">
            <div id={`${composerId}-context`} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <AgentWorkIcon area={pageWorkArea(pageLabel)} className="size-3.5 shrink-0" />
              <span className="truncate font-medium">{pageLabel}</span>
            </div>
          </div> : null}
          {fullPage ? <HomeAiInput compact id={composerId} inputRef={input} mode={activeMode} onModeChange={changeMode} value={question} onChange={setQuestion} onSend={value => void send(value)} busy={busy || Boolean(queuedLaunch)} canSend={!busy && !loadingHistory && !attachments.processing && Boolean(question.trim() || (attachments.images.length + (attachments.files?.length ?? 0)))} canStop={!applying && (pending || Boolean(animation))} onStop={() => { abort.current?.abort(); setAnimation(null); }} onPaste={busy ? undefined : attachments.onPaste} leadingTools={<AiImagePicker attachments={attachments} disabled={busy} />} tools={<>{activeMode === "agent" ? <AgentApprovalMenu value={approvalMode} onChange={setApprovalMode} disabled={busy} iconOnly /> : null}<WebSearchOption enabled={webSearch} onChange={setWebSearch} disabled={busy} /></>}>
            <AiImagePreviews images={attachments.images} files={attachments.files} onRemove={attachments.remove} disabled={busy || attachments.processing} /><AiImageFeedback attachments={attachments} />
          </HomeAiInput> : activeMode === "agent" ? <AiMascotInput key={`${chatKey}:${open}`} id={composerId} value={question} onChange={setQuestion} onSend={() => void send()} onCancel={() => { abort.current?.abort(); setAnimation(null); }} inputRef={input} attachments={attachments} webSearch={webSearch} onWebSearchChange={setWebSearch} busy={busy} loadingHistory={loadingHistory} canStop={!applying && (pending || Boolean(animation))} active={open} language={language} label="Instructions for the NewAI agent" placeholder="Tell the agent what to do…">
            <AgentApprovalMenu value={approvalMode} onChange={setApprovalMode} disabled={busy} iconOnly />
          </AiMascotInput> : <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="ai-composer min-w-0 rounded-2xl border border-border/80 bg-card p-3 shadow-[0_2px_8px_rgba(15,23,42,.03)] transition-[border-color,box-shadow] focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/10 motion-reduce:transition-none">
            <label htmlFor={composerId} className="sr-only">Message NewAI</label>
            <AiImagePreviews images={attachments.images} files={attachments.files} onRemove={attachments.remove} disabled={busy || attachments.processing} /><AiImageFeedback attachments={attachments} />
            <textarea ref={input} id={composerId} aria-describedby={`${composerId}-context ${composerId}-hint`} value={question} onPaste={busy ? undefined : attachments.onPaste} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} placeholder={`Ask about ${pageLabel}…`} disabled={busy} rows={2} maxLength={6_000} className="block max-h-40 min-h-20 w-full resize-none overflow-y-auto bg-transparent px-1 pt-1 pb-3 text-base leading-6 outline-none [field-sizing:content] placeholder:text-muted-foreground/80 disabled:opacity-60 sm:text-sm" />
            <div className="ai-composer-toolbar justify-between">
              <div className="ai-composer-optional-actions [&>button]:min-h-9 [&>button]:rounded-lg [&>button]:px-2 [&>button:not([aria-pressed=true])]:border-transparent [&>button:not([aria-pressed=true])]:bg-transparent [&>button:not([aria-pressed=true]):hover]:bg-muted [&>button]:focus-visible:outline-2 [&>button]:focus-visible:outline-offset-2 [&>button]:focus-visible:outline-ring">
                <AiImagePicker attachments={attachments} disabled={busy} />
                <WebSearchOption enabled={webSearch} onChange={setWebSearch} disabled={busy} />
              </div>
              <Button type="submit" size="icon" className="size-9 shrink-0 rounded-xl bg-foreground text-background shadow-none hover:bg-foreground/85 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-60" disabled={busy || loadingHistory || attachments.processing || (!question.trim() && !(attachments.images.length + (attachments.files?.length ?? 0)))} aria-label="Send to NewAI" title="Send message (Enter)"><ArrowUp aria-hidden="true" className="size-4" /></Button>
            </div>
          </form>}
          {presentation === "sidebar" ? <p id={`${composerId}-hint`} className="sr-only">Enter to send · Shift + Enter for a new line</p> : null}
        </div>
        {pageWelcome ? <div role="group" aria-label="Suggested prompts" className="workspace-ai-welcome-prompts">
          {activeMode === "chat" ? pageChatStarters.map(({ label, prompt, icon: Icon }) => <button key={label} type="button" disabled={loadingHistory} onClick={() => void send(t(prompt))}><Icon aria-hidden="true" className="size-4" />{label}</button>) : pageAgentStarters.map(({ id, label, prompt, icon }) => <button key={id} type="button" disabled={loadingHistory} onClick={() => void send(t(prompt))}><HomePromptIcon name={icon} size={16} />{label}</button>)}
        </div> : null}
        </div>
        {fullPage && files.length ? <aside id={`${composerId}-files`} aria-labelledby={`${composerId}-files-title`} className="workspace-ai-files min-h-0 min-w-0 flex-col overflow-hidden">
          <header className="flex shrink-0 items-center gap-2 px-4 pt-4 pb-3">
            <Files aria-hidden="true" className="size-4 text-muted-foreground" />
            <h2 id={`${composerId}-files-title`} className="text-sm font-semibold tracking-tight">Conversation files</h2>
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{files.length}</span>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
            <AiConversationFiles files={files} onSelectMessage={messageId => void showFileMessage(messageId)} disabled={busy || loadingHistory} />
            {loadingHistory && !openingHistory ? <p role="status" className="px-1 pt-3 text-xs text-muted-foreground">Loading earlier messages…</p> : null}
          </div>
        </aside> : null}
      </div>
  </Container> : null}</AnimatePresence>;
}
