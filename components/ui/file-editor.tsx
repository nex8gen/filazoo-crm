"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Download, LoaderCircle, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { authorizeEditorFile, downloadEditorCopy, editedCopyName, FileAccessError, fileEditorMediaTypes, readEditorFile, type FileEditorSource } from "@/lib/file-editor";

const FileEditorCsv = dynamic(() => import("./file-editor-csv").then(module => module.FileEditorCsv));
const FileEditorDocx = dynamic(() => import("./file-editor-docx").then(module => module.FileEditorDocx));

type EditableTableFile = FileEditorSource & { format: "docx" | "csv" };
type Draft = () => Uint8Array | Promise<Uint8Array>;

export function FileEditorButton({ source, iconOnly = false, onAccessLost }: {
  source: EditableTableFile;
  iconOnly?: boolean;
  onAccessLost?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<EditableTableFile | null>(null);
  return <>
    <Button ref={trigger} type="button" size={iconOnly ? "icon-sm" : "sm"} variant={iconOnly ? "ghost" : "outline"}
      aria-label={`Edit ${source.name}`} title="Edit file" onClick={() => setEditing(source)}>
      <Pencil aria-hidden="true" />{iconOnly ? null : "Edit file"}
    </Button>
    {editing ? <FileEditor source={editing} onAccessLost={onAccessLost} onClose={() => { setEditing(null); trigger.current?.focus(); }} /> : null}
  </>;
}

function FileEditor({ source, onClose, onAccessLost }: {
  source: EditableTableFile;
  onClose: () => void;
  onAccessLost?: () => void;
}) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [downloadedDraft, setDownloadedDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operation = useRef<AbortController | null>(null);
  const reportAccessLost = useEffectEvent(() => onAccessLost?.());
  const dirty = Boolean(draft && draft !== downloadedDraft);

  useEffect(() => {
    const controller = new AbortController();
    void readEditorFile(source, controller.signal).then(file => {
      if (!controller.signal.aborted) setBytes(file);
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setLoadError(cause instanceof Error ? cause.message : "Could not open this file.");
      if (cause instanceof FileAccessError) reportAccessLost();
    });
    return () => controller.abort();
  }, [source, attempt]);

  useEffect(() => () => operation.current?.abort(), []);

  async function saveCopy() {
    if (!draft || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    try {
      await authorizeEditorFile(source, controller.signal);
      const bytes = await draft();
      controller.signal.throwIfAborted();
      const file = new Blob([new Uint8Array(bytes)], { type: fileEditorMediaTypes[source.format] });
      downloadEditorCopy(file, editedCopyName(source.name, source.format));
      setDownloadedDraft(() => draft);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof FileAccessError) {
        setBytes(null);
        setDraft(null);
        setLoadError(cause.message);
        onAccessLost?.();
      } else setError(cause instanceof Error ? cause.message : "Could not prepare the edited copy.");
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const Editor = source.format === "csv" ? FileEditorCsv : FileEditorDocx;
  return <Sheet open disablePointerDismissal onOpenChange={open => { if (!open && !busy && !dirty) onClose(); }}>
    <SheetContent className="w-full! max-w-[46rem]! gap-0!" showCloseButton={false}>
      <header className="shrink-0 border-b border-border px-5 py-4">
        <SheetTitle>Edit file</SheetTitle>
        <SheetDescription className="break-all">{source.name}</SheetDescription>
      </header>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-5">
        {loadError ? <div className="space-y-3"><p role="alert" className="text-destructive">{loadError}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => { setLoadError(""); setAttempt(previous => previous + 1); }}>Retry</Button>
        </div> : !bytes ? <p role="status" className="flex items-center gap-2 text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Opening file…</p>
          : <fieldset disabled={busy} className="min-w-0"><Editor bytes={bytes} name={source.name} onChange={serialize => {
            setDraft(() => serialize);
            setError("");
          }} /></fieldset>}
      </div>
      <footer className="shrink-0 space-y-3 border-t border-border px-5 py-4">
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>{dirty ? "Discard changes" : "Close editor"}</Button>
          <Button type="button" size="sm" disabled={busy || !draft} onClick={() => void saveCopy()}>
            {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}Download edited copy
          </Button>
        </div>
        {downloadedDraft && downloadedDraft === draft ? <p role="status" className="text-xs text-muted-foreground">Edited copy download started.</p> : null}
      </footer>
    </SheetContent>
  </Sheet>;
}
