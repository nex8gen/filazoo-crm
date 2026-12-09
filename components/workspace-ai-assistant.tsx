"use client";
import { NotificationToast } from "@/components/ui/notification-toast";


import "./workspace-ai-assistant.css";

import { useLanguage } from "@/components/language-provider";

import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type FocusEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { toast } from "sonner";
import { AppWindow, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, ChartNoAxesCombined, ChevronDown, Copy, FileText, Files, FolderOpen, Lightbulb, ListChecks, Map as MapIcon, PanelLeft, PenLine, Pencil, RotateCcw, Search, Settings2, Square, TriangleAlert, Users } from "lucide-react";
import { AiIcon } from "@/components/ai-icon";
import { AgentIcon } from "@/components/agent-icon";
import { AiPartner, type AiPartnerState } from "@/components/ai-partner";
import { ColumnResizeHandle } from "@/components/column-resize-handle";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StreamingText, ThinkingState } from "@/components/ui/ai-agent-response";
import { AiFailure } from "@/components/ui/ai-failure";
import { AiReplyFiles, getReplyPdfPreview, type InlineReplyFiles } from "@/components/ui/ai-reply-files";
import { AiReplyPdfPane, type ReplyPdfTab } from "@/components/ui/ai-reply-pdf-pane";
import { FileEditorButton } from "@/components/ui/file-editor";
import { editableFileFormat } from "@/lib/file-editor";
import { AiResponsePresentation } from "@/components/ui/ai-response-presentation";
import { parseReplyFiles, type ReplyFiles } from "@/lib/ai/reply-files";
import { parseResponsePresentation, type ResponsePresentation } from "@/lib/ai/response-presentation";
import { AiMascotInput } from "@/components/ui/ai-mascot-input";
import { AgentActionCard } from "@/components/agent-action-card";
import type { AgentActionResult, AgentProposal } from "@/lib/ai/agent-actions";
import { recoverAgentAction } from "@/lib/ai/action-recovery";
import { actionWorkProgress, pageWorkArea, requestedWorkProgress, type AgentWorkProgress } from "@/lib/ai/agent-progress";
import { aiPartnerActivity } from "@/lib/ai/partner-state";
import { aiPartnerNames, getAiPartnerName } from "@/lib/ai/partner-names";
import { AgentWorkIcon } from "@/components/agent-work-icon";
import { AgentApprovalMenu } from "@/components/agent-approval-menu";
import { CustomerResearchSources, ResearchSearching, WebSearchOption, type ResearchResult } from "@/components/ui/customer-research";
import { AiAttachmentToolPanel, AiImageFeedback, AiImageModeChip, AiImagePicker, AiImagePreviews, useAiImageAttachments, type AiAttachmentTool } from "@/components/ui/ai-image-attachments";
import { AiGeneratedImageResult, useAiImageGeneration } from "@/components/ui/ai-image-generation";
import { MAX_CHAT_ATTACHMENTS, chatImageLimitError, type ChatImage, type ChatFile } from "@/lib/ai/image-input";
import { MAX_IMAGE_PROMPT_LENGTH } from "@/lib/ai/image-generation";
import { assistantRecordScope, readAssistantPageContext } from "@/lib/ai/page-context";
import { conversationScope, savedPageContext, stoppedChatTurnMessage, type Conversation, type HistoryDetail, type HistoryMessage, type HistoryReference } from "@/lib/ai/chat-history";
import { useAiConversation } from "@/components/use-ai-conversation";
import { AiHistoryMenu, AiHistoryThreadTools, HistoryFailure } from "@/components/ai-history-menu";
import { AiConversationFiles, conversationFiles } from "@/components/ai-conversation-files";
import { AiProjectPicker } from "@/components/ui/ai-project-picker";
import { AiProjectRail } from "@/components/ui/ai-project-rail";
import { AiProjectSettings } from "@/components/ui/ai-project-settings";
import { useAiProjects } from "@/components/use-ai-projects";
import type { AiProject } from "@/lib/ai/projects";
import { HomeAiInput } from "@/components/home-ai-composer";
import { HomePromptIcon } from "@/components/home-prompt-icon";
import { homePrompts } from "@/lib/home-prompts";
import { createHistoryListCache, type HistoryListCache } from "@/lib/ai/history-list-cache";
import { isCustomerCreationRequest, isInvoiceCreationRequest } from "@/lib/ai/assistant-intent";
import { webSearchForRequest, type WebSearchPreference } from "@/lib/ai/research-request";
import { backgroundTurnRequestHeader, readResearchResponse, ResearchResponseError, researchStreamType, type ResearchProgress, type AssistantActivity } from "@/lib/ai/research-progress";
import { fetchWithSessionRecovery, AssistantSessionError } from "@/lib/ai/session-recovery-fetch";
import { isWorkspaceSessionRetry } from "@/lib/workspace-session-response";
import { notifyAiCreditsChanged } from "@/lib/billing/credit-events";
import { createAiFailureDiagnostic, readAiFailureDiagnostic, type AiFailureDiagnostic } from "@/lib/ai/failure";

type Mode = "chat" | "agent";
type ComposerTool = AiAttachmentTool | "projects" | "create-project";
type ComposerPanel = { chatKey: string } & ({ tool: ComposerTool } | { tool: "project-settings"; project: AiProject });
type PdfPreviewState = { chatKey: string; scope: string; tabs: ReplyPdfTab[]; activeTabId: string; trigger?: HTMLButtonElement };

function attachedPdfTab(messageId: string, file: ChatFile, index: number): ReplyPdfTab | undefined {
  if (editableFileFormat(file.name, file.mediaType) !== "pdf") return;
  const inlineFile = file.dataUrl.slice(file.dataUrl.indexOf(",") + 1);
  if (inlineFile) return { id: `${messageId}-attachment-${index}`, pdf: { title: file.name.replace(/\.pdf$/i, ""), name: file.name, inlineFile } };
}
export type WorkspaceAiLaunchRequest = { id: number; mode: Mode; prompt?: string; submit?: boolean; pathname?: string };
type QueuedAiRequest = Pick<WorkspaceAiLaunchRequest, "mode" | "prompt" | "pathname">;
type Message = { id: string; role: "user" | "assistant"; content: string; images?: ChatImage[]; files?: ChatFile[]; attachmentNames?: string[]; actions?: AgentProposal[]; durationMs?: number; activity?: AssistantActivity[]; work?: AgentWorkProgress; research?: ResearchResult; presentation?: ResponsePresentation; replyFiles?: ReplyFiles; inlineReplyFiles?: InlineReplyFiles; clarification?: HistoryMessage["clarification"]; agentHandoffBlocked?: HistoryMessage["agentHandoffBlocked"] };
type AssistantReply = { output: string; error?: string; actions?: AgentProposal[]; activity?: AssistantActivity[]; research?: ResearchResult; presentation?: ResponsePresentation; replyFiles?: unknown; inlineReplyFiles?: InlineReplyFiles; clarification?: HistoryMessage["clarification"]; agentHandoffBlocked?: HistoryMessage["agentHandoffBlocked"]; history?: Parameters<ReturnType<typeof useAiConversation>["accept"]>[0] };
type AssistantRequestFailure = { diagnostic: AiFailureDiagnostic; retry: boolean; inline: boolean; recoveryNote?: string; draft?: Message };
type AssistantRequestView = {
  pending: boolean;
  clarificationId?: string;
  pageLabel: string;
  steps: AssistantActivity[];
  work?: AgentWorkProgress;
  research?: { progress?: ResearchProgress };
  reconnecting?: boolean;
  failure?: AssistantRequestFailure;
};
type AssistantTurn = { controller: AbortController; reference?: HistoryReference; accepted?: boolean; stopRequested?: boolean; cancelling?: boolean; stopped?: boolean };
const savedChatKey = (id: string) => `saved:${id}`;

const historyRecoveryNotes = new Set([
  "Wait for saved history to load.",
  "This conversation was deleted after 7 days. Start a new conversation.",
  "Restore this archived conversation from History before continuing.",
  "A saved request is still processing. Reopen this conversation from History to check its reply.",
]);

function assistantRequestDiagnostic(reason: unknown, openingHistory: boolean, responseStatus?: number) {
  const status = reason && typeof reason === "object" && "status" in reason && typeof reason.status === "number" ? reason.status : responseStatus;
  const body = reason instanceof ResearchResponseError ? reason.body : undefined;
  const reported = readAiFailureDiagnostic(body && typeof body === "object" && "diagnostic" in body ? body.diagnostic : undefined);
  if (reported) return reported;
  if (status === 401) return createAiFailureDiagnostic("sign_in");
  if (reason instanceof AssistantSessionError || (status !== undefined && isWorkspaceSessionRetry({ status }, body))) return createAiFailureDiagnostic("session_unavailable");
  if (status === 403) return createAiFailureDiagnostic("access_denied");
  if (status === 404) return createAiFailureDiagnostic("context_unavailable");
  if (openingHistory || status === 409) return createAiFailureDiagnostic("session_unavailable");
  if (status === 400 || status === 413 || status === 422) return createAiFailureDiagnostic("invalid_input");
  if (status === 429) return createAiFailureDiagnostic("rate_limited");
  if (status === 504 || (reason instanceof Error && reason.name === "TimeoutError")) return createAiFailureDiagnostic("timeout");
  if (status && status >= 500) return createAiFailureDiagnostic("provider_unavailable");
  return createAiFailureDiagnostic(reason instanceof ResearchResponseError ? "incomplete_output" : "network");
}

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

function AnimatedAiPage(props: ComponentProps<typeof motion.main>) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  return <motion.main {...props} inert={!present} aria-hidden={!present || undefined}
    initial={reducedMotion ? false : { y: "100%" }}
    animate={{ y: 0, transition: { duration: reducedMotion ? 0 : 0.36, ease: [0.22, 1, 0.36, 1] } }}
    exit={{ y: reducedMotion ? 0 : "100%", transition: { duration: reducedMotion ? 0 : 0.28, ease: [0.4, 0, 1, 1] } }} />;
}

function RecheckPageConversation({ recheckAccess }: { recheckAccess: () => void }) {
  const check = useEffectEvent(recheckAccess);
  useLayoutEffect(() => { check(); }, []);
  return null;
}

function AiClarification({ question, options = [], onAnswer, disabled }: {
  question: string; options?: string[]; onAnswer: (value: string) => void; disabled: boolean;
}) {
  const { t } = useLanguage();
  const [answer, setAnswer] = useState("");
  const [showCustom, setShowCustom] = useState(!options.length);
  const customInput = useRef<HTMLTextAreaElement>(null);
  const questionId = useId();
  const content = answer.trim();

  const submit = () => { if (!disabled && content) onAnswer(content); };

  return <form aria-labelledby={questionId} className="workspace-ai-clarification grid gap-3 rounded-xl border border-border bg-card p-3 sm:p-4" onSubmit={event => { event.preventDefault(); submit(); }}>
    <p id={questionId} data-no-translate className="whitespace-pre-wrap text-sm leading-6 font-medium [overflow-wrap:anywhere]">{question}</p>
    {options.length ? <div className="flex flex-wrap gap-2">
      {options.map(option => <Button key={option} type="button" variant="outline" size="sm" disabled={disabled}
        className="h-auto min-h-9 max-w-full justify-between py-1.5 text-left whitespace-normal" onClick={() => { setAnswer(option); setShowCustom(true); onAnswer(option); }}>
        <span data-no-translate className="min-w-0 [overflow-wrap:anywhere]">{option}</span><ArrowRight aria-hidden="true" className="text-muted-foreground" />
      </Button>)}
    </div> : null}
    {showCustom ? <>
      <textarea ref={customInput} aria-labelledby={questionId} value={answer} onChange={event => setAnswer(event.target.value)} disabled={disabled} rows={2} maxLength={6_000} required
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }}
        placeholder={t("Type your answer…")} className="block max-h-40 min-h-16 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60 sm:text-sm" />
      <Button type="submit" size="sm" className="justify-self-end" disabled={disabled || !content}>
        <ArrowUp aria-hidden="true" />{t("Send answer")}
      </Button>
    </> : <Button type="button" variant="ghost" size="xs" className="justify-self-start text-muted-foreground" disabled={disabled}
      onClick={() => { setShowCustom(true); requestAnimationFrame(() => customInput.current?.focus()); }}>{t("Type your own answer")}</Button>}
  </form>;
}

type WorkspaceAiAssistantProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  launchRequest?: WorkspaceAiLaunchRequest;
  presentation?: "sidebar" | "page";
  homeComposerTarget?: HTMLElement | null;
  onHomeModeChange?: (mode: Mode) => void;
  onHomePartnerStateChange?: (state: AiPartnerState) => void;
};

export function WorkspaceAiAssistant({ open, onOpenChange, launchRequest, presentation = "sidebar", homeComposerTarget, onHomeModeChange, onHomePartnerStateChange }: WorkspaceAiAssistantProps) {
  const { language, t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const fullPage = presentation === "page";
  const [pagePanel, setPagePanel] = useState<"history" | "files" | null>(null);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const hideHistoryButton = useRef<HTMLButtonElement>(null);
  const [pdfPreview, setPdfPreview] = useState<PdfPreviewState | null>(null);
  const [composerPanel, setComposerPanel] = useState<ComposerPanel | null>(null);
  const [imageModeKey, setImageModeKey] = useState<string | null>(null);
  const [selectedProject, setSelectedProject] = useState<AiProject | null>(null);
  const activeProject = fullPage && pathname === "/" ? selectedProject : null;
  const [fileJump, setFileJump] = useState<{ messageId: string } | null>(null);
  const pageLabel = useMemo(() => pageNames.find(([pattern]) => pattern.test(pathname))?.[1] ?? "Workspace", [pathname]);
  const [mode, setMode] = useState<Mode>(launchRequest?.mode ?? "chat");
  const handledLaunch = useRef(launchRequest?.id);
  const [recordScope, setRecordScope] = useState("");
  const [historyContext, setHistoryContext] = useState<{ pathname: string; context: ReturnType<typeof savedPageContext> }>({ pathname: "", context: {} });
  const [approvalMode, setApprovalMode] = useState<"ask" | "auto">("ask");
  const [question, setQuestion] = useState(launchRequest?.prompt ?? "");
  const [draftFocus, setDraftFocus] = useState<"assistant" | "overview" | null>(null);
  const [engagedDraft, setEngagedDraft] = useState<"assistant" | "overview" | null>(null);
  const [queuedLaunch, setQueuedLaunch] = useState<QueuedAiRequest | null>(launchRequest?.submit ? launchRequest : null);
  const submittedLaunch = useRef<QueuedAiRequest | null>(null);
  const attachments = useAiImageAttachments();
  const [webSearchPreference, setWebSearchPreference] = useState<WebSearchPreference>("auto");
  const webSearch = webSearchForRequest(webSearchPreference, question);
  const setWebSearch = (enabled: boolean) => setWebSearchPreference(enabled ? "on" : "off");
  const [chats, setChats] = useState<Record<string, Message[]>>({});
  const [draftVersions, setDraftVersions] = useState<Record<string, number>>({});
  const [conversationKeys, setConversationKeys] = useState<Record<string, string>>({});
  const [requestViews, setRequestViews] = useState<Record<string, AssistantRequestView>>({});
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionAttempt, setActionAttempt] = useState<{ id: string; chatKey: string; messageId?: string; running: boolean } | null>(null);
  const [actionResults, setActionResults] = useState<Record<string, AgentActionResult>>({});
  const [activeWork, setActiveWork] = useState<AgentWorkProgress | null>(null);
  const [workPage, setWorkPage] = useState(pageLabel);
  const actionLock = useRef<PromiseWithResolvers<void> | null>(null);
  const proposalContexts = useRef(new Map<string, ReturnType<typeof readAssistantPageContext>>());
  const [animation, setAnimation] = useState<{ id: string; run: number } | null>(null);
  const [freshReply, setFreshReply] = useState<{ chatKey: string; id: string } | null>(null);
  const liveTurns = useRef(new Map<string, AssistantTurn>());
  const autoApprovals = useRef(Promise.resolve());
  const log = useRef<HTMLDivElement>(null);
  const historyScroll = useRef<{ chatKey: string; height: number; top: number } | null>(null);
  const clarificationDock = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const homeInput = useRef<HTMLTextAreaElement>(null);
  const visibleInput = open ? input : homeInput;
  const pageToolbar = useRef<HTMLElement>(null);
  const composerId = useId();
  const historyCache = useRef<HistoryListCache | null>(null);
  if (!historyCache.current) historyCache.current = createHistoryListCache();
  useEffect(() => () => historyCache.current?.dispose(), []);
  const recordChatKey = `${pathname}:${recordScope}`;
  const projectChatKey = activeProject ? `${recordChatKey}:project:${activeProject.id}` : recordChatKey;
  const modeKey = `${projectChatKey}:${mode}`;
  function updateRequest(key: string, patch: Partial<AssistantRequestView>) {
    setRequestViews(current => current[key] ? { ...current, [key]: { ...current[key], ...patch } } : current);
  }
  function clearRequest(key: string) {
    setRequestViews(current => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }
  function startDraft(...keys: string[]) {
    setDraftVersions(current => {
      const next = { ...current };
      for (const key of keys) next[key] = (current[key] ?? 0) + 1;
      return next;
    });
  }
  const rememberConversation = (conversation: Conversation, localPending?: boolean) => historyCache.current?.remember(conversation, localPending);
  function restoreHistory(targetMode: Mode, detail: HistoryDetail, prepend?: boolean, preserveDraft?: boolean) {
    const targetKey = conversationKeys[detail.conversation.id] ?? savedChatKey(detail.conversation.id);
    const localTurn = liveTurns.current.has(targetKey);
    const selected = targetMode === mode;
    if (selected && prepend && targetKey === visibleChatKey.current && log.current) historyScroll.current = { chatKey: targetKey, height: log.current.scrollHeight, top: log.current.scrollTop };
    if (!localTurn || prepend) {
      setChats((current) => ({ ...current, [targetKey]: prepend ? [...detail.messages as Message[], ...(current[targetKey] ?? [])] : detail.messages as Message[] }));
      if (preserveDraft && !prepend && !detail.conversation.pending) clearRequest(targetKey);
    }
    setActionResults((current) => ({ ...current, ...detail.actionResults }));
    if (selected && !prepend) {
      setActionAttempt(current => current?.running ? current : null);
      setFreshReply(null);
      setEngagedDraft(null);
      setAnimation(null); setError(null);
      if (!preserveDraft) {
        const draft = requestViews[targetKey]?.failure?.draft;
        setQuestion(draft?.content ?? "");
        attachments.clear();
        if (draft) { attachments.setImages(draft.images ?? []); attachments.setFiles(draft.files ?? []); }
      }
    }
  }
  // Start fresh; saved messages load only after a title is selected in History.
  const historyReady = historyContext.pathname === pathname;
  const browseAll = pathname === "/" && fullPage;
  const historyInput = { pathname, pageContext: historyContext.context, projectId: activeProject?.id };
  const chatHistory = useAiConversation({ mode: "chat", ...historyInput }, (detail, prepend, preserveDraft) => restoreHistory("chat", detail, prepend, preserveDraft), historyReady, browseAll, false, true, fullPage, rememberConversation);
  const agentHistory = useAiConversation({ mode: "agent", ...historyInput }, (detail, prepend, preserveDraft) => restoreHistory("agent", detail, prepend, preserveDraft), historyReady, browseAll, false, true, fullPage, rememberConversation);
  const history = mode === "agent" ? agentHistory : chatHistory;
  const conversationId = history.conversation?.id;
  const chatKey = conversationId ? conversationKeys[conversationId] ?? savedChatKey(conversationId) : `draft:${modeKey}:${draftVersions[modeKey] ?? 0}`;
  const imageGeneration = useAiImageGeneration(chatKey);
  const imageMode = imageModeKey === chatKey;
  const visibleChatKey = useRef(chatKey);
  const assistantVisible = useRef(open);
  const requestView = requestViews[chatKey];
  const failure = requestView?.failure;
  const pending = Boolean(requestView?.pending || history.conversation?.pending);
  const messages = useMemo(() => chats[chatKey] ?? [], [chatKey, chats]);
  // A reply animation from another conversation must not keep this composer busy.
  if (animation && !messages.some(message => message.id === animation.id)) setAnimation(null);
  const activeMode = history.conversation ? history.conversation.mode === "agent" ? "agent" : "chat" : mode;
  useLayoutEffect(() => {
    if (homeComposerTarget) onHomeModeChange?.(activeMode);
  }, [activeMode, homeComposerTarget, onHomeModeChange]);
  const agentMode = activeMode === "agent";
  const showAdvancedControls = !fullPage || agentMode;
  const runningActionId = actionAttempt?.running ? actionAttempt.id : null;
  const applying = actionAttempt?.chatKey === chatKey ? runningActionId : null;
  const restoredElsewhere = Boolean(history.conversation && conversationScope(history.conversation) !== history.scope);
  const busy = pending || Boolean(animation) || Boolean(applying);
  const loadingHistory = history.loading || historyContext.pathname !== pathname;
  const openingHistory = history.loading && Boolean(history.openingId);
  const historyAccessLost = history.accessUnverified || (Boolean(history.error) && (history.errorStatus === 401 || history.errorStatus === 403 || history.errorStatus === 404));
  const pdfPreviewClosed = pdfPreview && (!open || pdfPreview.chatKey !== chatKey || pdfPreview.scope !== history.scope || openingHistory || historyAccessLost);
  if (pdfPreviewClosed) setPdfPreview(null);
  const activePdfPreview = pdfPreviewClosed ? null : pdfPreview;
  const pdfPaneOpen = Boolean(activePdfPreview);
  const availablePdfFiles = useMemo(() => pdfPaneOpen ? messages.flatMap(message => {
    if (message.role === "user") return (message.files ?? []).flatMap((file, index) => attachedPdfTab(message.id, file, index) ?? []);
    const files = message.role === "assistant" && message.replyFiles ? parseReplyFiles(message.replyFiles) : undefined;
    const pdf = files && getReplyPdfPreview(files, conversationId, message.inlineReplyFiles);
    return pdf ? [{ id: message.id, pdf }] : [];
  }) : [], [pdfPaneOpen, messages, conversationId]);
  const showRequestStatus = !openingHistory && !historyAccessLost;
  const latestMessage = messages.at(-1);
  const clarification = latestMessage?.role === "assistant" ? latestMessage.clarification : undefined;
  const activeClarificationId = showRequestStatus && clarification ? latestMessage?.id : undefined;
  const submittedQuestion = messages.at(-2);
  // Keep the draft mounted during the request so Stop or a failed send restores it.
  const dockQuestion = activeClarificationId ? latestMessage : showRequestStatus && requestView?.pending && requestView.clarificationId === submittedQuestion?.id ? submittedQuestion : undefined;
  const isFreshReply = Boolean(open && showRequestStatus && freshReply?.chatKey === chatKey && freshReply.id === latestMessage?.id);
  if (freshReply && !isFreshReply) setFreshReply(null);
  const visibleAttempt = agentMode && showRequestStatus && actionAttempt?.chatKey === chatKey ? actionAttempt : null;
  const isAttemptedAction = (proposal: AgentProposal) => visibleAttempt?.id === proposal.id ||
    Boolean(visibleAttempt && actionResults[proposal.id]?.awaitingAction?.id === visibleAttempt.id);
  // An older card can drive the dock until the conversation receives a new message.
  const actionMessage = visibleAttempt && visibleAttempt.messageId === latestMessage?.id
    ? messages.findLast(message => message.actions?.some(isAttemptedAction)) ?? latestMessage
    : latestMessage;
  const draftSurface = open ? "assistant" : "overview";
  const { state: partnerState, label: partnerLabel } = aiPartnerActivity({
    role: activeMode,
    readyForDisplay: showRequestStatus,
    hasDraft: draftFocus === draftSurface && (Boolean(question.trim()) || engagedDraft === draftSurface),
    pending,
    reconnecting: requestView?.reconnecting,
    writing: Boolean(animation && latestMessage?.id === animation.id),
    needsClarification: Boolean(activeClarificationId),
    replyComplete: isFreshReply,
    failed: Boolean(failure || imageMode && imageGeneration.error),
    imageBusy: imageGeneration.busy,
    workLabel: applying ? activeWork?.label : undefined,
    researchPhase: requestView?.research?.progress?.phase,
    steps: requestView?.steps,
    actions: agentMode && showRequestStatus ? actionMessage?.actions?.map(proposal => ({ proposal, result: currentActionResult(proposal.id) })) : undefined,
  });
  useLayoutEffect(() => {
    if (homeComposerTarget) onHomePartnerStateChange?.(partnerState);
  }, [homeComposerTarget, onHomePartnerStateChange, partnerState]);
  const composerBusy = busy || imageGeneration.busy || Boolean(queuedLaunch);
  const currentComposerPanel = composerPanel?.chatKey === chatKey && !openingHistory && !historyAccessLost ? composerPanel : null;
  const activeComposerPanel = currentComposerPanel?.tool ?? null;
  const settingsProject = currentComposerPanel?.tool === "project-settings" ? currentComposerPanel.project : null;
  const projectControlsDisabled = composerBusy || openingHistory || historyAccessLost;
  const projectList = useAiProjects(browseAll && (open || activeComposerPanel === "projects"));
  const hasAttachments = Boolean(attachments.images.length + (attachments.files?.length ?? 0));
  const imagePromptTooLong = imageMode && question.trim().length > MAX_IMAGE_PROMPT_LENGTH;
  const canSendFromComposer = !composerBusy && !loadingHistory && !attachments.processing && (imageMode ? Boolean(question.trim()) && !imagePromptTooLong : Boolean(question.trim()) || hasAttachments);
  const canStopFromComposer = imageGeneration.busy || (!applying && (pending || Boolean(animation)));
  const files = useMemo(() => fullPage && agentMode && !openingHistory && !historyAccessLost && !history.error ? conversationFiles(messages, history.attachments) : [], [fullPage, agentMode, openingHistory, historyAccessLost, history.error, messages, history.attachments]);
  const visiblePagePanel = pagePanel === "files" && !files.length ? null : pagePanel;

  const selectLaunchMode = useEffectEvent((request: WorkspaceAiLaunchRequest) => {
    const { mode: value, prompt } = request;
    if (prompt !== undefined && value === activeMode && (restoredElsewhere || pending || applying)) newChat();
    changeMode(value);
    if (prompt !== undefined) {
      setImageModeKey(null);
      setComposerPanel(null);
      setQuestion(prompt);
      attachments.clear();
    }
    setQueuedLaunch(request.submit ? request : null);
    input.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!launchRequest || handledLaunch.current === launchRequest.id) return;
    handledLaunch.current = launchRequest.id;
    selectLaunchMode(launchRequest);
  }, [launchRequest]);

  const submitLaunch = useEffectEvent(() => {
    if (!queuedLaunch?.prompt || activeMode !== queuedLaunch.mode || submittedLaunch.current === queuedLaunch) return;
    submittedLaunch.current = queuedLaunch;
    setQueuedLaunch(null);
    void send(queuedLaunch.prompt);
  });
  useEffect(() => {
    const launchIsCurrent = queuedLaunch?.pathname ? queuedLaunch.pathname === pathname : presentation === "page";
    if (open && launchIsCurrent && queuedLaunch && !busy && !imageGeneration.busy && !loadingHistory && !attachments.processing) submitLaunch();
  }, [open, pathname, presentation, queuedLaunch, busy, imageGeneration.busy, loadingHistory, attachments.processing, activeMode]);
  useEffect(() => { if (open && presentation === "page") input.current?.focus({ preventScroll: true }); }, [open, presentation]);

  useLayoutEffect(() => { visibleChatKey.current = chatKey; assistantVisible.current = open; }, [chatKey, open]);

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

  useEffect(() => {
    const turns = liveTurns.current;
    return () => {
      assistantVisible.current = false;
      for (const turn of turns.values()) turn.controller.abort();
    };
  }, []);
  useEffect(() => {
    const savedPosition = historyScroll.current;
    if (savedPosition) {
      historyScroll.current = null;
      if (savedPosition.chatKey === chatKey && log.current) {
        log.current.scrollTop = savedPosition.top + log.current.scrollHeight - savedPosition.height;
        return;
      }
    }
    log.current?.scrollTo({ top: messages.length || pending || failure || animation || applying || imageGeneration.busy || imageGeneration.image || imageGeneration.error ? log.current.scrollHeight : 0, behavior: "smooth" });
  }, [chatKey, messages, pending, failure, animation, applying, open, imageGeneration.busy, imageGeneration.image, imageGeneration.error]);
  useEffect(() => {
    if (!fileJump || !log.current) return;
    const message = log.current.querySelector<HTMLElement>(`[data-ai-file-message="${CSS.escape(fileJump.messageId)}"]`);
    message?.focus({ preventScroll: true });
    message?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [fileJump]);
  useEffect(() => {
    if (!runningActionId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function readProgress() {
      let finished = false;
      try {
        const response = await fetch(`/api/ai/assistant/action?id=${encodeURIComponent(runningActionId!)}`, { signal: controller.signal, cache: "no-store" });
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
  }, [runningActionId]);
  useEffect(() => {
    const viewport = log.current;
    if (pending && viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 160) viewport.scrollTop = viewport.scrollHeight;
  }, [requestView?.steps, pending]);
  async function send(value = question, clarificationId?: string) {
    const content = value.trim();
    if (busy || loadingHistory || liveTurns.current.has(chatKey)) return;
    if (clarificationId && (!content || clarificationId !== activeClarificationId || composerBusy)) return;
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
    if (imageError) {
      setError(null);
      setRequestViews(current => ({ ...current, [requestChatKey]: { pending: false, pageLabel: requestPageLabel, steps: [], failure: { diagnostic: createAiFailureDiagnostic("invalid_input"), retry: false, inline: Boolean(clarificationId), recoveryNote: imageError } } }));
      return;
    }
    const turn: AssistantTurn = { controller: new AbortController() };
    const { signal } = turn.controller;
    liveTurns.current.set(requestChatKey, turn);
    setChats((current) => ({ ...current, [requestChatKey]: next }));
    setEngagedDraft(null);
    if (!clarificationId) {
      setQuestion("");
      attachments.clear();
    }
    setError(null);
    const work = activeMode === "agent" ? requestedWorkProgress(content, requestPageLabel) : undefined;
    setRequestViews(current => ({ ...current, [requestChatKey]: { pending: true, clarificationId, pageLabel: requestPageLabel, steps: [], work, research: requestWebSearch ? {} : undefined } }));
    let activity: AssistantActivity[] = [];
    const started = performance.now();
    let openingSavedRequest = true;
    let responseStatus: number | undefined;
    let uncertain = false;
    let failed = false;
    try {
      const reference = await history.ensure(userMessage.id, {
        signal,
        onConversation: conversation => setConversationKeys(current => (current[conversation.id] ?? savedChatKey(conversation.id)) === requestChatKey ? current : { ...current, [conversation.id]: requestChatKey }),
      });
      turn.reference = reference;
      if (signal.aborted) return;
      openingSavedRequest = false;
      const customerChat = history.conversation?.mode === "customer";
      const response = await fetchWithSessionRecovery(customerChat ? `/api/companies/${history.conversation!.pageContext!.companyId}/chat` : "/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: researchStreamType, [backgroundTurnRequestHeader]: "1" },
        body: JSON.stringify(customerChat ? {
          language, history: reference, webSearch: requestWebSearch,
          messages: [{ role: "user", content, images: sentImages, files: sentFiles }],
        } : {
          language,
          history: reference,
          webSearch: requestWebSearch,
          ...(clarificationId ? { answeringClarification: true } : {}),
          mode: activeMode === "agent" ? "work" : "analyze",
          approvalMode,
          completedActionIds: messages.flatMap((message) => message.actions ?? []).filter((proposal) => ["completed", "failed", "unknown"].includes(actionResults[proposal.id]?.status ?? "")).map((proposal) => proposal.id).slice(-20),
          pageContext,
          pathname: requestPathname,
          pageLabel: requestPageLabel,
          pageText: restoredElsewhere || requestPathname === "/lead-channel/ai-leads" ? "" : visiblePageText(),
          messages: [{ role: "user", content, images: sentImages, files: sentFiles }],
        }),
        signal,
      }, { fetcher: fetch, onRetry: () => updateRequest(requestChatKey, { reconnecting: true }) });
      responseStatus = response.status;
      updateRequest(requestChatKey, { reconnecting: false });
      const result = await readResearchResponse<AssistantReply>(response, progress => {
        if (!signal.aborted) updateRequest(requestChatKey, { research: { progress } });
      }, steps => {
        if (!signal.aborted) {
          activity = steps;
          updateRequest(requestChatKey, { steps });
          // Without saved history, Stop can still abort the foreground request.
          if (turn.stopRequested && !turn.accepted && !turn.cancelling) turn.controller.abort();
        }
      }, () => {
        turn.accepted = true;
        if (turn.stopRequested) void cancelTurn(requestChatKey, reference, turn);
      });
      if (signal.aborted) return;
      if (!response.ok || typeof result?.output !== "string") throw new ResearchResponseError(response.status, result);
      history.accept(result.history);
      const id = crypto.randomUUID();
      for (const proposal of (result.actions ?? []) as AgentProposal[]) proposalContexts.current.set(proposal.id, pageContext);
      const replyFiles = result.replyFiles ? parseReplyFiles(result.replyFiles) : undefined;
      setChats((current) => ({
        ...current,
        [requestChatKey]: [...(current[requestChatKey] ?? next), { id, role: "assistant", content: result.output, clarification: result.clarification, agentHandoffBlocked: result.agentHandoffBlocked, actions: result.actions, durationMs: performance.now() - started, work, activity: result.activity ?? activity, research: result.research, presentation: parseResponsePresentation(result.presentation), ...(replyFiles ? { replyFiles, ...(replyFiles.requestId ? {} : { inlineReplyFiles: result.inlineReplyFiles }) } : {}) }],
      }));
      if (assistantVisible.current && visibleChatKey.current === requestChatKey && !result.clarification) {
        setAnimation({ id, run: 1 });
        if (!result.error && result.output.trim()) setFreshReply({ chatKey: requestChatKey, id });
      }
      // Auto approval applies only to proposals created by this request. Changing
      // the selector never executes older proposals waiting for review.
      if (activeMode === "agent" && approvalMode === "auto") {
        const execute = async () => {
          for (const proposal of result.actions ?? []) {
            if (signal.aborted || turn.stopRequested || proposal.approvalMode !== "auto") break;
            if (!await applyAction(proposal, "approve", "auto", { key: requestChatKey, stopped: () => signal.aborted || Boolean(turn.stopRequested) })) break;
          }
        };
        autoApprovals.current = autoApprovals.current.then(execute, execute);
        await autoApprovals.current;
      }
    } catch (reason) {
      if (reason instanceof ResearchResponseError && reason.status === 409 && reason.message === stoppedChatTurnMessage) {
        turn.stopped = true;
        turn.controller.abort();
        return;
      }
      if (!signal.aborted) {
        failed = true;
        const diagnostic = assistantRequestDiagnostic(reason, openingSavedRequest, responseStatus);
        const recoveryNote = openingSavedRequest && reason instanceof Error && historyRecoveryNotes.has(reason.message) ? reason.message : undefined;
        uncertain = !openingSavedRequest && (!(reason instanceof ResearchResponseError) || reason.status === 409);
        setChats((current) => ({ ...current, [requestChatKey]: (current[requestChatKey] ?? []).filter((message) => message.id !== userMessage.id) }));
        // A lost response may conceal a saved answer or an Agent proposal.
        const retry = diagnostic.retryable && !clarificationId && !recoveryNote && (!uncertain || !turn.accepted) && (activeMode === "chat" || Boolean(diagnostic.reference) || openingSavedRequest);
        updateRequest(requestChatKey, {
          steps: activity.map(step => step.status === "active" ? { ...step, status: "failed" } : step),
          failure: { diagnostic, inline: Boolean(clarificationId), retry, recoveryNote, draft: clarificationId ? undefined : userMessage },
        });
        if (visibleChatKey.current === requestChatKey) {
          if (!clarificationId) {
            setQuestion(content);
            attachments.setImages(sentImages);
            attachments.setFiles(sentFiles);
          }
        }
      }
    } finally {
      liveTurns.current.delete(requestChatKey);
      if (signal.aborted) {
        setChats(current => current[requestChatKey]?.at(-1)?.id === userMessage.id ? { ...current, [requestChatKey]: current[requestChatKey].slice(0, -1) } : current);
        if (turn.stopRequested && !clarificationId && visibleChatKey.current === requestChatKey) {
          setQuestion(content);
          attachments.setImages(sentImages);
          attachments.setFiles(sentFiles);
        }
      }
      if (turn.reference) history.finish(turn.reference, { uncertain: uncertain || (signal.aborted && !turn.stopped && turn.accepted === true) });
      if (failed) updateRequest(requestChatKey, { pending: false, reconnecting: false, research: undefined });
      else clearRequest(requestChatKey);
      notifyAiCreditsChanged();
    }
  }

  async function cancelTurn(key: string, reference: Pick<HistoryReference, "conversationId" | "requestId">, turn?: AssistantTurn) {
    if (turn?.cancelling) return;
    if (turn) turn.cancelling = true;
    try {
      const response = await fetch(`/api/ai/history/${reference.conversationId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: reference.requestId }),
      });
      if (!response.ok) throw new Error("Stop request failed.");
      const result = await response.json();
      if (turn && result.status === "stopped") {
        turn.stopped = true;
        turn.controller.abort();
      } else if (turn?.accepted && result.status === "not_started") {
        throw new Error("Stop request is unavailable.");
      }
    } catch {
      if (visibleChatKey.current === key) setError("Could not stop this reply. Try again.");
    } finally {
      if (turn) turn.cancelling = false;
    }
  }

  function stopReply() {
    setAnimation(null);
    const turn = liveTurns.current.get(chatKey);
    if (turn) {
      turn.stopRequested = true;
      if (turn.accepted && turn.reference) void cancelTurn(chatKey, turn.reference, turn);
      else if (!turn.reference) turn.controller.abort();
    } else if (history.conversation?.pendingRequestId) {
      void cancelTurn(chatKey, { conversationId: history.conversation.id, requestId: history.conversation.pendingRequestId });
    }
  }

  function openComposerPanel(tool: ComposerTool) {
    if (tool === "projects" && (!open || projectList.error)) projectList.refresh();
    setComposerPanel({ chatKey, tool });
  }

  function closeComposerPanel() {
    setComposerPanel(null);
    requestAnimationFrame(() => visibleInput.current?.focus());
  }

  function selectImageMode(enabled: boolean) {
    setComposerPanel(null);
    setImageModeKey(enabled ? chatKey : null);
    requestAnimationFrame(() => visibleInput.current?.focus());
  }

  async function submitComposer(value = question) {
    if (!canSendFromComposer) return;
    setComposerPanel(null);
    if (!imageMode) return send(value);
    setEngagedDraft(null);
    if (await imageGeneration.generate(value) && visibleChatKey.current === chatKey) {
      setQuestion(current => current === value ? "" : current);
    }
  }

  function stopFromComposer() {
    if (imageGeneration.busy) imageGeneration.cancel();
    else stopReply();
  }

  async function attachGeneratedImage(files: File[]) {
    const added = await attachments.add(files);
    if (added && visibleChatKey.current === chatKey) selectImageMode(false);
    return added;
  }

  function newChat() {
    setPagePanel(null);
    setComposerPanel(null);
    history.newConversation();
    startDraft(modeKey);
    setQueuedLaunch(null);
    setAnimation(null);
    setEngagedDraft(null);
    setQuestion("");
    attachments.clear();
    setError(null);
    if (fullPage) requestAnimationFrame(() => input.current?.focus());
    else input.current?.focus();
  }

  async function showFileMessage(messageId: string) {
    if (!messages.some((message) => message.id === messageId) && !await history.loadOlder(messageId)) return;
    if (visibleChatKey.current !== chatKey) return;
    setPagePanel(current => current === "files" ? null : current);
    setFileJump({ messageId });
  }

  function showPdfPreview(tab: ReplyPdfTab, trigger?: HTMLButtonElement) {
    setPagePanel(null);
    setPdfPreview(current => {
      const sameConversation = current?.chatKey === chatKey && current.scope === history.scope ? current : null;
      const openTabs = sameConversation?.tabs ?? [];
      const tabs = openTabs.some(openTab => openTab.id === tab.id) ? openTabs : [...openTabs, tab];
      return { chatKey, scope: history.scope, tabs, activeTabId: tab.id, trigger: trigger ?? sameConversation?.trigger };
    });
  }

  function closePdfPreview() {
    const trigger = activePdfPreview?.trigger;
    setPdfPreview(null);
    if (trigger) requestAnimationFrame(() => { if (trigger.isConnected) trigger.focus(); });
  }

  function selectPdfTab(id: string) {
    setPdfPreview(current => current && current.activeTabId !== id && current.tabs.some(tab => tab.id === id) ? { ...current, activeTabId: id } : current);
  }

  function closePdfTab(id: string) {
    if (!activePdfPreview) return;
    const index = activePdfPreview.tabs.findIndex(tab => tab.id === id);
    if (index < 0) return;
    const tabs = activePdfPreview.tabs.filter(tab => tab.id !== id);
    if (!tabs.length) { closePdfPreview(); return; }
    const activeTabId = activePdfPreview.activeTabId === id ? tabs[Math.min(index, tabs.length - 1)].id : activePdfPreview.activeTabId;
    setPdfPreview({ ...activePdfPreview, tabs, activeTabId });
  }

  function recheckPdfAccess() {
    void history.recheckAccess()?.then(allowed => {
      if (allowed && assistantVisible.current && visibleChatKey.current === chatKey) toast.error(t("This file is no longer available."));
    });
  }

  function closePage() {
    assistantVisible.current = false;
    setPagePanel(null);
    setComposerPanel(null);
    onOpenChange(false);
  }

  function hideHistory() {
    setHistoryCollapsed(true);
    setPagePanel(current => current === "history" ? null : current);
    pageToolbar.current?.focus();
  }

  function showHistory() {
    setHistoryCollapsed(false);
    requestAnimationFrame(() => hideHistoryButton.current?.focus());
  }

  function selectProject(project: AiProject | null) {
    closeComposerPanel();
    setPagePanel(null);
    if (project?.id === activeProject?.id) return;
    const nextHistory = { ...historyInput, projectId: project?.id };
    const nextKey = project ? `${recordChatKey}:project:${project.id}` : recordChatKey;
    chatHistory.newConversation({ ...nextHistory, mode: "chat" });
    agentHistory.newConversation({ ...nextHistory, mode: "agent" });
    startDraft(`${nextKey}:chat`, `${nextKey}:agent`);
    setSelectedProject(project);
    setQueuedLaunch(null);
    setError(null);
  }

  function openProjectCreation() {
    setPagePanel(null);
    if (activeComposerPanel === "create-project") closeComposerPanel();
    else {
      setProjectsExpanded(true);
      openComposerPanel("create-project");
    }
  }

  function openProjectSettings(project: AiProject) {
    setPagePanel(null);
    if (settingsProject?.id === project.id) closeComposerPanel();
    else setComposerPanel({ chatKey, tool: "project-settings", project });
  }

  function updateProject(project: AiProject) {
    projectList.remember(project);
    setSelectedProject(current => current?.id === project.id ? project : current);
    setComposerPanel(current => current?.tool === "project-settings" && current.project.id === project.id ? { ...current, project } : current);
  }

  function changeMode(value: Mode) {
    if (value === activeMode) return;
    if (restoredElsewhere) newChat();
    setPagePanel(current => current === "files" ? null : current);
    setComposerPanel(null);
    setQueuedLaunch(null);
    setMode(value);
    setAnimation(null);
    setError(null);
    setQuestion("");
    attachments.clear();
  }

  function openInAgent(request: Message, prepareCustomer: boolean) {
    if (busy || loadingHistory || restoredElsewhere || request.role !== "user") return;
    agentHistory.newConversation({ mode: "agent", ...historyInput });
    startDraft(`${projectChatKey}:agent`);
    setAnimation(null);
    setError(null);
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

  function openActionResult(proposal: AgentProposal, result: AgentActionResult, showResult = true) {
    router.refresh();
    if (!showResult) return;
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

  function beginAction(id: string, key: string) {
    const done = Promise.withResolvers<void>();
    actionLock.current = done;
    setActiveWork(null);
    setActionAttempt({ id, chatKey: key, messageId: latestMessage?.id, running: true });
    return () => {
      setActionAttempt(current => current ? { ...current, running: false } : current);
      actionLock.current = null;
      done.resolve();
    };
  }

  async function checkAction(proposal: AgentProposal) {
    const actionId = proposal.id;
    if (actionLock.current) return;
    const release = beginAction(actionId, chatKey);
    setActiveWork({ ...actionWorkProgress(proposal.action), label: "Checking action status…" });
    setWorkPage(pageLabel);
    try {
      const result = await recoverAgentAction(actionId);
      setActionResults(current => ({ ...current, [actionId]: result.status === "pending" && !result.workflow ? {} : result }));
      if (result.status === "completed") { openActionResult(proposal, result, assistantVisible.current && visibleChatKey.current === chatKey); continueParentWorkflow(actionId); }
    } finally { release(); }
  }

  async function applyAction(proposal: AgentProposal, decision: "approve" | "decline" | "resume" = "approve", approval: "manual" | "auto" = "manual", source?: { key: string; stopped: () => boolean }) {
    const actionId = proposal.id;
    while (source && !source.stopped() && actionLock.current) await actionLock.current.promise;
    if (source?.stopped() || actionLock.current || (actionResults[actionId]?.status && !(decision === "resume" && actionResults[actionId]?.canResume))) return false;
    const key = source?.key ?? chatKey;
    const release = beginAction(actionId, key);
    const progress = actionWorkProgress(proposal.action);
    setActiveWork(decision === "decline" ? { ...progress, label: "Declining action…" } : progress);
    setWorkPage(pageLabel);
    setActionResults((current) => ({ ...current, [actionId]: {} }));
    const showResult = () => assistantVisible.current && visibleChatKey.current === key;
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
        openActionResult(proposal, result, showResult());
        continueParentWorkflow(actionId);
      }
      return true;
    } catch {
      const result = await recoverAgentAction(actionId);
      setActionResults(current => ({ ...current, [actionId]: result.status === "pending" && !result.workflow ? {} : result }));
      if (result.status === "completed") { openActionResult(proposal, result, showResult()); continueParentWorkflow(actionId); }
      return result.status === "completed" || result.status === "declined";
    } finally {
      release();
    }
  }

  // Keep history hooks alive; presence unmounts visuals after the closing motion.
  const Container = fullPage ? AnimatedAiPage : AnimatedAiSidebar;
  const pageName = openingHistory || historyAccessLost ? undefined : history.conversation?.title;
  const pageWelcome = fullPage && !messages.length && !openingHistory && !busy && !history.error && !error && !failure && !imageGeneration.busy && !imageGeneration.image && !(imageMode && imageGeneration.error);
  const agentWelcome = pageWelcome && agentMode;
  const canAddAttachments = !composerBusy && !attachments.processing && attachments.images.length + (attachments.files?.length ?? 0) < MAX_CHAT_ATTACHMENTS;
  const welcomeShortcuts = [
    ...(browseAll && !activeProject ? [{ tool: "projects" as const, label: t("Choose project"), icon: FolderOpen, disabled: projectControlsDisabled }] : []),
    { tool: "library" as const, label: t("Files"), icon: Files, disabled: !canAddAttachments },
    { tool: "browser-tab" as const, label: t("Browser tabs"), icon: AppWindow, disabled: !canAddAttachments },
  ];
  const imageChip = imageMode ? <AiImageModeChip onRemove={() => selectImageMode(false)} disabled={composerBusy} descriptionTooLong={imagePromptTooLong} hasAttachments={hasAttachments} /> : null;
  const imagePlaceholder = imageMode ? "Describe the image you want to create" : undefined;
  const imageSendLabel = imageMode ? "Create image" : undefined;
  const composerMaxLength = imageMode ? MAX_IMAGE_PROMPT_LENGTH : 6000;
  const searchShortcut = !imageMode ? <WebSearchOption enabled={webSearch} onChange={setWebSearch} disabled={composerBusy} /> : null;
  const approvalMenu = activeMode === "agent" && !imageMode ? <AgentApprovalMenu value={approvalMode} onChange={setApprovalMode} disabled={composerBusy} iconOnly /> : null;
  const attachmentPreviews = <><AiImagePreviews images={attachments.images} files={attachments.files} onRemove={attachments.remove} disabled={composerBusy || attachments.processing} /><AiImageFeedback attachments={attachments} /></>;
  const agentProgress = showRequestStatus && agentMode && applying && activeWork ? <ThinkingState key={applying} working scope={t(workPage)} activity={activeWork} /> : null;
  const showPartnerActivity = showRequestStatus && !pageWelcome && Boolean(messages.length || pending || failure || imageGeneration.busy || imageGeneration.image || imageGeneration.error);
  const animatePartner = open && showRequestStatus && (!agentMode || partnerState !== "complete" ||
    isFreshReply || Boolean(actionMessage?.actions?.some(isAttemptedAction)));
  const partnerAnimationKey = partnerState === "clarifying" ? latestMessage?.id :
    partnerState === "reviewing" || partnerState === "complete" ? visibleAttempt?.id ?? actionMessage?.id : undefined;
  const announcePartnerStatus = !showAdvancedControls || (agentMode && (partnerState === "reviewing" || partnerState === "complete"));
  const partnerStatus = <p role={announcePartnerStatus && !requestView?.reconnecting ? "status" : undefined}
    className="mt-0.5 break-words text-xs text-muted-foreground">{t(partnerLabel)}</p>;
  const partnerActivity = showPartnerActivity && !fullPage ? <div className="mb-2.5 flex min-w-0 items-center gap-3 rounded-2xl border border-border/75 bg-card py-1.5 pl-1.5 pr-3">
    <AiPartner role={activeMode} state={partnerState} animate={animatePartner} animationKey={partnerAnimationKey} className="size-[4.25rem]" />
    <div className="min-w-0 flex-1">
      <p className="text-xs font-semibold text-foreground">{getAiPartnerName(activeMode, language)}</p>
      {agentProgress ?? partnerStatus}
    </div>
  </div> : null;
  const clarificationPanel = <div ref={clarificationDock} tabIndex={-1} className="outline-none">
    <p role="status" data-no-translate className="sr-only">{activeClarificationId ? clarification?.question : ""}</p>
    {dockQuestion?.clarification ? <div hidden={!activeClarificationId}>
      <AiClarification key={`${chatKey}:${dockQuestion.id}`} question={dockQuestion.clarification.question} options={dockQuestion.clarification.options}
        disabled={composerBusy || loadingHistory} onAnswer={value => {
          clarificationDock.current?.focus({ preventScroll: true });
          void send(value, dockQuestion.id);
        }} />
    </div> : null}
  </div>;

  function renderAttachmentPicker(overview = false) {
    return <AiImagePicker attachments={attachments} disabled={composerBusy}
      menuAnchor={fullPage ? () => (overview ? homeInput : input).current?.form ?? null : undefined}
      menuSide={overview ? "top" : undefined}
      webSearch={showAdvancedControls ? { enabled: webSearch, onChange: setWebSearch } : undefined}
      onOpenAttachmentTool={showAdvancedControls ? openComposerPanel : undefined} onCreateImage={() => selectImageMode(true)}
      onOpenProjects={browseAll && agentMode ? () => openComposerPanel("projects") : undefined} />;
  }

  function renderModeButtonContent(mode: Mode) {
    return <>
      <AiPartner role={mode} compact className="size-5 shrink-0" />
      <span>{getAiPartnerName(mode, language)}</span>
      <span className="workspace-ai-mode-action">{t(mode === "chat" ? "Chat" : "Work")}</span>
    </>;
  }

  function renderModeSwitch(onChange: (mode: Mode) => void, disabled = false) {
    return <div className="workspace-ai-page-modes" role="group" aria-label="AI assistant mode">
      {(["chat", "agent"] as const).map(value => <button key={value} type="button" aria-pressed={activeMode === value} disabled={disabled} onClick={() => onChange(value)}>
        {renderModeButtonContent(value)}
      </button>)}
    </div>;
  }

  function renderComposerPanel(panelId: string) {
    if (!currentComposerPanel) return null;
    if (currentComposerPanel.tool === "project-settings") {
      const { project } = currentComposerPanel;
      return <div id={panelId} className="workspace-ai-project-panel mx-auto mt-2 max-w-[40rem] rounded-2xl border border-border bg-card p-3">
        <AiProjectSettings key={project.id} project={project} onUpdate={updateProject} onClose={closeComposerPanel} />
      </div>;
    }
    if (currentComposerPanel.tool === "projects" || currentComposerPanel.tool === "create-project") {
      return <div id={panelId} className="workspace-ai-project-panel mx-auto mt-2 max-w-[40rem] rounded-2xl border border-border bg-card p-3">
        <AiProjectPicker key={currentComposerPanel.tool} list={projectList} selected={activeProject} createOnly={currentComposerPanel.tool === "create-project"}
          onSelect={selectProject} onCreated={project => { projectList.remember(project); selectProject(project); }} onClose={closeComposerPanel} />
      </div>;
    }
    return <div id={panelId}><AiAttachmentToolPanel tool={currentComposerPanel.tool} attachments={attachments} onClose={closeComposerPanel} /></div>;
  }

  function renderPageComposer(overview = false) {
    const id = overview ? "home-ai-question" : composerId;
    const panelId = `${id}-tools`;
    const inputRef = overview ? homeInput : input;
    const welcome = overview ? agentMode : agentWelcome;
    const showWelcome = !overview && pageWelcome;
    const showDockActivity = !overview && showPartnerActivity;
    const showDock = showWelcome || showDockActivity;
    const panel = renderComposerPanel(panelId);
    const chooseProjectOpen = activeComposerPanel === "projects";
    const activeProjectSettingsOpen = activeProject !== null && settingsProject?.id === activeProject.id;
    const projectControls = activeProject ? <>
      <Button type="button" variant="secondary" size="sm" className="min-w-0 max-w-[15rem] gap-2 rounded-full" disabled={projectControlsDisabled}
        aria-label={`${t("Change project")} (${activeProject.name})`} title={t("Change project")} aria-expanded={chooseProjectOpen}
        aria-controls={chooseProjectOpen ? panelId : undefined} onClick={() => chooseProjectOpen ? closeComposerPanel() : openComposerPanel("projects")}>
        <FolderOpen aria-hidden="true" />
        <span className="truncate" data-no-translate>{activeProject.name}</span>
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Project settings")} title={t("Project settings")} disabled={projectControlsDisabled}
        aria-expanded={activeProjectSettingsOpen} aria-controls={activeProjectSettingsOpen ? panelId : undefined} onClick={() => openProjectSettings(activeProject)}>
        <Settings2 aria-hidden="true" />
      </Button>
    </> : null;
    return <>
      {overview && panel ? <div className="workspace-ai-overview-panel">{panel}</div> : null}
      {!welcome && projectControls ? <div className="mb-2 flex min-w-0 items-center gap-1">{projectControls}</div> : null}
      {overview && agentProgress ? <div className="mb-3 rounded-xl border border-ai-border bg-ai-soft px-3 py-2">{agentProgress}</div> : null}
      <div className={showDock ? "workspace-ai-partner-dock" : undefined}>
        {showDock ? <div className="workspace-ai-partner-intro" data-partner-activity={showDockActivity || undefined}>
          <AiPartner role={activeMode} state={partnerState} welcome={showWelcome && showRequestStatus} wide animate={animatePartner} animationKey={partnerAnimationKey} className="workspace-ai-dock-partner" />
          {showWelcome ? <h1 className="workspace-ai-welcome-title">{t(agentMode ? `What should ${aiPartnerNames.agent} handle?` : "What are you working on?")}</h1>
            : <div className="workspace-ai-dock-status">{agentProgress ?? partnerStatus}</div>}
        </div> : null}
        {!overview ? clarificationPanel : null}
        <HomeAiInput compact welcome={welcome} id={id} inputRef={inputRef} mode={activeMode} onModeChange={changeMode} value={question} onChange={setQuestion}
          onSend={value => { if (overview) onOpenChange(true); void submitComposer(value); }} busy={composerBusy} canSend={canSendFromComposer} canStop={canStopFromComposer} onStop={stopFromComposer} onPaste={composerBusy ? undefined : attachments.onPaste}
          inputLabel={imageMode ? "Image description" : undefined} placeholder={imagePlaceholder} maxLength={composerMaxLength} sendLabel={imageSendLabel}
          leadingTools={renderAttachmentPicker(overview)} tools={<>{approvalMenu}{searchShortcut}</>}>
          {imageChip}
          {attachmentPreviews}
        </HomeAiInput>
      </div>
      {welcome ? <div role="group" aria-label={t("Composer shortcuts")} className="workspace-ai-welcome-shortcuts">
        {projectControls}
        {welcomeShortcuts.map(({ tool, label, icon: Icon, disabled }) => {
          const expanded = activeComposerPanel === tool;
          return <button key={tool} type="button" disabled={disabled} aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
            onClick={() => expanded ? closeComposerPanel() : openComposerPanel(tool)}>
            <Icon aria-hidden="true" className="size-4" />
            {label}
          </button>;
        })}
      </div> : null}
      {overview ? null : panel}
    </>;
  }

  const overviewComposer = fullPage && !open && homeComposerTarget ? createPortal(
    <div className="workspace-ai-overview-composer" data-ai-agent-welcome={agentMode || undefined}
      onPointerDownCapture={event => { if (event.target === homeInput.current) setEngagedDraft("overview"); }}
      onKeyDownCapture={event => { if (event.target === homeInput.current) setEngagedDraft("overview"); }}
      onFocusCapture={(event: FocusEvent) => { if (event.target === homeInput.current) setDraftFocus("overview"); }}
      onBlurCapture={(event: FocusEvent) => { if (event.target === homeInput.current) { setDraftFocus(null); setEngagedDraft(null); } }}>
      <RecheckPageConversation recheckAccess={history.recheckAccess} />
      <div className="workspace-ai-overview-toolbar">
        {renderModeSwitch(value => { changeMode(value); homeInput.current?.focus(); }, composerBusy)}
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Open conversation" title="Open conversation" onClick={() => onOpenChange(true)}><ArrowUpRight aria-hidden="true" /></Button>
      </div>
      {openingHistory || historyAccessLost ? <p role="status" className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">{openingHistory ? "Loading conversation…" : "Open the conversation to check access."}</p> : renderPageComposer(true)}
    </div>, homeComposerTarget,
  ) : null;

  return <>{overviewComposer}<AnimatePresence>{open ? <Container key={presentation} id={fullPage ? "workspace-ai-content" : undefined} tabIndex={-1} data-ai-workspace data-ai-presentation={presentation} data-ai-agent-welcome={agentWelcome || undefined} aria-label="NewAI workspace" className={fullPage ? "workspace-ai-page fixed inset-y-0 right-0 left-0 z-40 flex h-dvh min-h-0 flex-col overflow-hidden bg-background outline-none lg:left-[var(--workspace-sidebar-width)]" : "fixed inset-y-0 right-0 z-[60] flex h-dvh min-h-0 w-full flex-col overflow-hidden border-l bg-background lg:w-[var(--workspace-ai-width)]"}>
      {!fullPage ? <>
        <ColumnResizeHandle label="AI sidebar width" variable="--workspace-ai-preferred-width" container="[data-workspace-shell]" panel="[data-ai-workspace]" min={320} max={720} reverse className="ai-sidebar-resize" />
        <AiHistoryMenu key={history.scope} cache={historyCache.current} history={history} disabled={false} onNew={newChat} onRetry={() => setError(null)} onClose={() => onOpenChange(false)} onSettings={() => router.push("/settings/ai")} />
      </> : null}
      <div className={fullPage ? "workspace-ai-page-layout" : "workspace-ai-sidebar-layout flex min-h-0 flex-1 flex-col"} data-ai-page-panel={fullPage ? visiblePagePanel ?? undefined : undefined} data-ai-history-collapsed={fullPage && historyCollapsed || undefined} data-ai-has-files={fullPage && files.length && !pdfPaneOpen ? true : undefined} data-ai-has-pdf={pdfPaneOpen || undefined}>
        {fullPage ? <RecheckPageConversation recheckAccess={history.recheckAccess} /> : null}
        {fullPage ? <aside id={`${composerId}-history`} aria-label="Conversation history" className="workspace-ai-history min-h-0 min-w-0 overflow-hidden">
          <AiHistoryMenu key={history.scope} cache={historyCache.current} history={history} disabled={false} presentation="rail" onNew={newChat} onRetry={() => setError(null)} onSelect={() => { setPagePanel(null); setComposerPanel(null); pageToolbar.current?.focus(); }}
            onClose={closePage} closeLabel="Back to overview" onSettings={() => router.push("/settings/ai")}
            railAction={browseAll ? <AiProjectRail list={projectList} selected={activeProject} expanded={projectsExpanded} disabled={projectControlsDisabled}
              createOpen={activeComposerPanel === "create-project"} settingsProjectId={settingsProject?.id} panelId={`${composerId}-tools`}
              onToggle={() => setProjectsExpanded(current => !current)} onSelect={selectProject} onAdd={openProjectCreation} onSettings={openProjectSettings} /> : undefined}
            railHeader={{
              brand: <>
                <Button type="button" variant="ghost" size="icon-sm" className="-ms-2 text-muted-foreground hover:bg-foreground/5" aria-label="Back to overview" title="Back to overview" onClick={closePage}><ArrowLeft aria-hidden="true" /></Button>
                <span className="truncate" data-no-translate>NewAI</span>
              </>,
              trailingAction: <Button ref={hideHistoryButton} type="button" variant="ghost" size="icon-sm" className="text-muted-foreground hover:bg-foreground/5" aria-label="Hide conversation history" aria-controls={`${composerId}-history`} aria-expanded={true} title="Hide conversation history" onClick={hideHistory}><PanelLeft aria-hidden="true" /></Button>,
            }} />
        </aside> : null}
        {fullPage ? <header ref={pageToolbar} tabIndex={-1} className="workspace-ai-page-header" aria-label={pageName || "AI conversation controls"}>
          <div className="flex min-w-0 items-center gap-1">
            <Button type="button" variant="ghost" size="icon-sm" className={`workspace-ai-mobile-control workspace-ai-page-back${visiblePagePanel === "history" ? " invisible" : ""}`} aria-label="Back to overview" title="Back to overview" onClick={closePage}><ArrowLeft aria-hidden="true" /></Button>
            <Button type="button" variant={visiblePagePanel === "history" ? "secondary" : "ghost"} size="icon-sm" className="workspace-ai-mobile-control" aria-label="Conversation history" aria-controls={`${composerId}-history`} aria-expanded={visiblePagePanel === "history"} title="Conversation history" onClick={() => setPagePanel(current => current === "history" ? null : "history")}><PanelLeft aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon-sm" className="workspace-ai-history-reopen text-muted-foreground" aria-label="Show conversation history" aria-controls={`${composerId}-history`} aria-expanded={false} title="Show conversation history" onClick={showHistory}><PanelLeft aria-hidden="true" /></Button>
            {pageName ? <h1 className="workspace-ai-thread-title truncate text-sm font-medium" title={pageName} data-no-translate>{pageName}</h1> : null}
          </div>
          {renderModeSwitch(value => { setPagePanel(null); changeMode(value); })}
          <div className="flex min-w-0 items-center justify-end gap-1">
            {files.length && !activePdfPreview ? <Button type="button" variant={visiblePagePanel === "files" ? "secondary" : "ghost"} size="icon-sm" className="workspace-ai-files-toggle" aria-label="Conversation files" aria-controls={`${composerId}-files`} aria-expanded={visiblePagePanel === "files"} title="Conversation files" onClick={() => setPagePanel(current => current === "files" ? null : "files")}><Files aria-hidden="true" /></Button> : null}
            <Button type="button" variant="ghost" size="icon-sm" className="workspace-ai-mobile-control" aria-label="AI settings" title="AI settings" onClick={() => router.push("/settings/ai")}><Settings2 aria-hidden="true" /></Button>
          </div>
        </header> : null}
        <div className={fullPage ? "workspace-ai-page-thread" : "workspace-ai-sidebar-thread flex min-h-0 flex-1 flex-col"} data-ai-empty={pageWelcome || undefined}>
        {fullPage && history.error ? <div className="shrink-0 px-5 py-2">
          <HistoryFailure message={history.error} signIn={history.errorStatus === 401} disabled={busy || loadingHistory} onRetry={() => { setError(null); history.retry(); }} />
          {history.errorStatus !== 401 ? <Button type="button" variant="outline" size="sm" onClick={newChat}>Start a new conversation</Button> : null}
        </div> : null}
        {!pageWelcome ? <div className="relative isolate min-h-0 flex-1">
          {presentation === "sidebar" ? <div className="workspace-ai-mode-tabs absolute top-2 left-1/2 z-10 inline-flex w-max -translate-x-1/2 gap-0.5 rounded-lg bg-muted/85 p-0.5" role="tablist" aria-label="AI mode">
            {(["chat", "agent"] as const).map((value) => <button key={value} type="button" role="tab" aria-selected={activeMode === value} onClick={() => changeMode(value)} className={`flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${activeMode === value ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}>
              {renderModeButtonContent(value)}
            </button>)}
          </div> : null}
        <div ref={log} role="log" aria-live="polite" aria-busy={busy || openingHistory} className={`relative h-full min-h-0 overflow-y-auto overscroll-y-contain px-5 pb-6 ${fullPage ? "workspace-ai-page-log pt-6" : "pt-16"}`}>
          {fullPage && !openingHistory && !historyAccessLost && (history.hasMore || history.conversation?.summary) ? <AiHistoryThreadTools history={history} disabled={busy || loadingHistory} /> : null}
          {openingHistory ? <p role="status" className="text-sm text-muted-foreground">Loading conversation…</p> : historyAccessLost || (!messages.length && (fullPage || showPartnerActivity)) ? null : !messages.length ? activeMode === "agent" ? <div className="flex min-h-full flex-col items-center justify-center py-4 text-center">
            <AiPartner role="agent" state={partnerState} welcome={showRequestStatus} animate={animatePartner} className="size-36" />
            <h2 className="mt-5 text-lg font-semibold tracking-tight text-balance">What should I take care of?</h2>
            <p className="mt-2 max-w-xs text-sm leading-6 text-pretty text-muted-foreground">Create invoices, draft emails, and update customers.</p>
          </div> : <div className="relative flex min-h-full flex-col items-center justify-center overflow-hidden rounded-3xl py-8 before:pointer-events-none before:absolute before:inset-x-8 before:top-[18%] before:h-56 before:rounded-full before:bg-ai-accent/5 before:blur-3xl">
            <div className="mx-auto flex w-full max-w-sm flex-col items-center text-center">
              <AiPartner role="chat" state={partnerState} welcome={showRequestStatus} animate={animatePartner} className="z-10 mb-5 size-36" />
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
            if (message.id === activeClarificationId) return null;
            const request = messages[index - 1];
            const canOpenInAgent = message.role === "assistant" && request?.role === "user" && activeMode === "chat" && !restoredElsewhere && !message.agentHandoffBlocked;
            const prepareCustomer = canOpenInAgent && isCustomerCreationRequest(request.content);
            const openInvoice = canOpenInAgent && !prepareCustomer && isInvoiceCreationRequest(request.content);
            const downloads = !historyAccessLost && !openingHistory && message.replyFiles ? parseReplyFiles(message.replyFiles) : undefined;
            return <div key={message.id} data-ai-file-message={fullPage && message.role === "user" ? message.id : undefined} tabIndex={fullPage && message.role === "user" ? -1 : undefined} className={message.role === "user" ? "ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-muted px-4 py-3" : "group max-w-full"}>
            {message.role === "user" ? <><AiImagePreviews images={message.images} files={message.files} renderFileAction={(file, index) => {
              const pdf = attachedPdfTab(message.id, file, index);
              if (pdf) return <Button type="button" variant="ghost" size="icon-xs" aria-label={`Open PDF ${file.name}`} title="Open PDF"
                onClick={event => showPdfPreview(pdf, event.currentTarget)}><Pencil aria-hidden="true" /></Button>;
              const format = editableFileFormat(file.name, file.mediaType);
              const inlineFile = file.dataUrl.slice(file.dataUrl.indexOf(",") + 1);
              return format && format !== "pdf" && inlineFile ? <FileEditorButton iconOnly source={{ kind: "inline", name: file.name, format, inlineFile }} /> : null;
            }} />{message.attachmentNames?.length ? <p className="mb-2 text-xs text-muted-foreground">Attached: {message.attachmentNames.join(", ")}. Files are not retained; reattach to inspect them again.</p> : null}<p data-no-translate className="whitespace-pre-wrap text-sm leading-6">{message.content}</p></> : <>
              {showAdvancedControls ? <ThinkingState working={false} writing={animation?.id === message.id} durationMs={message.durationMs} scope={t(pageLabel)} steps={message.activity} activity={message.work} className="mb-2" /> : null}
              {message.clarification ? <p data-no-translate className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{message.clarification.question}</p> : <StreamingText key={`${message.id}-${animation?.id === message.id ? animation.run : 0}`} text={message.content} onFollowUp={value => void send(value)} followUpsDisabled={busy || loadingHistory || attachments.processing} sources={message.research?.sources} animate={animation?.id === message.id} onProgress={() => { const viewport = log.current; if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120) viewport.scrollTop = viewport.scrollHeight; }} onComplete={() => setAnimation((current) => current?.id === message.id ? null : current)} />}
              <CustomerResearchSources research={message.research} />
              <AiResponsePresentation presentation={message.presentation} legacyText={message.content} />
              {downloads ? <AiReplyFiles files={downloads} conversationId={conversationId} inlineFiles={message.inlineReplyFiles} onAccessLost={history.recheckAccess}
                onPreviewPdf={(pdf, trigger) => showPdfPreview({ id: message.id, pdf }, trigger)}
                renderCsvEditor={source => <FileEditorButton source={source} iconOnly onAccessLost={history.recheckAccess} />} /> : null}
              {prepareCustomer || openInvoice ? <Button type="button" variant="outline" size="sm" className="mt-3" disabled={busy || loadingHistory} onClick={() => openInAgent(request, prepareCustomer)}><AgentIcon className="size-5" />{prepareCustomer ? t("Prepare in Agent") : language === "zh-CN" ? "转到 Agent" : "Open in Agent"}</Button> : null}
              {animation?.id === message.id ? <Button type="button" variant="ghost" size="xs" className="mt-2" onClick={() => setAnimation(null)}>Show full reply</Button> : <>
              <div className="mt-2 flex gap-1">{!message.clarification ? <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" disabled={busy} onClick={() => setAnimation({ id: message.id, run: performance.now() })}><RotateCcw />Replay</Button> : null}<Button type="button" variant="ghost" size="xs" className="text-muted-foreground" onClick={() => void copy(message)}><Copy />{copiedId === message.id ? "Copied" : "Copy"}</Button></div>
              </>}
              {message.actions?.length ? <div className="mt-4 space-y-3">{message.actions.map((proposal) => <AgentActionCard key={proposal.id} proposal={proposal} result={currentActionResult(proposal.id)} executing={applying === proposal.id} progress={applying === proposal.id ? activeWork ?? undefined : undefined} disabled={pending || Boolean(runningActionId)} onApprove={() => void applyAction(proposal)} onDecline={() => void applyAction(proposal, "decline")} onCheck={() => void checkAction(proposal)} onResume={() => void applyAction(proposal, "resume")} onChildApprove={child => void applyAction(child)} onChildDecline={child => void applyAction(child, "decline")} onChildCheck={child => void checkAction(child)} onChildResume={child => void applyAction(child, "resume")} />)}</div> : null}
            </>}
          </div>;
          })}</div>}
          {failure && !openingHistory ? <AiFailure diagnostic={failure.diagnostic} className="mt-3" signInHref={failure.diagnostic.code === "sign_in" ? `/login?next=${encodeURIComponent(pathname)}` : undefined} note={t(failure.recoveryNote ?? (failure.inline ? "Your answer is preserved in the question panel." : "Your prompt is preserved in the message box."))} onRetry={failure.retry ? () => void send() : undefined} retryDisabled={imageMode || composerBusy || loadingHistory || attachments.processing || (!question.trim() && !hasAttachments)} /> : null}
          {showAdvancedControls && showRequestStatus && (pending || failure) ? <div className="mt-3"><ThinkingState key={messages.at(-1)?.id} working={pending} failed={!pending && Boolean(failure)} scope={t(requestView?.pageLabel ?? pageLabel)} steps={requestView?.steps} activity={requestView?.work} /></div> : null}
          {requestView?.reconnecting ? <p role="status" className="mt-3 text-sm text-muted-foreground">Reconnecting to your workspace… Your request will continue automatically.</p> : null}
          {showAdvancedControls && pending && requestView?.research ? <ResearchSearching progress={requestView.research.progress} /> : null}
          {!openingHistory && !historyAccessLost && imageGeneration.busy ? <p role="status" className="mt-4 text-sm text-muted-foreground">Generating image…</p> : null}
          {!openingHistory && !historyAccessLost && imageMode && imageGeneration.error ? <AiFailure diagnostic={imageGeneration.error} className="mt-3" signInHref={imageGeneration.error.code === "sign_in" ? `/login?next=${encodeURIComponent(pathname)}` : undefined} /> : null}
          {!openingHistory && !historyAccessLost && imageGeneration.image ? <div className="mt-4"><AiGeneratedImageResult image={imageGeneration.image} onAdd={attachGeneratedImage} disabled={composerBusy || attachments.processing} /></div> : null}
          {error && error !== history.error ? <NotificationToast>{error}</NotificationToast> : null}
        </div>
        </div> : null}

        <div className={fullPage ? "workspace-ai-page-input" : "shrink-0 bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"}
          onPointerDownCapture={event => { if (event.target === input.current) setEngagedDraft("assistant"); }}
          onKeyDownCapture={event => { if (event.target === input.current) setEngagedDraft("assistant"); }}
          onFocusCapture={(event: FocusEvent) => { if (event.target === input.current) setDraftFocus("assistant"); }}
          onBlurCapture={(event: FocusEvent) => { if (event.target === input.current) { setDraftFocus(null); setEngagedDraft(null); } }}>
          {partnerActivity}
          {fullPage ? renderPageComposer() : <>
          <div className="mb-2.5 flex min-h-7 min-w-0 items-center justify-between gap-3 px-1">
            <div id={`${composerId}-context`} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <AgentWorkIcon area={pageWorkArea(pageLabel)} className="size-3.5 shrink-0" />
              <span className="truncate font-medium">{pageLabel}</span>
            </div>
          </div>
          {clarificationPanel}
          {agentMode ? <AiMascotInput key={`${chatKey}:${open}`} id={composerId} value={question} onChange={setQuestion} onSend={() => void submitComposer()} onCancel={stopFromComposer}
            inputRef={input} attachments={attachments} busy={composerBusy} canSend={canSendFromComposer} canStop={canStopFromComposer} active={open} language={language}
            label={t(imageMode ? "Image description" : `Message ${aiPartnerNames.agent}`)} placeholder={imagePlaceholder ?? t(`Tell ${aiPartnerNames.agent} what to do…`)}
            maxLength={composerMaxLength} sendLabel={imageSendLabel} beforeInput={imageChip} optionalActions={<>{renderAttachmentPicker()}{searchShortcut}</>}>
            {approvalMenu}
          </AiMascotInput> : <form onSubmit={(event) => { event.preventDefault(); void submitComposer(); }} className="ai-composer min-w-0 rounded-2xl border border-border/80 bg-card p-3 shadow-[0_2px_8px_rgba(15,23,42,.03)] transition-[border-color,box-shadow] focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/10 motion-reduce:transition-none">
            <label htmlFor={composerId} className="sr-only">{t(imageMode ? "Image description" : `Message ${aiPartnerNames.chat}`)}</label>
            {imageChip}
            {attachmentPreviews}
            <textarea ref={input} id={composerId} aria-describedby={`${composerId}-context ${composerId}-hint`} value={question} onPaste={composerBusy ? undefined : attachments.onPaste} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submitComposer(); } }} placeholder={imagePlaceholder ?? `Ask about ${pageLabel}…`} disabled={composerBusy} rows={2} maxLength={composerMaxLength} className="block max-h-40 min-h-20 w-full resize-none overflow-y-auto bg-transparent px-1 pt-1 pb-3 text-base leading-6 outline-none [field-sizing:content] placeholder:text-muted-foreground/80 disabled:opacity-60 sm:text-sm" />
            <div className="ai-composer-toolbar justify-between">
              <div className="ai-composer-optional-actions [&>button]:min-h-9 [&>button]:rounded-lg [&>button]:px-2 [&>button:not([aria-pressed=true])]:border-transparent [&>button:not([aria-pressed=true])]:bg-transparent [&>button:not([aria-pressed=true]):hover]:bg-muted [&>button]:focus-visible:outline-2 [&>button]:focus-visible:outline-offset-2 [&>button]:focus-visible:outline-ring">
                {renderAttachmentPicker()}{searchShortcut}
              </div>
              {canStopFromComposer ? <Button type="button" size="icon" variant="destructive" className="size-9 shrink-0 rounded-xl" onClick={stopFromComposer} aria-label="Stop response" title="Stop response"><Square aria-hidden="true" className="size-4 fill-current" /></Button> : <Button type="submit" size="icon" className="size-9 shrink-0 rounded-xl bg-foreground text-background shadow-none hover:bg-foreground/85 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-60" disabled={!canSendFromComposer} aria-label={imageSendLabel ?? t(`Send to ${aiPartnerNames.chat}`)} title={imageSendLabel ?? "Send message (Enter)"}><ArrowUp aria-hidden="true" className="size-4" /></Button>}
            </div>
          </form>}
          {renderComposerPanel(`${composerId}-tools`)}
          <p id={`${composerId}-hint`} className="sr-only">Enter to send · Shift + Enter for a new line</p>
          </>}
        </div>
        {pageWelcome && !imageMode && !activeComposerPanel ? <div role="group" aria-label="Suggested prompts" className="workspace-ai-welcome-prompts">
          {activeMode === "chat" ? pageChatStarters.map(({ label, prompt, icon: Icon }) => <button key={label} type="button" disabled={loadingHistory} onClick={() => void send(t(prompt))}><Icon aria-hidden="true" className="size-4" />{label}</button>) : pageAgentStarters.map(({ id, label, prompt, icon }) => <button key={id} type="button" disabled={loadingHistory} onClick={() => void send(t(prompt))}><HomePromptIcon name={icon} size={16} />{label}</button>)}
        </div> : null}
        </div>
        {activePdfPreview ? <AiReplyPdfPane id={`${composerId}-pdf-preview`} tabs={activePdfPreview.tabs} activeTabId={activePdfPreview.activeTabId} availableFiles={availablePdfFiles}
          onOpenTab={showPdfPreview} onSelectTab={selectPdfTab} onCloseTab={closePdfTab} onClose={closePdfPreview} onAccessLost={recheckPdfAccess} /> : null}
        {fullPage && files.length && !activePdfPreview ? <aside id={`${composerId}-files`} aria-labelledby={`${composerId}-files-title`} className="workspace-ai-files min-h-0 min-w-0 flex-col overflow-hidden">
          <header className="workspace-ai-rail-header">
            <Files aria-hidden="true" className="size-5 shrink-0 p-0.5 text-muted-foreground" />
            <h2 id={`${composerId}-files-title`} className="min-w-0 flex-1 text-[15px] font-semibold tracking-tight">Conversation files</h2>
            <span className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground">{files.length}</span>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pt-1.5 pb-2">
            <AiConversationFiles files={files} onSelectMessage={messageId => void showFileMessage(messageId)} disabled={busy || loadingHistory} />
            {loadingHistory && !openingHistory ? <p role="status" className="px-1 pt-3 text-xs text-muted-foreground">Loading earlier messages…</p> : null}
          </div>
        </aside> : null}
      </div>
  </Container> : null}</AnimatePresence></>;
}
