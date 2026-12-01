"use client";

import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { Baseline, Bold, Check, ChevronDown, Download, ImagePlus, Italic, LoaderCircle, Minus, Pencil, Plus, Type, X } from "lucide-react";
import type { DocumentPdfView } from "@/components/document-pdf-preview";
import { Button } from "@/components/ui/button";
import type { ReplyPdfEditorCommands } from "@/components/ui/reply-pdf-document-editor";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { authorizeEditorFile, downloadEditorCopy, editedCopyName, fetchEditorFile, FileAccessError, readEditorFile, type FileEditorSource } from "@/lib/file-editor";
import type { ReplyPdfDocument } from "@/lib/ai/reply-pdf-document";
import type { PdfFormField, PdfPageEdit, PdfPagePoint, PdfTextAnchor, PdfTextStyle } from "@/lib/pdf-page-edit";

const DocumentPdfPreview = dynamic(() => import("@/components/document-pdf-preview").then(module => module.DocumentPdfPreview), {
  ssr: false,
  loading: () => <p role="status" className="p-4 text-sm text-muted-foreground">Loading PDF viewer…</p>,
});
const ReplyPdfDocumentEditor = dynamic(() => import("./reply-pdf-document-editor").then(module => module.ReplyPdfDocumentEditor), {
  ssr: false,
  loading: () => <p role="status" className="p-4 text-sm text-muted-foreground">Loading document editor…</p>,
});

type PreviewSource = { url: string; inlineFile?: never } | { inlineFile: string; url?: never };
type TextDraft = { text: string; style: PdfTextStyle } & ({ anchor: PdfTextAnchor } | { point: PdfPagePoint });
type PendingImage = { bytes: Uint8Array; mimeType: "image/png" | "image/jpeg"; aspect: number; width: number };
export type ReplyPdfDraft = { document: ReplyPdfDocument; exported?: ReplyPdfDocument };
type LoadedReplyPdf = { session: number; path: string; document: ReplyPdfDocument | null };

const defaultStyle: PdfTextStyle = { family: "sans", size: 12, color: "#17232d", bold: false, italic: false };
const fontOptions = [["sans", "Sans serif"], ["serif", "Serif"], ["mono", "Monospace"]] as const;

function styleForText(anchor: PdfTextAnchor): PdfTextStyle {
  return { ...defaultStyle, family: anchor.family, size: Math.max(4, Math.round(anchor.fontSize * 10) / 10) || 12,
    bold: anchor.bold, italic: anchor.italic };
}

function sameTextStyle(left: PdfTextStyle, right: PdfTextStyle) {
  return left.family === right.family && left.size === right.size && left.color === right.color && left.bold === right.bold && left.italic === right.italic;
}

function fontDisplayName(name: string | undefined) {
  if (!name || /^g_d\d+_f\d+$/.test(name)) return;
  return name.replace(/^[A-Z]{6}\+/i, "").replace(/[-, ]?(?:Regular|(?:Semi|Extra|Demi)?Bold|Italic|Oblique|Medium|Light)+$/i, "").trim() || undefined;
}

function pdfBlob(bytes: Uint8Array) {
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

export function PdfEditorPreview({ original, file, editing, editedBytes, replyDraft, onReplyDraft, actionsHost, onStart, onEdit, onDone, onRefresh, onAccessLost, layout, initialView, onViewChange }: {
  original: PreviewSource;
  file: FileEditorSource;
  editing: boolean;
  editedBytes?: Uint8Array;
  replyDraft?: ReplyPdfDraft;
  onReplyDraft?: (document: ReplyPdfDocument, exported: boolean) => void;
  actionsHost: HTMLElement | null;
  onStart: () => void;
  onEdit: (bytes: Uint8Array) => void;
  onDone: () => void;
  onRefresh?: () => void;
  onAccessLost?: () => void;
  layout?: "pane" | "embedded";
  initialView?: DocumentPdfView;
  onViewChange?: (view: DocumentPdfView) => void;
}) {
  const [tool, setTool] = useState<"select" | "text" | "image">("select");
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [textRange, setTextRange] = useState<readonly [number, number]>([0, 0]);
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [fields, setFields] = useState<readonly PdfFormField[]>([]);
  const [formDraft, setFormDraft] = useState<PdfFormField | null>(null);
  const [displayed, setDisplayed] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingDocument, setSavingDocument] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [view, setView] = useState(initialView);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [editorSession, setEditorSession] = useState(0);
  const [loadedReply, setLoadedReply] = useState<LoadedReplyPdf | null>(null);
  const operation = useRef<AbortController | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const documentCommands = useRef<ReplyPdfEditorCommands | null>(null);
  const selectedText = textDraft && "anchor" in textDraft ? textDraft.anchor : null;
  const formatChanged = Boolean(textDraft && !sameTextStyle(textDraft.style, selectedText ? styleForText(selectedText) : defaultStyle));
  const replyPath = file.kind === "reply" && file.format === "pdf" && onReplyDraft ? file.path : undefined;
  const editingReply = editing && Boolean(replyPath);
  const verifiedReply = loadedReply?.session === editorSession && loadedReply.path === replyPath ? loadedReply : null;
  const replyDocument = verifiedReply?.document ? replyDraft?.document ?? verifiedReply.document : null;
  const replyHasChanges = Boolean(replyDraft && replyDraft.document !== replyDraft.exported);

  function handleError(cause: unknown) {
    if (cause instanceof FileAccessError) {
      setAccessDenied(true);
      setDisplayed(null);
      setTextDraft(null);
      setPendingImage(null);
      onAccessLost?.();
    }
    setError(cause instanceof Error ? cause.message : "Could not edit this PDF.");
  }

  const authorizeRestore = useEffectEvent((signal: AbortSignal) => authorizeEditorFile(file, signal));
  const reportRestoreError = useEffectEvent(handleError);

  useEffect(() => {
    if (!editedBytes || displayed?.bytes === editedBytes || accessDenied || editingReply) return;
    const controller = new AbortController();
    void authorizeRestore(controller.signal).then(() => {
      if (!controller.signal.aborted) setDisplayed({ bytes: editedBytes, url: URL.createObjectURL(pdfBlob(editedBytes)) });
    }).catch(cause => {
      if (!controller.signal.aborted) reportRestoreError(cause);
    });
    return () => controller.abort();
  }, [editedBytes, displayed?.bytes, accessDenied, editingReply, restoreAttempt]);

  useEffect(() => {
    if (!editingReply || !replyPath || accessDenied) return;
    const controller = new AbortController();
    const url = new URL(replyPath, window.location.origin);
    url.searchParams.set("source", "document");
    void fetchEditorFile(url.pathname + url.search, controller.signal).then(response => response.json()).then(({ document }: { document?: ReplyPdfDocument }) => {
      if (document?.type !== "doc" || !Array.isArray(document.content)) throw new Error("Could not load the editable document.");
      if (!controller.signal.aborted) setLoadedReply({ session: editorSession, path: replyPath, document });
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setLoadedReply({ session: editorSession, path: replyPath, document: null });
      reportRestoreError(cause);
    });
    return () => controller.abort();
  }, [editingReply, replyPath, editorSession, accessDenied]);

  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => () => { if (displayed) URL.revokeObjectURL(displayed.url); }, [displayed]);
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(""), 2800);
    return () => window.clearTimeout(timer);
  }, [status]);

  function selectTool(next: typeof tool) {
    setTool(next);
    setTextDraft(null);
    setTextRange([0, 0]);
    setPendingImage(null);
    setFormDraft(null);
    setError("");
    setStatus("");
  }

  function selectText(anchor: PdfTextAnchor | null) {
    if (operation.current) return;
    setError("");
    setStatus("");
    setTextRange([0, 0]);
    setFormDraft(null);
    setTextDraft(anchor ? { anchor, text: anchor.text, style: styleForText(anchor) } : null);
  }

  async function run(action: (signal: AbortSignal) => Promise<void>, lockDocument = false) {
    if (operation.current || accessDenied) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    if (lockDocument) setSavingDocument(true);
    setError("");
    setStatus("");
    try { await action(controller.signal); }
    catch (cause) { if (!controller.signal.aborted) handleError(cause); }
    finally {
      operation.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        if (lockDocument) setSavingDocument(false);
      }
    }
  }

  async function applyEdit(edit: PdfPageEdit) {
    await run(async signal => {
      const [bytes, { exportPdfEdits }] = await Promise.all([
        editedBytes ? authorizeEditorFile(file, signal).then(() => editedBytes) : readEditorFile(file, signal),
        import("@/lib/pdf-page-edit-export"),
      ]);
      signal.throwIfAborted();
      const result = await exportPdfEdits(bytes, [edit]);
      signal.throwIfAborted();
      setDisplayed({ bytes: result, url: URL.createObjectURL(pdfBlob(result)) });
      onEdit(result);
      selectTool("select");
      setStatus("PDF updated");
    });
  }

  function applyText(text: string, formatSelection = false) {
    if (!textDraft || operation.current) return;
    const currentAnchor = "anchor" in textDraft ? textDraft.anchor : null;
    if (!formatSelection && (text === currentAnchor?.text || (!currentAnchor && !text.trim()))) { selectTool("select"); return; }
    if (!Number.isFinite(textDraft.style.size) || textDraft.style.size < 4 || textDraft.style.size > 144) {
      setError("Enter a font size from 4 to 144.");
      return;
    }
    const id = crypto.randomUUID();
    const { style } = textDraft;
    if ("point" in textDraft) {
      if (text.trim()) void applyEdit({ id, type: "addText", point: textDraft.point, text, style });
      return;
    }
    const source = textDraft.anchor;
    const [from, to] = textRange;
    if (formatSelection && text === source.text && from < to && (from > 0 || to < text.length)) {
      const start = source.start + from;
      const end = source.start + to;
      const selected = source.itemText.slice(start, end);
      void applyEdit({ id, type: "replaceText", anchor: { ...source, start, end, text: selected }, text: selected, style });
    } else void applyEdit({ id, type: "replaceText", anchor: source, text, style });
  }

  async function pickImage(event: ChangeEvent<HTMLInputElement>) {
    const image = event.target.files?.[0];
    event.target.value = "";
    if (!image) return;
    const mimeType = image.type;
    if ((mimeType !== "image/png" && mimeType !== "image/jpeg") || image.size > 10 * 1024 * 1024) {
      setError("Choose a PNG or JPEG image up to 10 MB.");
      return;
    }
    await run(async signal => {
      if (editingReply) {
        const prepared = await prepareDocumentImage(image);
        signal.throwIfAborted();
        documentCommands.current?.insertImage(prepared);
        return;
      }
      const bytes = new Uint8Array(await image.arrayBuffer());
      const bitmap = await createImageBitmap(image);
      const aspect = bitmap.width / bitmap.height;
      const width = Math.min(160, bitmap.width);
      bitmap.close();
      signal.throwIfAborted();
      selectTool("image");
      setPendingImage({ bytes, mimeType, aspect, width });
    });
  }

  function place(point: PdfPagePoint) {
    if (busy) return;
    if (tool === "text") setTextDraft({ point, text: "", style: defaultStyle });
    if (tool === "image" && pendingImage) {
      const { bytes, mimeType, aspect } = pendingImage;
      const width = Math.min(pendingImage.width, point.maxWidth, (point.maxHeight ?? Number.POSITIVE_INFINITY) * aspect);
      if (!Number.isFinite(width) || width < 8) { setError("Choose a spot with more room on the page."); return; }
      void applyEdit({ id: crypto.randomUUID(), type: "addImage", point, width, height: width / aspect, bytes, mimeType });
    }
  }

  function saveCopy() {
    if (!editedBytes) return;
    void run(async signal => {
      await authorizeEditorFile(file, signal);
      signal.throwIfAborted();
      downloadEditorCopy(pdfBlob(editedBytes), editedCopyName(file.name, "pdf"));
      setStatus("Edited copy download started.");
    });
  }

  function finishDocument(action: "download" | "done") {
    if (!replyPath || !replyHasChanges || !replyDocument) {
      if (action === "download") saveCopy();
      else onDone();
      return;
    }
    void run(async signal => {
      const response = await fetchEditorFile(replyPath, signal, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: replyDocument }) });
      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (type !== "application/pdf") throw new Error("Could not generate the edited PDF.");
      const result = new Uint8Array(await response.arrayBuffer());
      signal.throwIfAborted();
      setDisplayed({ bytes: result, url: URL.createObjectURL(pdfBlob(result)) });
      onEdit(result);
      onReplyDraft?.(replyDocument, true);
      if (action === "download") {
        downloadEditorCopy(pdfBlob(result), editedCopyName(file.name, "pdf"));
        setStatus("Edited copy download started.");
      } else onDone();
    }, true);
  }

  function formatText(style: Partial<PdfTextStyle>) {
    setTextDraft(draft => draft ? { ...draft, style: { ...draft.style, ...style } } : null);
  }

  const currentPreview = displayed ? { url: displayed.url } : original;
  const restoring = Boolean(editedBytes && !displayed);
  const textPoint = textDraft && "point" in textDraft ? textDraft.point : null;
  const placing = editing && !busy && ((tool === "text" && !textDraft) || (tool === "image" && Boolean(pendingImage)));
  const toolbar = editing && textDraft && textRange[0] !== textRange[1] ? <PdfTextToolbar style={textDraft.style} anchor={selectedText}
    busy={busy} canApply={formatChanged || textDraft.text !== selectedText?.text}
    onChange={formatText} onApply={() => applyText(textDraft.text, formatChanged)} /> : undefined;
  const documentLoading = editingReply && !replyDocument;
  const actions = !editing ? <Button type="button" size="icon-sm" variant="ghost" aria-label={`Edit ${file.name}`} title="Edit PDF" onClick={() => {
    selectTool("select"); setEditorSession(session => session + 1); onStart();
  }}>
    <Pencil aria-hidden="true" />
  </Button> : <DropdownMenu>
    <DropdownMenuTrigger render={<Button type="button" size="icon-sm" variant="secondary" />} aria-label="PDF edit actions" title="PDF edit actions">
      <Pencil aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" positionerClassName="z-[80]">
      <DropdownMenuItem disabled={busy || accessDenied || documentLoading} onClick={() => {
        if (editingReply) documentCommands.current?.insertText(); else selectTool("text");
      }}><Type aria-hidden="true" />Add text</DropdownMenuItem>
      <DropdownMenuItem disabled={busy || accessDenied || documentLoading} onClick={() => imageInput.current?.click()}><ImagePlus aria-hidden="true" />Add image</DropdownMenuItem>
      {!editingReply && fields.length ? <DropdownMenuItem disabled={busy || accessDenied} onClick={() => { selectTool("select"); setFormDraft(fields[0]); }}>Form fields</DropdownMenuItem> : null}
      <DropdownMenuItem disabled={busy || accessDenied || documentLoading || (!editedBytes && !replyHasChanges)}
        onClick={() => { if (editingReply) finishDocument("download"); else saveCopy(); }}><Download aria-hidden="true" />Download edited copy</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={busy} onClick={() => {
        if (editingReply) finishDocument("done"); else { selectTool("select"); onDone(); }
      }}><X aria-hidden="true" />Done editing</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;

  return <div className={layout === "pane" ? "relative flex min-h-0 flex-1 flex-col" : "relative"}>
    {actionsHost ? createPortal(actions, actionsHost) : null}
    <input ref={imageInput} type="file" accept="image/png,image/jpeg" aria-label="Image file" hidden onChange={event => void pickImage(event)} />
    {accessDenied ? null : editingReply ? replyDocument ? <ReplyPdfDocumentEditor document={replyDocument} commandsRef={documentCommands}
      disabled={savingDocument} onDocumentChange={document => onReplyDraft?.(document, false)} /> : <div className="p-4 text-sm text-muted-foreground">
      {verifiedReply ? <Button type="button" size="sm" variant="outline" onClick={() => { setError(""); setEditorSession(session => session + 1); }}>Retry editor</Button>
        : <p role="status">Opening editable PDF…</p>}
    </div> : restoring ? <div className="p-4 text-sm text-muted-foreground">
      {error ? <Button type="button" size="sm" variant="outline" onClick={() => { setError(""); setRestoreAttempt(value => value + 1); }}>Retry preview</Button>
        : <p role="status">Restoring edited PDF…</p>}
    </div> : <DocumentPdfPreview {...currentPreview} name={file.name} layout={layout} initialView={view} onRefresh={onRefresh}
        onAccessLost={onAccessLost} editorFonts onViewChange={next => { setView(current => current?.pageNumber === next.pageNumber && current.zoom === next.zoom ? current : next); onViewChange?.(next); }}
        onSelectText={editing && tool === "select" ? selectText : undefined} selectedText={editing ? selectedText : null}
        onPlaceText={placing ? place : undefined} placementLabel={tool === "image" ? "Place image" : "Place text"}
        onFormFields={editing ? setFields : undefined}
        textPoint={editing ? textPoint : null} textToolbar={toolbar}
        textInput={editing && textDraft ? {
          value: textDraft.text, style: textDraft.style, styleChanged: formatChanged,
          onChange: text => { if (!operation.current) setTextDraft(draft => draft ? { ...draft, text } : null); },
          onSelect: (start, end) => setTextRange([start, end]),
          onCommit: text => applyText(text, formatChanged), onCancel: () => selectTool("select"),
        } : undefined} />}
    {editing && formDraft && !accessDenied ? <section aria-label="Edit PDF form fields" className="absolute inset-x-3 top-14 z-10 mx-auto grid max-w-sm gap-2 rounded-lg border border-border bg-background p-3 shadow-md">
      <div className="flex items-center gap-2">
        <select aria-label="Form field" value={formDraft.name} disabled={busy} className="h-8 min-w-0 flex-1 rounded-lg border border-input px-2 text-xs"
          onChange={event => setFormDraft(fields.find(field => field.name === event.target.value) ?? null)}>
          {fields.map(field => <option key={field.name} value={field.name}>{field.name}</option>)}
        </select>
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Close form fields" onClick={() => setFormDraft(null)}><X aria-hidden="true" /></Button>
      </div>
      {formDraft.multiline ? <Textarea aria-label="Form field value" value={formDraft.value} maxLength={formDraft.charLimit} disabled={busy}
        onChange={event => setFormDraft({ ...formDraft, value: event.target.value })} />
        : <Input aria-label="Form field value" value={formDraft.value} maxLength={formDraft.charLimit} disabled={busy}
          onChange={event => setFormDraft({ ...formDraft, value: event.target.value })} />}
      <Button type="button" size="xs" variant="outline" className="justify-self-end" disabled={busy}
        onClick={() => void applyEdit({ id: crypto.randomUUID(), type: "setFormText", name: formDraft.name, text: formDraft.value })}>Apply field</Button>
    </section> : null}
    {error || busy || status || placing ? <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex justify-center">
      <p role={error ? "alert" : "status"} className={`flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs shadow-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
        {busy ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : null}
        {error || (busy ? "Applying changes…" : status || (tool === "image" ? "Click the page to place the image." : "Click the page to place new text."))}
      </p>
    </div> : null}
  </div>;
}

async function prepareDocumentImage(image: File) {
  const bitmap = await createImageBitmap(image);
  try {
    const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare this image.");
    context.drawImage(bitmap, 0, 0, width, height);
    const src = canvas.toDataURL(image.type, 0.85);
    if (src.length > 2_000_000) throw new Error("The image is too large. Choose a smaller image.");
    return { src, alt: image.name, width, height };
  } finally { bitmap.close(); }
}

function PdfTextToolbar({ style, anchor, busy, canApply, onChange, onApply }: {
  style: PdfTextStyle;
  anchor: PdfTextAnchor | null;
  busy: boolean;
  canApply: boolean;
  onChange: (style: Partial<PdfTextStyle>) => void;
  onApply: () => void;
}) {
  const fontName = fontDisplayName(anchor?.fontName);
  const iconClass = "grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-ring disabled:opacity-35 aria-pressed:bg-muted aria-pressed:text-foreground";
  const fieldClass = "h-7 rounded-sm bg-transparent text-xs text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-ring";

  return <div role="toolbar" aria-label="Text formatting"
    className="w-56 max-w-full rounded-lg border border-border bg-popover px-1.5 py-1 text-popover-foreground shadow-[0_3px_12px_#0002]"
    onPointerDown={event => { if ((event.target as HTMLElement).closest("button")) event.preventDefault(); }}>
    <div className="flex min-w-0 items-center gap-0.5 border-b border-border pb-0.5">
      <div className="relative min-w-0 flex-1">
        <select aria-label="Font family" className={`${fieldClass} w-full appearance-none truncate pe-5 ps-1.5`}
          disabled={busy} value={style.family} onChange={event => onChange({ family: event.target.value as PdfTextStyle["family"] })}>
          {fontOptions.map(([family, label]) => <option key={family} value={family}>{family === anchor?.family && fontName ? fontName : label}</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute end-1.5 top-2 size-3 text-muted-foreground" />
      </div>
      <input aria-label="Font size" type="number" min={4} max={144} step={0.1} disabled={busy} value={style.size}
        className={`${fieldClass} w-9 shrink-0 px-1 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none`}
        onChange={event => onChange({ size: Number(event.target.value) })} />
      <span aria-hidden="true" className="mx-0.5 h-4 border-s border-border" />
      <button type="button" className={iconClass} title="Decrease font size" aria-label="Decrease font size" disabled={busy || style.size <= 4}
        onClick={() => onChange({ size: Math.max(4, Math.round((style.size - 1) * 10) / 10) })}><Minus aria-hidden="true" className="size-3.5" /></button>
      <button type="button" className={iconClass} title="Increase font size" aria-label="Increase font size" disabled={busy || style.size >= 144}
        onClick={() => onChange({ size: Math.min(144, Math.round((style.size + 1) * 10) / 10) })}><Plus aria-hidden="true" className="size-3.5" /></button>
    </div>
    <div className="flex items-center gap-0.5 pt-0.5">
      <button type="button" className={iconClass} title="Bold" aria-label="Bold" aria-pressed={style.bold} disabled={busy}
        onClick={() => onChange({ bold: !style.bold })}><Bold aria-hidden="true" className="size-3.5" /></button>
      <button type="button" className={iconClass} title="Italic" aria-label="Italic" aria-pressed={style.italic} disabled={busy}
        onClick={() => onChange({ italic: !style.italic })}><Italic aria-hidden="true" className="size-3.5" /></button>
      <span aria-hidden="true" className="mx-0.5 h-4 border-s border-border" />
      <label className={`${iconClass} relative cursor-pointer focus-within:outline focus-within:outline-ring`} title="Text color">
        <Baseline aria-hidden="true" className="size-4" style={{ color: style.color }} />
        <input aria-label="Text color" type="color" value={style.color} disabled={busy} className="absolute inset-0 size-full cursor-pointer opacity-0"
          onChange={event => onChange({ color: event.target.value })} />
      </label>
      <button type="button" className={`${iconClass} ms-auto`} title="Apply formatting" aria-label="Apply formatting" disabled={busy || !canApply}
        onClick={onApply}><Check aria-hidden="true" className="size-4" /></button>
    </div>
  </div>;
}
