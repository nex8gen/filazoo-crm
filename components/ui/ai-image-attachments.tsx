"use client";
import { NotificationToast } from "@/components/ui/notification-toast";


import { useId, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { AppWindow, FileText, Folder, FolderOpen, Globe, ImagePlus, Paperclip, Plus, X } from "lucide-react";
import { MAX_CHAT_ATTACHMENTS, chatImageLimitError, type ChatImage, type ChatFile } from "@/lib/ai/image-input";
import { prepareChatAttachments } from "@/lib/ai/image-input-client";
import { readChatLibraryFiles, type ChatLibraryFile } from "@/lib/ai/file-input-library-client";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const AiLibraryPickerPanel = dynamic(() => import("@/components/ui/ai-library-picker").then(module => module.AiLibraryPickerPanel));
const AiBrowserTabPanel = dynamic(() => import("@/components/ui/ai-browser-tab-attachment").then(module => module.AiBrowserTabPanel));

export function useAiImageAttachments() {
  const [images, setImages] = useState<ChatImage[]>([]);
  const [files, setFiles] = useState<ChatFile[]>([]);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const generation = useRef(0);

  async function add(selected: File[]) {
    return prepare(selected.length, async () => selected);
  }

  async function addLibrary(selected: ChatLibraryFile[]) {
    return prepare(selected.length, () => readChatLibraryFiles(selected));
  }

  async function prepare(count: number, load: () => Promise<File[]>) {
    if (!count || lock.current) return false;
    lock.current = true;
    const run = generation.current;
    setProcessing(true);
    setError(null);
    try {
      if (images.length + files.length + count > MAX_CHAT_ATTACHMENTS) throw new Error(`Add up to ${MAX_CHAT_ATTACHMENTS} files at a time, including images.`);
      const selected = await load();
      if (run !== generation.current) return false;
      const prepared = await prepareChatAttachments(selected);
      if (run !== generation.current) return false;
      const next = [...images, ...prepared.images];
      const nextFiles = [...files, ...prepared.files];
      const limit = chatImageLimitError([{ role: "user", content: "", images: next, files: nextFiles }]);
      if (limit) throw new Error(limit);
      setImages(next);
      setFiles(nextFiles);
      return true;
    } catch (reason) {
      if (run === generation.current) setError(reason instanceof Error ? reason.message : "Unable to add this file.");
      return false;
    } finally {
      lock.current = false;
      setProcessing(false);
    }
  }

  function clear() { generation.current++; setImages([]); setFiles([]); setError(null); }
  function onPaste(event: ClipboardEvent<HTMLElement>) {
    const pasted = Array.from(event.clipboardData.files);
    if (pasted.length) { event.preventDefault(); void add(pasted); }
  }
  return { images, files, setImages, setFiles, processing, error, add, addLibrary, clear, onPaste, remove: (index: number) => {
    if (index < images.length) setImages((current) => current.filter((_, i) => i !== index));
    else setFiles((current) => current.filter((_, i) => i !== index - images.length));
    setError(null);
  } };
}

export type AiImageAttachments = ReturnType<typeof useAiImageAttachments>;
export type AiAttachmentTool = "library" | "browser-tab";

export function AiAttachmentToolPanel({ tool, attachments, onClose }: { tool: AiAttachmentTool; attachments: AiImageAttachments; onClose: () => void }) {
  const remaining = MAX_CHAT_ATTACHMENTS - attachments.images.length - attachments.files.length;
  return <div className="mt-2 rounded-2xl border border-border bg-card p-3">
    {tool === "library" ? <AiLibraryPickerPanel remaining={remaining} onClose={onClose} onAdd={attachments.addLibrary} /> : <AiBrowserTabPanel onClose={onClose} onAdd={attachments.add} />}
  </div>;
}

export function AiImageModeChip({ onRemove, disabled = false, descriptionTooLong = false, hasAttachments = false }: { onRemove: () => void; disabled?: boolean; descriptionTooLong?: boolean; hasAttachments?: boolean }) {
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1.5 py-1 text-xs text-muted-foreground">
    <button type="button" onClick={onRemove} disabled={disabled} aria-label="Remove image mode" className="inline-flex min-h-7 items-center gap-1.5 rounded-full bg-ai-soft px-2.5 font-medium text-ai-foreground hover:bg-ai-accent/15 disabled:opacity-50">
      <ImagePlus aria-hidden="true" className="size-3.5" /><span data-no-translate>@image</span><X aria-hidden="true" className="size-3" />
    </button>
    <span>Uses workspace AI credits.</span>
    {descriptionTooLong ? <span className="basis-full text-destructive">Image descriptions can be up to 1,000 characters.</span> : null}
    {hasAttachments ? <span className="basis-full">Image generation uses your prompt. Attachments stay in your draft.</span> : null}
  </div>;
}

type AiImagePickerProps = {
  attachments: AiImageAttachments;
  disabled?: boolean;
  menuAnchor?: () => HTMLElement | null;
  menuSide?: "top" | "bottom";
  webSearch?: { enabled: boolean; onChange: (enabled: boolean) => void };
  onOpenAttachmentTool?: (tool: AiAttachmentTool) => void;
  onCreateImage: () => void;
  onOpenProjects?: () => void;
};

function AttachmentToolLabel({ label, description }: { label: string; description?: string }) {
  return <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
    <span>{label}</span>
    {description ? <span aria-hidden="true" className="text-xs text-muted-foreground">{description}</span> : null}
  </span>;
}

export function AiImagePicker({ attachments, disabled = false, menuAnchor, menuSide, webSearch, onOpenAttachmentTool, onCreateImage, onOpenProjects }: AiImagePickerProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const remaining = MAX_CHAT_ATTACHMENTS - attachments.images.length - attachments.files.length;
  const canAttach = !disabled && !attachments.processing && remaining > 0;
  const TriggerIcon = menuAnchor ? Plus : Paperclip;
  const composerAnchor = onOpenAttachmentTool ? menuAnchor : undefined;
  const itemClassName = "min-h-10 gap-3";
  const iconClassName = composerAnchor ? "text-ai-foreground" : "text-muted-foreground";

  return <>
    <input ref={input} id={id} type="file" multiple disabled={!canAttach} className="hidden" tabIndex={-1} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void attachments.add(files); }} />
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} aria-label="Add files and tools" title="Add files and tools" className="ai-composer-action inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"><TriggerIcon aria-hidden="true" className="size-4 shrink-0" /><span className="ai-composer-action-label">{attachments.processing ? "Reading files…" : "Add files"}</span></DropdownMenuTrigger>
      <DropdownMenuContent anchor={composerAnchor} side={menuSide ?? (composerAnchor ? "bottom" : "top")} align="start" sideOffset={composerAnchor ? 6 : 10} positionerClassName="z-[70]" className={`rounded-2xl p-2 shadow-lg${composerAnchor ? " workspace-ai-tools-menu" : ""}`}>
        <DropdownMenuItem label="Add photos & files" disabled={!canAttach} onClick={() => input.current?.click()} className={itemClassName}>
          <Paperclip aria-hidden="true" className={iconClassName} />
          <AttachmentToolLabel label="Add photos & files" description={composerAnchor ? "Upload from computer" : undefined} />
        </DropdownMenuItem>
        {onOpenAttachmentTool ? <DropdownMenuItem label="Add from library" disabled={!canAttach} onClick={() => onOpenAttachmentTool("library")} className={itemClassName}>
          <FolderOpen aria-hidden="true" className={iconClassName} />
          <AttachmentToolLabel label="Add from library" description={composerAnchor ? "Browse your workspace library" : undefined} />
        </DropdownMenuItem> : null}
        <DropdownMenuItem label="Create image" onClick={onCreateImage} className={itemClassName}>
          <ImagePlus aria-hidden="true" className={iconClassName} />
          <AttachmentToolLabel label="Create image" description={composerAnchor ? "Generate an image from a prompt" : undefined} />
        </DropdownMenuItem>
        {onOpenAttachmentTool ? <DropdownMenuItem label="Add browser tabs" disabled={!canAttach} onClick={() => onOpenAttachmentTool("browser-tab")} className={itemClassName}>
          <AppWindow aria-hidden="true" className={iconClassName} />
          <AttachmentToolLabel label="Add browser tabs" description={composerAnchor ? "Attach a snapshot of an open tab" : undefined} />
        </DropdownMenuItem> : null}
        {webSearch ? <DropdownMenuCheckboxItem label="Web search" checked={webSearch.enabled} onCheckedChange={webSearch.onChange} title="Search Google and visit company websites for customer research" className={itemClassName}>
          <Globe aria-hidden="true" className={iconClassName} />
          <AttachmentToolLabel label="Web search" description={composerAnchor ? "Research companies online" : undefined} />
        </DropdownMenuCheckboxItem> : null}
        {onOpenProjects ? <DropdownMenuItem label="Work in a project" onClick={onOpenProjects} className={itemClassName}>
          <Folder aria-hidden="true" className={iconClassName} />
          <AttachmentToolLabel label="Work in a project" description={composerAnchor ? "Keep related chats together" : undefined} />
        </DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}

export function AiImagePreviews({ images, files, onRemove, disabled = false, renderFileAction }: {
  images?: ChatImage[]; files?: ChatFile[]; onRemove?: (index: number) => void; disabled?: boolean;
  renderFileAction?: (file: ChatFile, index: number) => ReactNode;
}) {
  if (!images?.length && !files?.length) return null;
  return <div className="my-2 flex flex-wrap gap-2">{images?.map((image, index) => <div key={`${index}-${image.name}`} className="relative w-20 overflow-hidden rounded-lg border bg-background">
    {/* Local data URLs are already sized for previews and never need image optimization. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={image.dataUrl} alt={image.name} className="h-16 w-full object-contain" />
    <p data-no-translate title={image.name} className="truncate px-1.5 py-1 text-[10px] text-muted-foreground">{image.name}</p>
    {onRemove ? <button type="button" disabled={disabled} onClick={() => onRemove(index)} aria-label={`Remove ${image.name}`} className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full border bg-background/95 disabled:opacity-50"><X aria-hidden="true" className="size-3" /></button> : null}
  </div>)}{files?.map((file, index) => <div key={`file-${index}-${file.name}`} className={`relative flex w-36 items-center gap-2 rounded-lg border bg-background px-2 ${renderFileAction ? "min-h-12 py-1" : "py-3 pr-6"}`}>
    <FileText aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
    <span data-no-translate title={file.name} className="min-w-0 flex-1 truncate text-xs">{file.name}</span>
    {renderFileAction?.(file, index)}
    {onRemove ? <button type="button" disabled={disabled} onClick={() => onRemove((images?.length ?? 0) + index)} aria-label={`Remove ${file.name}`} className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full border bg-background/95 disabled:opacity-50"><X aria-hidden="true" className="size-3" /></button> : null}
  </div>)}</div>;
}

export function AiImageFeedback({ attachments }: { attachments: AiImageAttachments }) {
  return attachments.error ? <NotificationToast>{attachments.error}</NotificationToast> : null;
}
