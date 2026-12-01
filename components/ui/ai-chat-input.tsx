"use client";

import { AiIcon } from "@/components/ai-icon";
import { useId, useState, useSyncExternalStore, type RefObject } from "react";
import { useTheme } from "next-themes";
import { ArrowUp, AtSign, ChevronDown, ImagePlus, Square } from "lucide-react";
import { BorderBeam } from "@/components/ui/border-beam";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import "./ai-chat-input.css";
import { WebSearchOption } from "@/components/ui/customer-research";
import { AiAttachmentToolPanel, AiImageFeedback, AiImageModeChip, AiImagePicker, AiImagePreviews, type AiAttachmentTool, type AiImageAttachments } from "@/components/ui/ai-image-attachments";
import { AiFailure } from "@/components/ui/ai-failure";
import { AiGeneratedImageResult, useAiImageGeneration } from "@/components/ui/ai-image-generation";
import { MAX_CHAT_ATTACHMENTS } from "@/lib/ai/image-input";
import { MAX_IMAGE_PROMPT_LENGTH } from "@/lib/ai/image-generation";

type AiChatInputProps = {
  contextLabel: string;
  contextKey?: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  busy?: boolean;
  shortcuts: { label: string; prompt: string }[];
  webSearch?: boolean;
  onWebSearchChange?: (enabled: boolean) => void;
  attachments?: AiImageAttachments;
};

const subscribeToMount = () => () => {};
const clientMounted = () => true;
const serverMounted = () => false;

const composerBeamCss = `
  @media (prefers-reduced-motion: reduce) {
    [data-beam="{id}"] {
      --beam-opacity-{id}: 1;
      --beam-angle-{id}: 135deg;
    }
  }
`;

export function AiChatInput(props: AiChatInputProps) {
  return <CustomerChatComposer key={props.contextKey ?? props.contextLabel} {...props} />;
}

function CustomerChatComposer({ contextLabel, value, onChange, onSend, inputRef, disabled = false, busy = false, shortcuts, webSearch = false, onWebSearchChange, attachments }: AiChatInputProps) {
  const id = useId();
  const [showContext, setShowContext] = useState(false);
  const [tool, setTool] = useState<AiAttachmentTool | "image" | null>(null);
  const [imagePrompt, setImagePrompt] = useState("");
  const imageGeneration = useAiImageGeneration();
  const { resolvedTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribeToMount, clientMounted, serverMounted);
  const beamTheme = mounted && resolvedTheme === "light" ? "light" : "dark";
  const imageMode = tool === "image";
  const inputDisabled = disabled || busy || imageGeneration.busy;
  const promptLength = imagePrompt.trim().length;
  const descriptionTooLong = promptLength > MAX_IMAGE_PROMPT_LENGTH;
  const canSubmit = !inputDisabled && !attachments?.processing && (imageMode
    ? promptLength > 0 && !descriptionTooLong
    : Boolean(value.trim() || attachments?.images.length || attachments?.files.length));
  const attachmentCount = attachments ? attachments.images.length + attachments.files.length : 0;
  const canAttachImage = Boolean(attachments && attachmentCount < MAX_CHAT_ATTACHMENTS);
  const submitLabel = imageGeneration.busy ? "Stop image generation" : imageMode ? "Create image" : "Send customer question";

  function closeTool() {
    setTool(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function startImageMode() {
    if (!imageMode) setImagePrompt(value);
    setTool("image");
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function submit() {
    if (!canSubmit) return;
    if (imageMode) void imageGeneration.generate(imagePrompt);
    else onSend();
  }

  async function addGeneratedImage(files: File[]) {
    if (!attachments || !canAttachImage || inputDisabled) return false;
    if (!await attachments.add(files)) return false;
    if (imageMode) closeTool();
    return true;
  }

  return <div className="ai-surface min-w-0">
    {imageGeneration.image ? <div className="mb-2 rounded-xl border border-border/80 bg-card p-3 [&_img]:max-h-[min(12rem,28dvh)]">
      <AiGeneratedImageResult image={imageGeneration.image} onAdd={addGeneratedImage} disabled={!canAttachImage || inputDisabled || attachments?.processing} />
    </div> : null}
    {attachments && tool && tool !== "image" ? <div className="mb-2"><AiAttachmentToolPanel tool={tool} attachments={attachments} onClose={closeTool} /></div> : null}
    <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <BorderBeam size="md" colorVariant="sunset" staticColors theme={beamTheme} active={mounted} borderRadius={20} strength={1} saturation={beamTheme === "light" ? 1.5 : 1.25} brightness={beamTheme === "light" ? 1 : 1.3} duration={3} css={composerBeamCss} className="customer-chat-beam" style={{ display: "block", width: "100%" }}>
        <div className="customer-chatbox">
          <div className="customer-chatbox-inner">
            <div className="flex min-w-0 items-center justify-between gap-3">
              <button type="button" aria-expanded={showContext} aria-controls={`${id}-context`} title="Show this chat's customer context" onClick={() => setShowContext((open) => !open)} className="customer-chat-chip max-w-[85%] gap-1.5 px-2">
                <AtSign aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /><span data-no-translate className="truncate text-xs">{contextLabel}</span>
              </button>
              {busy ? <span role="status" className="pr-1 text-xs text-muted-foreground">Working…</span> : null}
            </div>
            {showContext ? <p id={`${id}-context`} className="mx-1 mt-2 rounded-lg bg-muted px-3 py-2 text-xs leading-5 text-muted-foreground">This conversation uses the saved profile, contacts and permitted activity for <span data-no-translate className="font-medium text-foreground">{contextLabel}</span>.</p> : null}
            <label htmlFor={id} className="sr-only">{imageMode ? "Image description" : "Ask AI about this customer"}</label>
            {attachments ? <><AiImagePreviews images={attachments.images} files={attachments.files} onRemove={attachments.remove} disabled={inputDisabled || attachments.processing} /><AiImageFeedback attachments={attachments} /></> : null}
            {imageMode ? <div className="mt-2"><AiImageModeChip onRemove={closeTool} disabled={imageGeneration.busy} descriptionTooLong={descriptionTooLong} hasAttachments={attachmentCount > 0} /></div> : null}
            {imageMode && imageGeneration.error ? <AiFailure diagnostic={imageGeneration.error} onRetry={canSubmit ? submit : undefined} /> : null}
            {imageGeneration.busy ? <p role="status" className="sr-only">Generating image…</p> : null}
            <textarea ref={inputRef} id={id} value={imageMode ? imagePrompt : value} onChange={(event) => (imageMode ? setImagePrompt : onChange)(event.target.value)} onPaste={inputDisabled || imageMode ? undefined : attachments?.onPaste} onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }} maxLength={imageMode ? MAX_IMAGE_PROMPT_LENGTH : 6_000} disabled={inputDisabled} placeholder={imageMode ? "Describe the image you want to create" : "Ask anything about this customer…"} rows={2} className="customer-chat-textarea" />
            <div className="flex flex-wrap items-center gap-2">
              {attachments ? <AiImagePicker attachments={attachments} disabled={inputDisabled} webSearch={onWebSearchChange && !imageMode ? { enabled: webSearch, onChange: onWebSearchChange } : undefined} onOpenAttachmentTool={setTool} onCreateImage={startImageMode} /> : null}
              <DropdownMenu>
                <DropdownMenuTrigger disabled={inputDisabled || imageMode} className="customer-chat-chip gap-1 pl-2.5 pr-1.5" aria-label="Customer assistant shortcuts">
                  <AiIcon aria-hidden="true" className="mr-0.5 size-3 text-muted-foreground" /><span>Assistant</span><ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="min-w-48">
                  {shortcuts.map(({ label, prompt }) => <DropdownMenuItem key={label} onClick={() => onChange(prompt)}>{label}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="customer-chat-chip gap-1 px-2.5" title="Uses the CRM's configured AI provider automatically">Auto</span>
              {onWebSearchChange ? <WebSearchOption enabled={webSearch} onChange={onWebSearchChange} disabled={inputDisabled || imageMode} /> : null}
              <button type={imageGeneration.busy ? "button" : "submit"} disabled={!imageGeneration.busy && !canSubmit} onClick={imageGeneration.busy ? imageGeneration.cancel : undefined} aria-label={submitLabel} title={submitLabel} className="customer-chat-chip customer-chat-send ml-auto size-8 !p-0">
                {imageGeneration.busy ? <Square aria-hidden="true" className="size-3 fill-current" /> : imageMode ? <ImagePlus aria-hidden="true" className="size-4" /> : <ArrowUp aria-hidden="true" className="size-4" />}
              </button>
            </div>
          </div>
        </div>
      </BorderBeam>
    </form>
    {!imageMode ? <p className="mt-2.5 text-center text-xs leading-5 text-muted-foreground">Enter to send · Shift + Enter for a new line</p> : null}
  </div>;
}
