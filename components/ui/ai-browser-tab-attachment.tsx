"use client";

import { useEffect, useId, useRef, useState, type ClipboardEvent } from "react";
import { Loader2, PanelTop, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { captureBrowserTab, tabCaptureFailure } from "@/lib/ai/browser-tab-capture";

type BrowserTabAttachmentProps = {
  onClose: () => void;
  onAdd: (files: File[]) => Promise<boolean>;
};

export function AiBrowserTabPanel({ onClose, onAdd }: BrowserTabAttachmentProps) {
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const capture = useRef<AbortController | null>(null);
  const previewUrl = useRef<string | null>(null);
  const heading = useId();
  const captureAvailable = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";

  useEffect(() => () => {
    capture.current?.abort();
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);

  function previewFile(file: File) {
    const url = URL.createObjectURL(file);
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = url;
    setPreview({ file, url });
    setError(null);
  }

  async function chooseTab() {
    if (capture.current || adding) return;
    const pending = new AbortController();
    capture.current = pending;
    setCapturing(true);
    setError(null);

    try {
      const file = await captureBrowserTab(pending.signal);
      if (!pending.signal.aborted) previewFile(file);
    } catch (reason) {
      if (!pending.signal.aborted) {
        setError(reason instanceof Error && !(reason instanceof DOMException) ? reason.message : tabCaptureFailure);
      }
    } finally {
      capture.current = null;
      if (!pending.signal.aborted) setCapturing(false);
    }
  }

  function pasteScreenshot(event: ClipboardEvent<HTMLTextAreaElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (capturing || adding) return;
    const { files, items } = event.clipboardData;
    const file = Array.from(files).find(item => item.type.startsWith("image/")) ??
      Array.from(items).find(item => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
    if (file) previewFile(file);
    else setError("Paste an image from your clipboard.");
  }

  async function attachScreenshot() {
    if (!preview || adding || capturing) return;
    const message = "Could not attach the screenshot. Check the attachment limit and try again.";
    setAdding(true);
    setError(null);
    try {
      if (await onAdd([preview.file])) onClose();
      else setError(message);
    } catch {
      setError(message);
    } finally {
      setAdding(false);
    }
  }

  return <section aria-labelledby={heading} className="grid min-w-0 gap-2">
    <div className="flex items-center justify-between gap-2">
      <h3 id={heading} className="text-sm font-medium">Add browser tabs</h3>
      <Button type="button" variant="ghost" size="icon-xs" disabled={adding} onClick={() => { capture.current?.abort(); onClose(); }} aria-label="Close"><X aria-hidden="true" /></Button>
    </div>
    <p className="text-xs text-muted-foreground">{captureAvailable ? "Capture a snapshot of an open tab, or paste a screenshot." : "Tab capture is unavailable here. Paste a screenshot instead."}</p>
    {preview ? <div className="grid place-items-center overflow-hidden rounded-lg border bg-muted/40">
      {/* Local object URLs do not use Next.js image optimization. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={preview.url} alt="Tab screenshot preview" className="max-h-[min(10rem,24dvh)] max-w-full object-contain" />
    </div> : null}
    <textarea aria-label="Paste a tab screenshot" placeholder="Paste a tab screenshot" rows={1} value="" onChange={() => {}} disabled={adding || capturing} onPaste={pasteScreenshot} className="w-full resize-none rounded-lg border border-dashed bg-muted/20 p-2 text-center text-sm placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50" />
    {capturing ? <p role="status" className="text-xs text-muted-foreground">Waiting for a tab snapshot…</p> : null}
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <div className="flex flex-wrap items-center justify-end gap-2">
      {captureAvailable ? <Button type="button" size="sm" variant="outline" disabled={adding || capturing} onClick={() => void chooseTab()}>
        {capturing ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <PanelTop aria-hidden="true" className="size-4" />}
        {preview ? "Choose another tab" : "Choose tab"}
      </Button> : null}
      <Button type="button" size="sm" disabled={!preview || adding || capturing} onClick={() => void attachScreenshot()}>
        {adding ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
        Attach screenshot
      </Button>
    </div>
  </section>;
}
