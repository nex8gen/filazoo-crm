"use client";
import { notifyAiCreditsChanged } from "@/lib/billing/credit-events";
import { NotificationToast } from "@/components/ui/notification-toast";


import { useLanguage } from "@/components/language-provider";

import { useEffect, useRef, useState } from "react";
import { Clock3, Copy, FileText, RotateCcw, SquarePen, Target } from "lucide-react";
import { AiIcon } from "@/components/ai-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StreamingText, ThinkingState } from "@/components/ui/ai-agent-response";
import { AiChatInput } from "@/components/ui/ai-chat-input";
import { CustomerResearchSources, ResearchSearching, SourceList, type ResearchResult } from "@/components/ui/customer-research";
import { readResearchResponse, researchStreamType, ResearchResponseError, type ResearchProgress, type AssistantActivity } from "@/lib/ai/research-progress";
import { createAiFailureDiagnostic, readAiFailureDiagnostic, type AiFailureDiagnostic } from "@/lib/ai/failure";
import { AiFailure } from "@/components/ui/ai-failure";
import type { AppLanguage } from "@/lib/i18n";
import type { Company } from "@/lib/types";
import type { CompanyChatMessage, CompanyChatSource } from "@/lib/ai/company-chat";
import { AiImagePreviews, useAiImageAttachments } from "@/components/ui/ai-image-attachments";
import { chatImageLimitError } from "@/lib/ai/image-input";
import { useAiConversation } from "@/components/use-ai-conversation";
import { AiHistoryMenu } from "@/components/ai-history-menu";
import type { HistoryReference } from "@/lib/ai/chat-history";
import { AiResponsePresentation } from "@/components/ui/ai-response-presentation";
import type { ResponsePresentation } from "@/lib/ai/response-presentation";

const shortcuts = [
  { label: "Analyze customer", icon: FileText, prompt: "Analyze this customer and write a report on their company, what they do, how big they are, their likely filament needs and the best sales approach. Separate facts from estimates and identify what we need to confirm." },
  { label: "Customer brief", icon: FileText, prompt: "Give me a concise brief on this customer: their business, needs, buying intent and what we know so far." },
  { label: "Next best action", icon: Target, prompt: "What should we do next for this customer, and why? Use the latest activity and identify anything we need to confirm." },
  { label: "Draft a reply", icon: SquarePen, prompt: "Draft a short, helpful reply to this customer's latest received email. If there is no saved inbound email, tell me what information you need instead." },
  { label: "Follow-up plan", icon: Clock3, prompt: "Suggest a follow-up plan for this customer, including timing in Shanghai time, talking points, and questions to ask. Distinguish the existing schedule from your suggestions." },
];

type ChatEntry = CompanyChatMessage & { id: string; attachmentNames?: string[]; sources?: CompanyChatSource[]; omittedActivity?: number; durationMs?: number; activity?: AssistantActivity[]; research?: ResearchResult; presentation?: ResponsePresentation };
type CustomerReply = { output: string; error?: string; sources?: CompanyChatSource[]; activity?: AssistantActivity[]; coverage?: { omittedActivity?: number }; research?: ResearchResult; presentation?: ResponsePresentation; history?: Parameters<ReturnType<typeof useAiConversation>["accept"]>[0] };

async function requestCustomerReply(companyId: string, messages: ChatEntry[], signal: AbortSignal, language: AppLanguage, webSearch: boolean, history: HistoryReference, onProgress: (progress: ResearchProgress) => void, onActivity: (steps: AssistantActivity[]) => void) {
  const started = performance.now();
  const response = await fetch(`/api/companies/${companyId}/chat`, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: researchStreamType },
    body: JSON.stringify({ language, webSearch, history, messages: messages.slice(-1).map(({ role, content, images, files }) => ({ role, content, images, files })) }),
    signal,
  });
  const result = await readResearchResponse<CustomerReply>(response, onProgress, onActivity);
  if (!response.ok) throw new ResearchResponseError(response.status, result);
  if (typeof result?.output !== "string") throw new Error("The AI response could not be read. Please try again.");
  return { ...result, durationMs: performance.now() - started };
}

export function CompanyAi({ company }: { company: Company }) {
  const { language, t } = useLanguage();
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [question, setQuestion] = useState("");
  const attachments = useAiImageAttachments();
  const [webSearch, setWebSearch] = useState(false);
  const [pending, setPending] = useState(false);
  const [activity, setActivity] = useState<AssistantActivity[]>([]);
  const [researchProgress, setResearchProgress] = useState<ResearchProgress | null>(null);
  const [error, setError] = useState<string | AiFailureDiagnostic | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [animation, setAnimation] = useState<{ id: string; run: number } | null>(null);
  const request = useRef<AbortController | null>(null);
  const [retryMessages, setRetryMessages] = useState<ChatEntry[] | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const historyScroll = useRef<{ height: number; top: number } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const history = useAiConversation({ mode: "customer", pathname: `/companies/${company.id}`, pageContext: { companyId: company.id } }, (detail, prepend) => {
    if (prepend && thread.current) historyScroll.current = { height: thread.current.scrollHeight, top: thread.current.scrollTop };
    setMessages((current) => prepend ? [...detail.messages as ChatEntry[], ...current] : detail.messages as ChatEntry[]);
    if (!prepend) { setAnimation(null); setError(null); setQuestion(""); setRetryMessages(null); attachments.clear(); }
  });
  const busy = pending || Boolean(animation) || history.loading;

  function newChat() {
    history.newConversation(); setActivity([]); setMessages([]); setError(null); setRetryMessages(null); setAnimation(null); setQuestion(""); attachments.clear(); input.current?.focus();
  }

  useEffect(() => () => { request.current?.abort(); }, [language]);
  useEffect(() => {
    if (historyScroll.current && thread.current) {
      thread.current.scrollTop = historyScroll.current.top + thread.current.scrollHeight - historyScroll.current.height;
      historyScroll.current = null;
      return;
    }
    thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [messages, pending, error]);
  useEffect(() => {
    const viewport = thread.current;
    if (pending && viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 160) viewport.scrollTop = viewport.scrollHeight;
  }, [activity, pending]);

  async function generate(next: ChatEntry[]) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setRetryMessages(next);
    setPending(true);
    setResearchProgress(null);
    setActivity([]);
    let requestActivity: AssistantActivity[] = [];
    setError(null);
    const timeout = setTimeout(() => controller.abort(), webSearch ? 110_000 : 55_000);
    try {
      const reference = await history.ensure(crypto.randomUUID());
      if (controller.signal.aborted) return;
      const result = await requestCustomerReply(company.id, next, controller.signal, language, webSearch, reference, progress => {
        if (!controller.signal.aborted) setResearchProgress(progress);
      }, steps => {
        if (!controller.signal.aborted) { requestActivity = steps; setActivity(steps); }
      });
      if (controller.signal.aborted) return;
      history.accept(result.history);
      const id = crypto.randomUUID();
      setMessages([...next, { id, role: "assistant", content: result.output, sources: result.sources, omittedActivity: result.coverage?.omittedActivity, durationMs: result.durationMs, activity: result.activity ?? requestActivity, research: result.research, presentation: result.presentation }]);
      setAnimation({ id, run: 1 });
      setRetryMessages(null);
    } catch (error) {
      if (request.current !== controller) return;
      setActivity(requestActivity.map(step => step.status === "active" ? { ...step, status: "failed" } : step));
      const body = error instanceof ResearchResponseError ? error.body : null;
      const diagnostic = body && typeof body === "object" && "diagnostic" in body ? readAiFailureDiagnostic(body.diagnostic) : undefined;
      setError(controller.signal.aborted ? createAiFailureDiagnostic("timeout")
        : diagnostic ?? (error instanceof TypeError ? createAiFailureDiagnostic("network")
          : error instanceof Error ? error.message : "Unable to reach the assistant."));
    } finally {
      clearTimeout(timeout);
      notifyAiCreditsChanged();
      if (request.current === controller) { request.current = null; setPending(false); setResearchProgress(null); }
    }
  }

  function editQuestion() {
    const last = retryMessages?.at(-1);
    if (!last) return;
    setQuestion(last.content);
    attachments.setImages(last.images ?? []);
    attachments.setFiles(last.files ?? []);
    setMessages((current) => current.slice(0, -1));
    setRetryMessages(null);
    setError(null);
    input.current?.focus();
  }

  function send(content = question) {
    const text = content.trim();
    if ((!text && !(attachments.images.length + (attachments.files?.length ?? 0))) || text.length > 6_000 || attachments.processing || request.current || retryMessages || busy) return;
    const next: ChatEntry[] = [...messages, { id: crypto.randomUUID(), role: "user", content: text, ...((attachments.images.length + (attachments.files?.length ?? 0)) ? { images: attachments.images, files: attachments.files } : {}) }];
    const imageError = chatImageLimitError([next.at(-1)!]);
    if (imageError) { setError(imageError); return; }
    setMessages(next);
    setQuestion("");
    attachments.clear();
    void generate(next);
  }

  async function copy(entry: ChatEntry) {
    try { await navigator.clipboard.writeText(entry.content); setCopiedId(entry.id); }
    catch { setCopiedId(null); setError("Copy is unavailable. Select the answer and copy it manually."); }
  }

  function followReply() {
    const viewport = thread.current;
    if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 100) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }

  return <section aria-label="Customer AI workspace" className="ai-surface min-w-0">
    <Card className="h-[min(48rem,calc(100dvh-5rem))] min-h-[32rem] min-w-0 gap-0 overflow-clip py-0">
      <CardContent className="flex min-h-0 flex-1 flex-col px-0">
        <AiHistoryMenu key={history.scope} history={history} disabled={pending || Boolean(animation)} onNew={newChat} onRetry={() => setError(null)} />
        <div ref={thread} role="log" aria-label="Customer AI conversation" aria-live="polite" aria-relevant="additions" aria-busy={busy} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-6">
          {!messages.length ? <div className="flex min-h-full flex-col items-center justify-center text-center">
            <span className="mb-5 grid size-14 place-items-center rounded-2xl border border-ai-border bg-ai-soft dark:border-ai-border dark:bg-ai-soft"><AiIcon className="size-7" /></span>
            <h2 className="text-lg font-semibold tracking-tight">Get to know {company.name}</h2>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">Ask about their needs, review the relationship, or prepare your next conversation.</p>
            <div className="mt-6 grid w-full max-w-lg gap-2 sm:grid-cols-2">{shortcuts.map(({ label, icon: Icon, prompt }) => <button key={label} type="button" onClick={() => send(t(prompt))} className="flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors hover:border-ai-accent/40 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"><Icon className="size-4 text-muted-foreground" />{label}</button>)}</div>
          </div> : <div className="space-y-6">{messages.map((entry) => <div key={entry.id} className={entry.role === "user" ? "ml-auto max-w-[90%] rounded-2xl rounded-br-md bg-muted px-4 py-3 sm:max-w-[80%]" : "max-w-full"}>
            {entry.role === "assistant" ? <>
              <ThinkingState working={false} writing={animation?.id === entry.id} durationMs={entry.durationMs} scope={company.name} steps={[...(entry.activity ?? []), ...(entry.sources ?? []).map((source) => ({ id: source.id, label: `[${source.id}] ${t(source.label)}`, detail: source.recordedAt ? new Date(source.recordedAt).toLocaleDateString(language, { timeZone: "Asia/Shanghai" }) : undefined }))]} className="mb-2" />
              <StreamingText key={`${entry.id}-${animation?.id === entry.id ? animation.run : 0}`} text={entry.content} onFollowUp={value => send(value)} followUpsDisabled={busy || Boolean(retryMessages) || attachments.processing} sources={[...(entry.sources ?? []), ...(entry.research?.sources ?? [])]} animate={animation?.id === entry.id} onProgress={followReply} onComplete={() => setAnimation((current) => current?.id === entry.id ? null : current)} />
              <AiResponsePresentation presentation={entry.presentation} />
              <CustomerResearchSources research={entry.research} />
              {animation?.id === entry.id ? <Button type="button" variant="ghost" size="xs" className="mt-2" onClick={() => setAnimation(null)}>Show full reply</Button> : <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1 text-xs text-muted-foreground"><SourceList sources={(entry.sources ?? []).filter(source => !entry.research?.sources.some(web => web.id === source.id))} />{entry.omittedActivity ? <p className="mt-2 text-xs">Based on recent records; some older activity was outside this answer&apos;s context.</p> : null}</div>
                <div className="flex gap-1"><Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => setAnimation({ id: entry.id, run: performance.now() })} aria-label="Replay reply animation"><RotateCcw />Replay</Button><Button type="button" variant="ghost" size="xs" onClick={() => void copy(entry)} aria-label="Copy AI answer"><Copy />{copiedId === entry.id ? "Copied" : "Copy"}</Button></div>
              </div>}
            </> : <><p className="mb-2 text-xs font-medium text-muted-foreground">You</p><AiImagePreviews images={entry.images} files={entry.files} />{entry.attachmentNames?.length ? <p className="mb-2 text-xs text-muted-foreground">Attached: {entry.attachmentNames.join(", ")}. Files are not retained; reattach to inspect them again.</p> : null}<p data-no-translate className="whitespace-pre-wrap break-words text-sm leading-7 [overflow-wrap:anywhere]">{entry.content}</p></>}
          </div>)}</div>}
          {pending || error ? <div className="mt-6"><ThinkingState key={messages.at(-1)?.id} working={pending} failed={!pending && Boolean(error)} errorMessage={typeof error === "string" ? error : undefined} scope={company.name} steps={activity} />{webSearch ? <ResearchSearching progress={researchProgress} /> : null}</div> : null}
          {typeof error === "string" ? <NotificationToast><p className="text-sm leading-6">{error}</p>{retryMessages ? <Button type="button" variant="outline" size="sm" className="mt-3" disabled={pending} onClick={() => void generate(retryMessages)}>Try again</Button> : null}</NotificationToast>
            : error ? <AiFailure diagnostic={error} onRetry={retryMessages ? () => void generate(retryMessages) : undefined} retryDisabled={pending} /> : null}
          {error && retryMessages ? <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={editQuestion}>Edit question</Button> : null}
        </div>
        <div className="sticky bottom-0 z-10 shrink-0 border-t bg-card px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5 sm:px-6">
          {messages.length ? <div className="mb-3 flex flex-wrap items-center gap-2">{shortcuts.map(({ label, prompt }) => <button key={label} type="button" disabled={busy || Boolean(retryMessages)} onClick={() => send(t(prompt))} className="rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">{label}</button>)}</div> : null}
          <AiChatInput attachments={attachments} contextKey={company.id} contextLabel={company.name} value={question} onChange={setQuestion} onSend={() => send()} inputRef={input} disabled={busy || Boolean(retryMessages)} busy={busy} shortcuts={shortcuts} webSearch={webSearch} onWebSearchChange={setWebSearch} />
          <p className="mt-3 text-center text-xs leading-5 text-muted-foreground">AI provides advice and drafts. Review before using. This chat lasts until you leave or refresh this page.</p>
        </div>
      </CardContent>
    </Card>
  </section>;
}
