"use client";

import { useRef, useState, type ReactNode, type RefObject, type ClipboardEventHandler } from "react";
import { ArrowUp, ArrowUpRight, Plus, Square } from "lucide-react";
import { AiIcon } from "@/components/ai-icon";
import { AgentIcon } from "@/components/agent-icon";
import { AgentMascot } from "@/components/agent-mascot";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { launchWorkspaceAi } from "@/lib/ai/launch";
import { homePrompts } from "@/lib/home-prompts";
import { HomePromptIcon } from "@/components/home-prompt-icon";

export function HomeAiComposer({ name, asOf }: { name: string; asOf: string }) {
  const [mode, setMode] = useState<"chat" | "agent">("chat");
  const [question, setQuestion] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hourCycle: "h23" }).format(new Date(asOf)));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const openAi = (prompt = "") => {
    launchWorkspaceAi({ mode, ...(prompt.trim() ? { prompt: prompt.trim(), submit: true } : {}) });
    if (prompt.trim()) setQuestion("");
  };

  return <section aria-labelledby="home-ai-heading" className="home-ai">
    <header className="home-ai-welcome">
      <div className="mb-4 flex justify-center">{mode === "agent" ? <AgentMascot className="size-12" liveSize={48} /> : <AiIcon className="size-12" />}</div>
      <h2 id="home-ai-heading">{greeting}, <span data-no-translate>{name}</span>!</h2>
      <p>Let’s keep your business moving.</p>
    </header>
    <HomeAiInput id="home-ai-question" inputRef={input} mode={mode} onModeChange={setMode} value={question} onChange={setQuestion} onSend={openAi} onOpen={() => launchWorkspaceAi({ mode, ...(question.trim() ? { prompt: question.trim() } : {}) })} canSend={Boolean(question.trim())} />
    <div className="home-ai-suggestions" role="group" aria-label="Suggested CRM prompts">
      <div className="home-ai-prompt-grid">
        {homePrompts.filter(item => item.placement === "card").map(item => {
          return <button key={item.id} type="button" className="home-ai-prompt-card" data-tone={item.tone} aria-label={item.label} aria-describedby={`home-prompt-${item.id}-description`} onClick={() => openAi(item.prompt)}>
            <span className="home-ai-prompt-icon" aria-hidden="true"><HomePromptIcon name={item.icon} /></span>
            <span className="home-ai-prompt-title">{item.label}</span>
            <span id={`home-prompt-${item.id}-description`} className="home-ai-prompt-description">{item.description}</span>
          </button>;
        })}
      </div>
      <div className="home-ai-prompt-chips">
        {homePrompts.filter(item => item.placement === "chip").map(item => {
          return <button key={item.id} type="button" className="home-ai-prompt-chip" onClick={() => openAi(item.prompt)}><HomePromptIcon name={item.icon} size={18} />{item.label}</button>;
        })}
      </div>
    </div>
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
};

export function HomeAiInput({ id, inputRef, mode, onModeChange, value, onChange, onSend, canSend, busy = false, canStop = false, onStop, onOpen, onPaste, children, tools, compact = false, welcome = false, leadingTools, inputLabel = "Ask NewAI", placeholder, maxLength = 6000, sendLabel = "Send to NewAI" }: HomeAiInputProps) {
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
              {option === "chat" ? <AiIcon className="size-3.5" /> : <AgentIcon className="size-3.5" />}{option === "chat" ? "Chat" : "Agent"}
            </button>)}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {actions}
            <Popover open={promptsOpen} onOpenChange={setPromptsOpen}>
              <PopoverTrigger disabled={busy} aria-label="Quick prompts" title="Quick prompts" className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"><Plus className="size-4" /></PopoverTrigger>
              <PopoverContent side="top" align="end" sideOffset={12} className="home-ai-prompts-menu !w-64 !gap-1 !rounded-xl !p-2">
                <PopoverTitle className="px-2 py-1.5 text-xs">Quick prompts</PopoverTitle>
                {homePrompts.map(({ id, icon, label, prompt }) => {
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
