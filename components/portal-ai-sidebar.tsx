"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, FolderOpen, LoaderCircle, Monitor, Sparkles, Upload, X } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { AiFailure } from "@/components/ui/ai-failure";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { AppLanguage } from "@/lib/app-language";
import type { AiFailureDiagnostic } from "@/lib/ai/failure";
import { MAX_IMAGE_PROMPT_LENGTH } from "@/lib/ai/image-generation";
import type { WebsiteAiSelection } from "@/lib/ai/website-builder";
import type { WebsiteAiImagePlacement, WebsiteAiImageQuestion } from "@/lib/ai/website-builder-image";
import { maxWebsiteImageUploadBytes, websiteImageUploadTypes } from "@/lib/website-image";
import "./portal-ai-sidebar.css";

const ProductMediaPicker = dynamic(() => import("@/components/product-media-picker").then(module => module.ProductMediaPicker));
const companyImages = { types: websiteImageUploadTypes, maxBytes: 10_000_000 };

export type WebsiteAiTurn = { role: "user" | "assistant"; content: string };
export type WebsiteAiMention = { selection: WebsiteAiSelection; label: string; unavailable?: boolean };
export type WebsiteAiReply = { message: string; imageQuestion?: WebsiteAiImageQuestion } | { error: string; diagnostic?: AiFailureDiagnostic };
export type WebsiteAiImageSource =
  | { source: "upload"; file: File }
  | { source: "library"; url: string }
  | { source: "generate"; prompt: string };
type DisplayTurn = WebsiteAiTurn & { targetLabel?: string };

type PortalAiSidebarProps = {
  hidden: boolean;
  isLive: boolean;
  working: boolean;
  disabled: boolean;
  mention?: WebsiteAiMention;
  onClearMention: () => void;
  onPreview: () => void;
  onPrompt: (prompt: string, history: WebsiteAiTurn[], language: AppLanguage, selection?: WebsiteAiSelection) => Promise<WebsiteAiReply>;
  onImageSource: (source: WebsiteAiImageSource, selection: WebsiteAiSelection, placement: WebsiteAiImagePlacement, language: AppLanguage) => Promise<WebsiteAiReply>;
};

export function PortalAiSidebar({ hidden, isLive, working, disabled, mention, onClearMention, onPreview, onPrompt, onImageSource }: PortalAiSidebarProps) {
  const { language, t } = useLanguage();
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<DisplayTurn[]>([]);
  const [submittedTurn, setSubmittedTurn] = useState<DisplayTurn>();
  const [error, setError] = useState<string | AiFailureDiagnostic>("");
  const [imageQuestion, setImageQuestion] = useState<WebsiteAiImageQuestion>();
  const [imagePanel, setImagePanel] = useState<"library" | "generate">();
  const [imageDescription, setImageDescription] = useState("");
  const imageRequest = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const imagePromptInput = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const targetLabel = mention?.selection.kind === "global" ? t(mention.label) : mention?.label;

  useEffect(() => {
    const panel = thread.current;
    if (!hidden && panel) panel.scrollTop = panel.scrollHeight;
  }, [error, hidden, imagePanel, imageQuestion, turns, working]);

  useEffect(() => {
    if (!hidden && imagePanel === "generate") imagePromptInput.current?.focus({ preventScroll: true });
  }, [hidden, imagePanel]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = input.trim();
    if (!prompt || disabled || imageRequest.current || mention?.unavailable) return;
    setError("");
    const turn: DisplayTurn = { role: "user", content: prompt, targetLabel };
    setSubmittedTurn(turn);
    try {
      const history = turns.slice(-12).map(({ role, content, targetLabel: priorLabel }) => ({
        role, content: (priorLabel ? `@${priorLabel}\n${content}` : content).slice(0, 4_000),
      }));
      const reply = await onPrompt(prompt, history, language, mention?.selection);
      if ("error" in reply) {
        setError(reply.diagnostic ?? reply.error);
        return;
      }
      setTurns(current => [...current, turn, { role: "assistant", content: reply.message }]);
      setImageQuestion(reply.imageQuestion && { ...reply.imageQuestion, label: reply.imageQuestion.label ?? targetLabel });
      setImagePanel(undefined);
      setImageDescription("");
      setInput("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The AI developer couldn't finish this request. Try again.");
    } finally {
      setSubmittedTurn(undefined);
    }
  }

  async function applyImage(source: WebsiteAiImageSource) {
    if (!imageQuestion || disabled || imageRequest.current) return;
    if (source.source === "upload" && (!websiteImageUploadTypes.some(type => type === source.file.type) || source.file.size === 0 || source.file.size > maxWebsiteImageUploadBytes)) {
      setError(t("Choose a JPG, PNG, WebP, GIF, or AVIF up to 4 MB."));
      return;
    }
    const turn: DisplayTurn = {
      role: "user",
      content: source.source === "generate" ? source.prompt : t(source.source === "upload" ? "Upload from computer" : "Choose company file"),
      targetLabel: imageQuestion.label,
    };
    imageRequest.current = true;
    setError("");
    setSubmittedTurn(turn);
    try {
      const reply = await onImageSource(source, imageQuestion.selection, imageQuestion.placement, language);
      if ("error" in reply) {
        setError(reply.diagnostic ?? reply.error);
        return;
      }
      setTurns(current => [...current, turn, { role: "assistant", content: reply.message }]);
      setImageQuestion(undefined);
      setImagePanel(undefined);
      setImageDescription("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Could not add that image. Try again."));
    } finally {
      imageRequest.current = false;
      setSubmittedTurn(undefined);
    }
  }

  return <section className="pb-ai-chat" aria-labelledby="pb-ai-developer" hidden={hidden}>
    <div className="pb-ai-developer">
      <div className="pb-ai-developer-portrait">
        <Image src="/ai-partners/website-builder.webp" width={393} height={540} alt="" unoptimized />
      </div>
      <div>
        <h2 id="pb-ai-developer">AI Developer</h2>
        <p>{isLive ? "Describe what you want to change on your website." : "Describe the website you want to create."}</p>
      </div>
    </div>
    <div className="pb-ai-thread" ref={thread} role="log" aria-label="Website conversation">
      {turns.map((turn, index) => <p key={index} data-role={turn.role} data-no-translate>
        {turn.targetLabel && <span className="pb-ai-turn-target">@{turn.targetLabel}</span>}
        {turn.content}
      </p>)}
      {working && <>
        {submittedTurn && <p data-role="user" data-no-translate>
          {submittedTurn.targetLabel && <span className="pb-ai-turn-target">@{submittedTurn.targetLabel}</span>}
          {submittedTurn.content}
        </p>}
        <p className="pb-ai-working" role="status"><LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />Working on your website…</p>
      </>}
      {typeof error === "string" ? error && <p className="pb-ai-error" role="alert">{error}</p> : <AiFailure className="w-full" diagnostic={error} />}
      {imageQuestion && <div className="pb-ai-image-card" role="group" aria-label={t("Choose an image source")}>
        {imageQuestion.label && <span className="pb-ai-turn-target" data-no-translate>@{imageQuestion.label}</span>}
        <input ref={fileInput} type="file" accept={websiteImageUploadTypes.join(",")} hidden disabled={disabled} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void applyImage({ source: "upload", file });
        }} />
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => fileInput.current?.click()}><Upload aria-hidden="true" />{t("Upload from computer")}</Button>
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setImagePanel("library")}><FolderOpen aria-hidden="true" />{t("Choose company file")}</Button>
        {imagePanel === "generate" ? <form className="pb-ai-image-form" onSubmit={event => {
          event.preventDefault();
          const prompt = imageDescription.trim();
          if (prompt) void applyImage({ source: "generate", prompt });
        }}>
          <Textarea ref={imagePromptInput} aria-label={t("Describe the image to generate")} placeholder={t("Describe the image to generate")} maxLength={MAX_IMAGE_PROMPT_LENGTH}
            rows={3} disabled={disabled} value={imageDescription} onChange={event => setImageDescription(event.target.value)} />
          <Button type="submit" size="sm" disabled={disabled || !imageDescription.trim()}><Sparkles aria-hidden="true" />{t("Generate image")}</Button>
        </form> : <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setImagePanel("generate")}><Sparkles aria-hidden="true" />{t("Generate image")}</Button>}
      </div>}
    </div>
    {imagePanel === "library" && imageQuestion && <ProductMediaPicker
      open mode="live" existing={[]} limit={1} disabled={disabled} imageOnly={companyImages}
      onOpenChange={open => { if (!open) setImagePanel(undefined); }}
      onAdd={([url]) => { if (url) void applyImage({ source: "library", url }); }} />}
    <form className="pb-ai-composer" onSubmit={submit}>
      {turns.length > 0 && !working && <Button type="button" className="pb-ai-view-preview" variant="outline" size="sm" onClick={onPreview}><Monitor />Preview website</Button>}
      <div className="pb-ai-input">
        {mention && targetLabel && <div className="pb-ai-scope">
          <span className="pb-ai-mention">
            <span data-no-translate title={targetLabel}>@{targetLabel}</span>
            <button type="button" aria-label={t("Remove selected website target")} onClick={onClearMention}><X aria-hidden="true" /></button>
          </span>
          {mention.unavailable && <span id="pb-ai-scope-status" role="status">This selection is no longer available. Select another item or remove the tag.</span>}
        </div>}
        <Textarea aria-label={t("Message the AI developer")} aria-describedby={mention?.unavailable ? "pb-ai-scope-status" : undefined} placeholder={t(mention ? "Describe the change…" : isLive ? "Ask for a change…" : "What should we build?")}
          value={input} maxLength={8_000} rows={3} disabled={disabled} onChange={event => setInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <Button type="submit" size="icon-sm" aria-label={t("Send to AI developer")} disabled={disabled || !input.trim() || mention?.unavailable}>
          <ArrowUp aria-hidden="true" />
        </Button>
      </div>
    </form>
  </section>;
}
