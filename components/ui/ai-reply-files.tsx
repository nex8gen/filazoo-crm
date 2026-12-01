"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, FileSpreadsheet, FileText, LoaderCircle } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { replyFileName, type ReplyFileFormat, type ReplyFiles } from "@/lib/ai/reply-files";
import type { FileEditorSource } from "@/lib/file-editor";

export type InlineReplyFiles = Partial<Record<ReplyFileFormat, string>>;
export type ReplyPdfPreview = { title: string; name: string; path?: string; inlineFile?: string };

const mediaTypes = { pdf: "application/pdf", csv: "text/csv" } as const;

function replyFilePath(format: ReplyFileFormat, requestId?: string, conversationId?: string) {
  return requestId && conversationId ? `/api/ai/history/${encodeURIComponent(conversationId)}/files?${new URLSearchParams({ requestId, format })}` : undefined;
}

export function getReplyPdfPreview(files: ReplyFiles, conversationId?: string, inlineFiles?: InlineReplyFiles): ReplyPdfPreview | undefined {
  if (!files.formats.includes("pdf")) return;
  const path = replyFilePath("pdf", files.requestId, conversationId);
  const inlineFile = !files.requestId && typeof inlineFiles?.pdf === "string" ? inlineFiles.pdf : undefined;
  if (path || inlineFile) return { title: files.title, name: replyFileName(files.title, "pdf"), path, inlineFile };
}

function saveDownload(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

export function AiReplyFiles({ files, conversationId, inlineFiles, onAccessLost, onPreviewPdf, renderCsvEditor }: {
  files: ReplyFiles;
  conversationId?: string;
  inlineFiles?: InlineReplyFiles;
  onAccessLost?: () => void;
  onPreviewPdf?: (pdf: ReplyPdfPreview, trigger: HTMLButtonElement) => void;
  renderCsvEditor?: (source: FileEditorSource & { format: "csv" }) => ReactNode;
}) {
  const { t } = useLanguage();
  const requestId = files.requestId;
  const available = files.formats.filter(format => requestId ? Boolean(conversationId) : typeof inlineFiles?.[format] === "string");
  if (!available.length) return null;

  return <div role="group" aria-label={t("Generated files")} className="mt-3 flex flex-wrap gap-2">
    {available.map(format => <ReplyFileCard key={format} title={files.title} format={format} inlineFile={requestId ? undefined : inlineFiles?.[format]}
      path={replyFilePath(format, requestId, conversationId)}
      onAccessLost={onAccessLost} onPreviewPdf={onPreviewPdf} renderCsvEditor={renderCsvEditor} />)}
  </div>;
}

export function ReplyPdfDownloadButton({ pdf, onAccessLost }: { pdf: ReplyPdfPreview; onAccessLost?: () => void }) {
  return <ReplyFileCard title={pdf.title} format="pdf" filename={pdf.name} inlineFile={pdf.inlineFile} path={pdf.path} onAccessLost={onAccessLost} iconOnly />;
}

function ReplyFileCard({ title, format, filename, inlineFile, path, onAccessLost, onPreviewPdf, renderCsvEditor, iconOnly = false }: {
  title: string;
  format: ReplyFileFormat;
  filename?: string;
  inlineFile?: string;
  path?: string;
  onAccessLost?: () => void;
  onPreviewPdf?: (pdf: ReplyPdfPreview, trigger: HTMLButtonElement) => void;
  renderCsvEditor?: (source: FileEditorSource & { format: "csv" }) => ReactNode;
  iconOnly?: boolean;
}) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "loading" | "started" | "expired" | "forbidden" | "missing" | "error">("idle");
  const download = useRef<AbortController | null>(null);
  const name = filename ?? replyFileName(title, format);
  const Icon = format === "pdf" ? FileText : FileSpreadsheet;
  useEffect(() => () => download.current?.abort(), []);

  async function downloadFile() {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setStatus("loading");
    try {
      let file: Blob;
      if (path) {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
        const response = await fetch(path, { cache: "no-store", signal });
        signal.throwIfAborted();
        if (response.status === 401 || response.status === 403) {
          setStatus(response.status === 401 ? "expired" : "forbidden");
          onAccessLost?.();
          return;
        }
        if (response.status === 404 || response.status === 410) {
          setStatus("missing");
          onAccessLost?.();
          return;
        }
        const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (!response.ok || mediaType !== mediaTypes[format]) throw new Error("Invalid file response");
        file = await response.blob();
        signal.throwIfAborted();
      } else {
        const bytes = Uint8Array.from(atob(inlineFile ?? ""), byte => byte.charCodeAt(0));
        file = new Blob([bytes], { type: mediaTypes[format] });
      }
      if (!file.size) throw new Error("Empty file");
      saveDownload(file, name);
      setStatus("started");
    } catch {
      if (!controller.signal.aborted) setStatus("error");
    } finally {
      download.current = null;
    }
  }

  const loading = status === "loading";
  const inaccessible = status === "missing" || status === "forbidden" || status === "expired";
  const error = status === "expired" ? "Sign in again to download this file."
    : status === "forbidden" || status === "missing" ? "This file is no longer available."
      : status === "error" ? "Could not download this file. Try again." : undefined;
  const downloadLabel = `${t("Download")} ${name}`;
  const csvSource = format === "csv" && !inaccessible ? path ? { kind: "reply", name, format, path } as const
    : typeof inlineFile === "string" ? { kind: "inline", name, format, inlineFile } as const : undefined : undefined;
  const cardContent = <>
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Icon aria-hidden="true" /></span>
    <span className="grid min-w-0"><span className="truncate text-sm" data-no-translate>{name}</span><span className="text-xs font-normal text-muted-foreground">{format.toUpperCase()}</span></span>
  </>;
  const downloadIcon = loading
    ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
    : <Download aria-hidden="true" className="text-muted-foreground" />;
  const downloadButton = <Button type="button" variant="ghost" size="icon"
    className={iconOnly ? "rounded-full" : "h-auto min-h-12 w-11 rounded-s-none rounded-e-[11px]"}
    disabled={loading || inaccessible} aria-label={downloadLabel} title={downloadLabel} onClick={() => void downloadFile()}>
    {downloadIcon}
  </Button>;

  return <div className={iconOnly ? "relative shrink-0" : "min-w-0 max-w-full"}>
    {iconOnly ? downloadButton : format === "pdf" && onPreviewPdf ? <div className="flex max-w-full items-stretch rounded-xl border border-border bg-background">
      <Button type="button" variant="ghost" className="h-auto min-h-12 min-w-0 flex-1 justify-start gap-2.5 rounded-s-[11px] rounded-e-none px-2.5 py-2 text-left"
        disabled={inaccessible} aria-label={`${t("Preview")} ${name}`} title={name}
        onClick={event => onPreviewPdf({ title, name, path, inlineFile }, event.currentTarget)}>
        {cardContent}
      </Button>
      {downloadButton}
    </div> : <div className="flex items-center gap-1">
      <Button type="button" variant="outline" className="h-auto min-h-12 min-w-0 max-w-full justify-start gap-2.5 rounded-xl px-2.5 py-2 text-left"
      disabled={loading || inaccessible} aria-label={downloadLabel} title={name} onClick={() => void downloadFile()}>
      {cardContent}
      <span className="ml-2 flex">{downloadIcon}</span>
      </Button>
      {csvSource ? renderCsvEditor?.(csvSource) : null}
    </div>}
    <p role="status" className="sr-only">{loading ? t("Preparing file download…") : status === "started" ? t("Download started.") : ""}</p>
    {error ? <p role="alert" className={iconOnly
      ? "absolute end-0 top-full z-10 mt-1 w-max max-w-56 rounded-lg border border-border bg-background px-3 py-2 text-xs text-destructive shadow-sm"
      : "mt-1 text-xs text-destructive"}>{t(error)}</p> : null}
  </div>;
}
