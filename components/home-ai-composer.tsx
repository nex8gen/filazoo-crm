"use client";

import { useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject, type ClipboardEventHandler, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { ArrowUp, ArrowUpRight, ChevronLeft, Plus, Square } from "lucide-react";
import { AiPartner } from "@/components/ai-partner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { launchWorkspaceAi } from "@/lib/ai/launch";
import { bdHomePrompts, homePrompts, ownerHomePrompts, type HomePrompt, type HomeReportPrompt } from "@/lib/home-prompts";
import { HomePromptIcon } from "@/components/home-prompt-icon";
import { HomeAiComposerContext } from "@/components/home-ai-composer-context";
import { HomeOwnerReport } from "@/components/home-owner-report";
import { useLanguage } from "@/components/language-provider";
import { useHomeOwnerAnswer } from "@/components/use-home-owner-answer";
import surfaces from "./analytics-surface.module.css";

const HomeAnswerText = dynamic(() => import("@/components/ui/ai-agent-response").then(module => module.StreamingText), {
  loading: () => <p className="home-owner-answer-status" role="status">Preparing answer</p>,
});

const hubConnectionOffsets = [-0.63, -0.21, 0.21, 0.63];

function promptMotionAllowed() {
  return document.documentElement.dataset.reduceMotion !== "true" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function HomePromptConnections({ children }: { children: ReactNode }) {
  const id = useId();
  const center = useRef<HTMLDivElement>(null);
  const hub = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState({ width: 0, height: 0, radius: 0 });

  useEffect(() => {
    const centerElement = center.current;
    const hubElement = hub.current;
    if (!centerElement || !hubElement) return;

    const observer = new ResizeObserver(() => {
      const { width, height } = centerElement.getBoundingClientRect();
      const radius = hubElement.getBoundingClientRect().width / 2;
      setGeometry(current => current.width === width && current.height === height && current.radius === radius
        ? current
        : { width, height, radius });
    });
    observer.observe(centerElement);
    observer.observe(hubElement);
    return () => observer.disconnect();
  }, []);

  const { width, height, radius } = geometry;
  const paths = hubConnectionOffsets.map((offset, row) => {
    const startY = (row + 0.5) * height / hubConnectionOffsets.length;
    const hubOffset = offset * radius;
    const endY = height / 2 + hubOffset;
    // Tuck the stroke inside the glow and meet both edges horizontally.
    const endX = width / 2 - Math.sqrt(radius ** 2 - hubOffset ** 2) + 1;
    return `M0 ${startY} C${endX * 0.35} ${startY} ${endX * 0.65} ${endY} ${endX} ${endY}`;
  });
  const beamFade = `radial-gradient(circle, transparent ${radius}px, #000 ${radius * 1.4}px)`;

  return <div ref={center} className="home-ai-prompt-center">
    {width > 0 && height > 0 && radius > 0 ? <svg aria-hidden="true" focusable="false" className="home-ai-prompt-beams" viewBox={`0 0 ${width} ${height}`} fill="none" style={{ maskImage: beamFade }}>
      <defs>
        {hubConnectionOffsets.map((offset, row) => {
          const timing = { begin: Math.abs(offset) > 0.5 ? "-0.6s" : "-1.5s", dur: "4.6s", keyTimes: "0;0.7;1", repeatCount: "indefinite" };
          return <linearGradient key={offset} id={`${id}-${row}`} x1="-30%" x2="0%">
            <stop stopColor="var(--ai-highlight)" stopOpacity="0" />
            <stop offset="0.48" stopColor="var(--ai-highlight)" />
            <stop offset="0.78" stopColor="var(--ai-accent)" />
            <stop offset="1" stopColor="var(--ai-accent)" stopOpacity="0" />
            <animate attributeName="x1" values="-30%;100%;100%" {...timing} />
            <animate attributeName="x2" values="0%;130%;130%" {...timing} />
          </linearGradient>;
        })}
      </defs>
      {["left", "right"].map(side => <g key={side} transform={side === "right" ? `translate(${width} 0) scale(-1 1)` : undefined}>
        {paths.map((path, row) => <g key={hubConnectionOffsets[row]}>
          <path d={path} className="home-ai-prompt-connection" vectorEffect="non-scaling-stroke" />
          <path d={path} className="home-ai-prompt-pulse" stroke={`url(#${id}-${row})`} vectorEffect="non-scaling-stroke" />
        </g>)}
      </g>)}
    </svg> : null}
    <div ref={hub} className="home-ai-prompt-hub">{children}</div>
  </div>;
}

export function HomeAiComposer({ name, asOf, sales, isWorkspaceOwner, isBdManager }: { name: string; asOf: string; sales: ReactNode; isWorkspaceOwner: boolean; isBdManager: boolean }) {
  const { language, t } = useLanguage();
  const { mode: workspaceMode, partnerState, partnerMotionEnabled = false, register } = useContext(HomeAiComposerContext) ?? {};
  const [fallbackMode, setFallbackMode] = useState<"chat" | "agent">("chat");
  const mode = workspaceMode ?? fallbackMode;
  const [question, setQuestion] = useState("");
  const [reportMode, setReportMode] = useState<"chat" | "agent">("chat");
  const [motion, setMotion] = useState<"static" | "travel" | "center">("static");
  const [promptOrigin, setPromptOrigin] = useState<(CSSProperties & Record<string, string>) | undefined>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const promptStage = useRef<HTMLDivElement>(null);
  const promptGroup = useRef<HTMLDivElement>(null);
  const activePrompt = useRef<HomeReportPrompt["id"] | null>(null);
  const thinkingHeading = useRef<HTMLHeadingElement>(null);
  const answerHeading = useRef<HTMLHeadingElement>(null);
  const answerHeadingId = useId();
  const thinkingHeadingId = `${answerHeadingId}-thinking`;
  const { answer, run, stop, clear } = useHomeOwnerAnswer(isBdManager ? asOf : undefined);
  const inlineAnswer = isWorkspaceOwner || isBdManager ? answer : null;
  const showingAnswer = Boolean(inlineAnswer);
  const thinking = inlineAnswer?.status === "loading" || (inlineAnswer?.status === "ready" && motion === "travel");
  const traveling = thinking && motion === "travel";
  const expanding = inlineAnswer?.status === "ready" && motion === "center";
  const reportProgress = inlineAnswer?.status === "loading" ? inlineAnswer.progress : undefined;
  const reportState = inlineAnswer?.status === "ready" || reportProgress === "Preparing your answer" ? "responding"
    : reportProgress === "Looking up saved records" ? "searching" : "thinking";
  const prompts = isWorkspaceOwner ? ownerHomePrompts : isBdManager ? bdHomePrompts : homePrompts;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hourCycle: "h23" }).format(new Date(asOf)));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const openAi = (prompt = "") => {
    launchWorkspaceAi({ mode, ...(prompt.trim() ? { prompt: prompt.trim(), submit: true } : {}) });
    if (prompt.trim()) setQuestion("");
  };
  const selectPrompt = (item: HomePrompt | HomeReportPrompt, button: HTMLButtonElement) => {
    if ("labelZh" in item) {
      const stage = promptStage.current?.getBoundingClientRect();
      const chip = button.getBoundingClientRect();
      const canTravel = Boolean(stage?.height && chip.width && promptMotionAllowed());
      setPromptOrigin(stage?.height ? {
        "--home-prompt-start-x": `${chip.left + chip.width / 2 - stage.left - stage.width / 2}px`,
        "--home-prompt-start-y": `${chip.top + chip.height / 2 - stage.top - stage.height / 2}px`,
        "--home-prompt-center-y": `${stage.height / 2}px`,
        "--home-prompt-start-width": `${chip.width}px`,
        "--home-prompt-start-height": `${chip.height}px`,
        "--home-prompt-stage-height": `${stage.height}px`,
      } : undefined);
      setMotion(canTravel ? "travel" : "static");
      activePrompt.current = item.id;
      setReportMode(mode);
      void run(item, mode, language);
    } else openAi(item.prompt);
  };
  const backToPrompts = () => {
    clear();
    setMotion("static");
    setPromptOrigin(undefined);
  };

  useEffect(() => {
    if (!traveling && !expanding) return;
    // CSS normally signals completion. A hidden tab or a motion preference change can cancel the event.
    const phase = traveling ? "travel" : "center";
    const settled = traveling ? "center" : "static";
    const timer = window.setTimeout(() => {
      setMotion(state => state === phase ? settled : state);
    }, traveling ? 540 : 730);
    return () => window.clearTimeout(timer);
  }, [traveling, expanding]);

  useEffect(() => {
    if (thinking) thinkingHeading.current?.focus({ preventScroll: true });
    else if (showingAnswer && !expanding) answerHeading.current?.focus({ preventScroll: true });
    else if (!showingAnswer && activePrompt.current) {
      promptGroup.current?.querySelector<HTMLButtonElement>(`[data-home-prompt="${activePrompt.current}"]`)?.focus();
      activePrompt.current = null;
    }
  }, [showingAnswer, thinking, expanding]);

  const canRetry = inlineAnswer?.status === "stopped" || (inlineAnswer?.status === "error" && inlineAnswer.retryable);
  const backButton = <button type="button" className="home-owner-answer-back" aria-label={t("Back to prompts")} onClick={backToPrompts}>
    <ChevronLeft aria-hidden="true" className="size-6" strokeWidth={3} />
  </button>;

  return <section aria-labelledby="home-ai-heading" className="home-ai">
    <div className="home-dashboard-columns">
      <header className="home-ai-welcome">
        <h2 id="home-ai-heading">{greeting}, <span data-no-translate>{name}</span>!</h2>
        <p>Let’s keep your business moving.</p>
      </header>
      <div ref={promptStage} className="home-owner-prompt-stage" style={promptOrigin}>
        <div ref={promptGroup} className="home-ai-suggestions" role="group" aria-label="Suggested CRM prompts" inert={showingAnswer} data-report-open={showingAnswer || undefined} data-report-expanded={showingAnswer && !thinking && !expanding || undefined}>
          <HomePromptConnections>
            <AiPartner role={mode} state={partnerState ?? (question.trim() ? "listening" : "ready")} animate={partnerMotionEnabled && mode === "chat" && !showingAnswer} className="size-full" />
          </HomePromptConnections>
          {prompts.map((item, index) => {
            const descriptionId = `home-prompt-${item.id}-description`;

            return <button key={item.id} type="button" className="home-ai-prompt-chip" data-home-prompt={item.id} data-selected={inlineAnswer?.prompt.id === item.id || undefined} data-side={index % 2 === 0 ? "left" : "right"} aria-label={item.label} aria-describedby={descriptionId} onClick={event => selectPrompt(item, event.currentTarget)}>
              <HomePromptIcon name={item.icon} size={18} />
              <span className="home-ai-prompt-label">{item.label}</span>
              <span id={descriptionId} className="sr-only">{item.description}</span>
            </button>;
          })}
        </div>
        {inlineAnswer && (thinking || expanding) ? <section className="home-owner-transition" data-phase={expanding ? "expanding" : "loading"} data-entering={traveling || undefined} aria-labelledby={thinkingHeadingId} inert={expanding}>
          <h3 ref={thinkingHeading} id={thinkingHeadingId} tabIndex={-1} className="home-owner-transition-chip" onAnimationEnd={event => {
            if (event.target === event.currentTarget && event.animationName === "home-owner-prompt-arrive") setMotion("center");
          }}><HomePromptIcon name={inlineAnswer.prompt.icon} size={18} /><span>{t(inlineAnswer.prompt.label)}</span></h3>
          <div className="home-owner-transition-status">
            <p className="home-owner-transition-thinking" role="status"><AiPartner role={reportMode} state={reportState} animate={partnerMotionEnabled && reportMode === "chat" && !expanding} className="size-12 shrink-0" />{t(inlineAnswer.status === "loading" ? reportProgress || "Connecting to assistant…" : "Preparing your answer")}</p>
            <div className="home-owner-transition-actions">
              {backButton}
              {inlineAnswer.status === "loading" ? <button type="button" className="home-owner-answer-action" onClick={stop}>{t("Stop response")}</button> : null}
            </div>
          </div>
        </section> : null}
        {inlineAnswer && !thinking ? <section className={`${surfaces.chartSurface} home-owner-answer`} data-phase={expanding ? "expanding" : "expanded"} data-status={inlineAnswer.status} inert={expanding} aria-labelledby={answerHeadingId} onAnimationEnd={event => {
          if (event.target === event.currentTarget && event.animationName === "home-owner-answer-expand") setMotion("static");
        }}>
          <header className="home-owner-answer-header">
            <div className="home-owner-answer-heading">
              {backButton}
              <AiPartner role={reportMode} state={inlineAnswer.status === "ready" ? "complete" : inlineAnswer.status === "error" ? "error" : "ready"} animate={partnerMotionEnabled && reportMode === "chat" && inlineAnswer.status === "error"} className="size-10 shrink-0" />
              <h3 id={answerHeadingId} ref={answerHeading} tabIndex={-1}>{t(inlineAnswer.prompt.label)}</h3>
            </div>
            {canRetry ? <button type="button" className="home-owner-answer-action" onClick={() => {
              setMotion(promptMotionAllowed() ? "center" : "static");
              setReportMode(mode);
              void run(inlineAnswer.prompt, mode, language);
            }}>{t("Try again")}</button> : null}
          </header>
          <div className="home-owner-answer-body">
            {inlineAnswer.status === "ready" ? <>
              {!expanding ? <span className="sr-only" role="status">{t("Answer ready")}</span> : null}
              {inlineAnswer.report ? <HomeOwnerReport report={inlineAnswer.report} /> : <HomeAnswerText text={inlineAnswer.output} animate={false} />}
            </> : inlineAnswer.status === "error" ? <p role="alert" className="home-owner-answer-status">{inlineAnswer.error}</p>
              : <p role="status" className="home-owner-answer-status">{t("Response stopped")}</p>}
          </div>
        </section> : null}
      </div>
      <div className="home-dashboard-sales">{sales}</div>
    </div>
    {register ? <div ref={register} className="home-composer-slot">
      <div role="status" className="hidden h-24 rounded-3xl bg-muted motion-safe:animate-pulse only:block"><span className="sr-only">Loading assistant…</span></div>
    </div> : <HomeAiInput id="home-ai-question" inputRef={input} mode={mode} onModeChange={setFallbackMode} value={question} onChange={setQuestion} onSend={openAi} onOpen={() => launchWorkspaceAi({ mode, ...(question.trim() ? { prompt: question.trim() } : {}) })} canSend={Boolean(question.trim())} quickPrompts={prompts} />}
  </section>;
}

type HomeAiInputProps = {
  id: string; inputRef: RefObject<HTMLTextAreaElement | null>;
  mode: "chat" | "agent"; onModeChange: (mode: "chat" | "agent") => void;
  value: string; onChange: (value: string) => void; onSend: (value: string) => void;
  canSend: boolean; busy?: boolean; canStop?: boolean; onStop?: () => void; onOpen?: () => void;
  onPaste?: ClipboardEventHandler<HTMLTextAreaElement>; children?: ReactNode; tools?: ReactNode;
  compact?: boolean; welcome?: boolean; leadingTools?: ReactNode;
  inputLabel?: string; placeholder?: string; maxLength?: number; sendLabel?: string;
  quickPrompts?: readonly (HomePrompt | HomeReportPrompt)[];
};

export function HomeAiInput({ id, inputRef, mode, onModeChange, value, onChange, onSend, canSend, busy = false, canStop = false, onStop, onOpen, onPaste, children, tools, compact = false, welcome = false, leadingTools, inputLabel = "Ask NewAI", placeholder, maxLength = 6000, sendLabel = "Send to NewAI", quickPrompts = homePrompts }: HomeAiInputProps) {
  const [promptsOpen, setPromptsOpen] = useState(false);
  const input = <textarea key="draft" ref={inputRef} id={id} aria-describedby={`${id}-hint`} value={value} disabled={busy} onPaste={onPaste} onChange={event => onChange(event.target.value)} onKeyDown={event => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (canSend) onSend(value); }
  }} maxLength={maxLength} rows={1} placeholder={placeholder ?? (mode === "chat" ? "Ask NewAI anything…" : "What would you like to get done?")} className={compact ? "home-composer-compact-input block max-h-[min(8rem,25dvh)] min-h-8 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-1.5 text-base leading-5 outline-none [field-sizing:content] placeholder:text-muted-foreground sm:text-sm" : "home-composer-input"} />;
  const submit = <Button key="submit" type={busy ? "button" : "submit"} onClick={busy && canStop ? onStop : undefined} size="icon" disabled={busy ? !canStop : !canSend} aria-label={busy ? canStop ? "Stop AI response" : "Agent action in progress" : sendLabel} title={busy ? "Stop AI response" : sendLabel} className="home-composer-submit size-8 rounded-full">{busy ? <Square aria-hidden="true" className="size-3 fill-current" /> : <ArrowUp aria-hidden="true" className="size-4" />}</Button>;
  const actions = tools ? <div key="tools" className="home-composer-tools flex shrink-0 items-center gap-1">{tools}</div> : null;
  const leading = leadingTools ? <div key="leading" className="home-composer-leading home-composer-tools flex shrink-0 items-center">{leadingTools}</div> : null;

  return <form onSubmit={event => { event.preventDefault(); if (canSend) onSend(value); }} className={compact ? "home-composer-compact ai-composer mx-auto w-full max-w-[40rem] rounded-[1.5rem] border border-border bg-muted/65 p-1.5 transition-colors focus-within:border-ring/40" : "home-composer ai-composer"}>
      <label htmlFor={id} className="sr-only">{inputLabel}</label>
      {children}
      {compact ? <div className="home-composer-compact-row flex min-w-0 items-end gap-1">
        {welcome ? [input, leading, actions, submit] : [leading, input, actions, submit]}
      </div> : <>
        {input}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="AI assistant mode" className="flex gap-0.5 rounded-lg bg-muted/60 p-0.5">
            {(["chat", "agent"] as const).map(option => <button key={option} type="button" disabled={busy} aria-pressed={mode === option} onClick={() => { onModeChange(option); inputRef.current?.focus(); }} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-medium disabled:opacity-50 ${mode === option ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              <AiPartner role={option} compact className="size-5" />{option === "chat" ? "Chat" : "Agent"}
            </button>)}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {actions}
            <Popover open={promptsOpen} onOpenChange={setPromptsOpen}>
              <PopoverTrigger disabled={busy} aria-label="Quick prompts" title="Quick prompts" className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"><Plus className="size-4" /></PopoverTrigger>
              <PopoverContent side="top" align="end" sideOffset={12} className="home-ai-prompts-menu !w-64 !gap-1 !rounded-xl !p-2">
                <PopoverTitle className="px-2 py-1.5 text-xs">Quick prompts</PopoverTitle>
                {quickPrompts.map(({ id, icon, label, prompt }) => {
                  return <button key={id} type="button" disabled={busy} onClick={() => { setPromptsOpen(false); onChange(prompt); inputRef.current?.focus(); }} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"><HomePromptIcon name={icon} size={18} />{label}</button>;
                })}
              </PopoverContent>
            </Popover>
            {onOpen ? <button type="button" onClick={onOpen} aria-label="Open conversation" title="Open conversation" className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><ArrowUpRight className="size-4" /></button> : null}
            {submit}
          </div>
        </div>
      </>}
      <p id={`${id}-hint`} className="sr-only">Enter to send · Shift + Enter for a new line</p>
    </form>;
}
