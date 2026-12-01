"use client";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Loader2, Minus, Plus, RefreshCw } from "lucide-react";
import { NotificationToast } from "@/components/ui/notification-toast";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { PdfFormField, PdfPagePoint, PdfTextAnchor, PdfTextStyle, PdfUserPoint } from "@/lib/pdf-page-edit";
import "./document-pdf-preview.css";

type PreviewSource = { url: string; inlineFile?: never } | { url?: never; inlineFile: string };
export type DocumentPdfView = { pageNumber: number; zoom: number };
export type DocumentPdfPoint = PdfPagePoint;
type PdfTextInput = {
  value: string;
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
  onCancel: () => void;
  onSelect?: (start: number, end: number) => void;
  style?: PdfTextStyle;
  styleChanged?: boolean;
  preserveFocus?: boolean;
};
type PageTextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
type PageViewport = ReturnType<PDFPageProxy["getViewport"]>;
const defaultView: DocumentPdfView = { pageNumber: 1, zoom: 1 };
const inaccessibleFile = "This file is no longer available.";
const resizeDelay = 120;
const progressDelay = 240;

export function DocumentPdfPreview({
  url, inlineFile, name, layout = "embedded", onRefresh, onAccessLost, initialView, onViewChange, onPlaceText,
  placementLabel = "Place text", onSelectText, selectedText, textInput, textPoint, textToolbar, onFormFields, editorFonts = false,
}: PreviewSource & {
  name: string;
  layout?: "embedded" | "pane";
  onRefresh?: () => void;
  onAccessLost?: () => void;
  initialView?: DocumentPdfView;
  onViewChange?: (view: DocumentPdfView) => void;
  onPlaceText?: (point: DocumentPdfPoint) => void;
  placementLabel?: string;
  onSelectText?: (anchor: PdfTextAnchor | null) => void;
  selectedText?: PdfTextAnchor | null;
  textInput?: PdfTextInput;
  textPoint?: PdfPagePoint | null;
  textToolbar?: ReactNode;
  onFormFields?: (fields: readonly PdfFormField[]) => void;
  editorFonts?: boolean;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState<{ source: string; pdf: PDFDocumentProxy } | null>(null);
  const [pageNumber, setPageNumber] = useState(initialView?.pageNumber ?? defaultView.pageNumber);
  const [zoom, setZoom] = useState(initialView?.zoom ?? defaultView.zoom);
  const [width, setWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showRendering, setShowRendering] = useState(false);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState<{ pdf: PDFDocumentProxy; page: PDFPageProxy } | null>(null);
  const [pageText, setPageText] = useState<{ page: PDFPageProxy; content: PageTextContent; text: string } | null>(null);
  const [pageWidth, setPageWidth] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const source = url ?? inlineFile;
  const pdf = loaded?.source === source ? loaded.pdf : null;
  const visiblePage = rendered?.pdf === pdf ? rendered.page : null;
  const activeSelection = selectedText?.pageNumber === visiblePage?.pageNumber ? selectedText : undefined;
  const activeTextPoint = textPoint?.pageNumber === visiblePage?.pageNumber ? textPoint : undefined;
  const editPoint = activeTextPoint ?? activeSelection;
  const awaitingFirstPage = !error && (loading || !visiblePage);
  const selectable = Boolean(onSelectText) && !onPlaceText;
  const hasPageEditor = Boolean(onSelectText || selectedText || textPoint);
  const checkAccess = Boolean(onAccessLost);
  const readFormFields = Boolean(onFormFields);
  const notifyAccessLost = useEffectEvent(() => onAccessLost?.());
  const readInitialView = useEffectEvent(() => initialView ?? defaultView);
  const notifyViewChange = useEffectEvent((view: DocumentPdfView) => onViewChange?.(view));
  const notifyFormFields = useEffectEvent((fields: readonly PdfFormField[]) => onFormFields?.(fields));

  useEffect(() => {
    const controller = new AbortController();
    let task: PDFDocumentLoadingTask | undefined;
    void (async () => {
      // Skip the discarded development effect before requesting private PDF bytes.
      await Promise.resolve();
      if (controller.signal.aborted) return;
      setLoading(true);
      setShowRendering(false);
      setLoaded(null);
      setRendered(null);
      setPageText(null);
      setError("");
      try {
        // Fetch as data instead of navigating an iframe to a PDF. This bypasses
        // browser / embedded-WebView PDF handlers that launch Save As dialogs.
        const [pdfjs, bytes] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), (async () => {
          if (inlineFile !== undefined) return Uint8Array.from(atob(inlineFile), byte => byte.charCodeAt(0));
          const response = await fetch(url, { signal: controller.signal, ...(checkAccess ? { cache: "no-store" } : {}) });
          if (controller.signal.aborted) return;
          if (checkAccess && [401, 403, 404, 410].includes(response.status)) {
            setError(inaccessibleFile);
            notifyAccessLost();
            return;
          }
          const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
          if (!response.ok || (checkAccess && mediaType !== "application/pdf")) throw new Error("Unable to load the PDF.");
          return new Uint8Array(await response.arrayBuffer());
        })()]);
        if (!bytes || controller.signal.aborted) return;
        pdfjs.GlobalWorkerOptions.workerSrc = `/api/documents/pdf-worker?v=${pdfjs.version}&build=legacy`;
        task = pdfjs.getDocument({ data: bytes, disableWorkerRendering: true, fontExtraProperties: editorFonts,
          cMapUrl: "/api/documents/pdf-assets/cmaps/", cMapPacked: true,
          standardFontDataUrl: "/api/documents/pdf-assets/standard_fonts/", wasmUrl: "/api/documents/pdf-assets/wasm/",
        });
        const document = await task.promise;
        if (controller.signal.aborted) return;
        const view = readInitialView();
        setLoaded({ source, pdf: document });
        setPageNumber(Math.min(view.pageNumber, document.numPages));
        setZoom(view.zoom);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error && cause.name === "PasswordException" ? "This PDF is password protected. Download it to open it with your password." : "This PDF could not be previewed. Try again or use Download file to open the original.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => { controller.abort(); void task?.destroy(); };
  }, [source, url, inlineFile, checkAccess, attempt, editorFonts]);

  useEffect(() => {
    if (pdf && !loading) notifyViewChange({ pageNumber, zoom });
  }, [pdf, loading, pageNumber, zoom]);

  useEffect(() => {
    if (!pdf || !readFormFields) return;
    let cancelled = false;
    void pdf.getFieldObjects().then(objects => {
      if (!cancelled) notifyFormFields(editableFormFields(objects));
    }).catch(() => { if (!cancelled) notifyFormFields([]); });
    return () => { cancelled = true; };
  }, [pdf, readFormFields]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    let measuredWidth = 0;
    let committedWidth = 0;
    let timer: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry.contentRect.width);
      // Height changes alone do not change the fit-to-width scale.
      if (next === measuredWidth) return;
      measuredWidth = next;
      window.clearTimeout(timer);
      if (next <= 0 || next === committedWidth) return;
      const commitWidth = () => {
        committedWidth = next;
        setWidth(next);
      };
      if (committedWidth === 0) commitWidth();
      else timer = window.setTimeout(commitWidth, resizeDelay);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const element = pageRef.current;
    if (!hasPageEditor || !element) return;
    const observer = new ResizeObserver(([entry]) => setPageWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasPageEditor]);

  useEffect(() => {
    if (!pdf || !canvasRef.current || loading || !width) return;
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    let buffer: HTMLCanvasElement | undefined;
    const progressTimer = window.setTimeout(() => setShowRendering(true), progressDelay);
    void (async () => {
      setError("");
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const deviceRatio = Math.min(window.devicePixelRatio || 1, 2);
        const pixelBudget = 4_000_000;
        const maxScale = Math.sqrt(pixelBudget / (base.width * base.height * deviceRatio ** 2));
        const scale = Math.min(width / base.width * zoom, maxScale);
        const viewport = page.getViewport({ scale });
        const pixelRatio = layout === "pane" ? Math.min(2, Math.sqrt(pixelBudget / (viewport.width * viewport.height))) : deviceRatio;

        // Keep the current page visible while PDF.js draws the next frame.
        buffer = document.createElement("canvas");
        buffer.width = Math.ceil(viewport.width * pixelRatio);
        buffer.height = Math.ceil(viewport.height * pixelRatio);
        renderTask = page.render({ canvas: buffer, viewport, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0] });
        await renderTask.promise;
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas is unavailable.");
        canvas.width = buffer.width;
        canvas.height = buffer.height;
        const frameWidth = `${Math.max(1, Math.floor(viewport.width))}px`;
        if (pageRef.current) pageRef.current.style.width = zoom <= 1 ? `min(100%, ${frameWidth})` : frameWidth;
        context.drawImage(buffer, 0, 0);
        setRendered(current => current?.pdf === pdf && current.page === page ? current : { pdf, page });
      } catch (cause) {
        if (!cancelled && !(cause instanceof Error && cause.name === "RenderingCancelledException")) setError("This page could not be rendered. Try another page or refresh the preview.");
      } finally {
        if (buffer) buffer.width = 0;
        window.clearTimeout(progressTimer);
        if (!cancelled) setShowRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(progressTimer);
      renderTask?.cancel();
    };
  }, [pdf, pageNumber, width, zoom, loading, layout]);

  useEffect(() => {
    if (!visiblePage) return;
    let cancelled = false;
    void visiblePage.getTextContent().then(result => {
      if (cancelled) return;
      const text = result.items.map(item => "str" in item ? item.str : "").join(" ");
      setPageText({ page: visiblePage, content: result, text });
    }).catch(() => { /* The canvas remains usable if its text cannot be extracted. */ });
    return () => { cancelled = true; };
  }, [visiblePage]);

  function placeText(event?: MouseEvent<HTMLCanvasElement>) {
    if (!onPlaceText || !visiblePage || !canvasRef.current) return;
    const bounds = canvasRef.current.getBoundingClientRect();
    const viewport = visiblePage.getViewport({ scale: 1 });
    const horizontal = event ? (event.clientX - bounds.left) / bounds.width : .5;
    const vertical = event ? (event.clientY - bounds.top) / bounds.height : .5;
    const start = Math.max(4, Math.min(horizontal * viewport.width, viewport.width - 24));
    const baseline = Math.max(12, Math.min(vertical * viewport.height, viewport.height - 4));
    const [x, y] = viewport.convertToPdfPoint(start, baseline);
    const userUnit = visiblePage.userUnit;
    onPlaceText({ pageNumber: visiblePage.pageNumber, x, y, rotation: visiblePage.rotate,
      maxWidth: Math.max(12, viewport.width - start - 4) / userUnit,
      maxHeight: Math.max(0, viewport.height - baseline - 4) / userUnit });
  }

  return <div className="library-pdf-preview" aria-label={`PDF preview of ${name}`} aria-busy={!error && (awaitingFirstPage || showRendering)}>
    <div className="library-pdf-toolbar">
      <button type="button" aria-label="Previous PDF page" disabled={!pdf || loading || pageNumber <= 1} onClick={() => setPageNumber(page => page - 1)}><ChevronLeft /></button>
      <span aria-live="polite">{pdf ? `${pageNumber} / ${pdf.numPages}` : "PDF preview"}</span>
      <button type="button" aria-label="Next PDF page" disabled={!pdf || loading || pageNumber >= pdf.numPages} onClick={() => setPageNumber(page => page + 1)}><ChevronRight /></button>
      <span className="library-pdf-toolbar-divider" />
      <button type="button" aria-label="Zoom out PDF" disabled={!pdf || loading || zoom <= .5} onClick={() => setZoom(value => Math.max(.5, value - .25))}><Minus /></button>
      <button type="button" aria-label="Fit PDF to width" disabled={!pdf || loading} onClick={() => setZoom(1)} className="library-pdf-zoom">{Math.round(zoom * 100)}%</button>
      <button type="button" aria-label="Zoom in PDF" disabled={!pdf || loading || zoom >= 3} onClick={() => setZoom(value => Math.min(3, value + .25))}><Plus /></button>
    </div>
    <div ref={viewportRef} className="library-pdf-viewport">
      {awaitingFirstPage ? <div className="library-pdf-status" role="status"><Loader2 className="animate-spin" />Loading PDF…</div> : null}
      {error ? checkAccess ? <div className="library-pdf-status">
        <p role="alert">{error}</p>
        {error !== inaccessibleFile ? <button type="button" onClick={() => setAttempt(value => value + 1)}><RefreshCw />Retry preview</button> : null}
      </div> : <NotificationToast><p>{error}</p><button type="button" onClick={() => { setAttempt(value => value + 1); onRefresh?.(); }}><RefreshCw />Retry preview</button></NotificationToast> : null}
      <div ref={pageRef} className="library-pdf-page" hidden={!visiblePage || loading || !!error}>
        <canvas ref={canvasRef} role={onPlaceText ? "button" : "img"}
          aria-label={onPlaceText ? `${placementLabel} on page ${visiblePage?.pageNumber ?? pageNumber}` : `${name}, page ${visiblePage?.pageNumber ?? pageNumber}${pdf ? ` of ${pdf.numPages}` : ""}`}
          hidden={!visiblePage || loading || !!error} tabIndex={onPlaceText ? 0 : undefined} className={onPlaceText ? "cursor-crosshair" : undefined}
          onClick={onPlaceText ? placeText : undefined} onKeyDown={onPlaceText ? event => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            placeText();
          } : undefined} />
        {selectable && onSelectText && visiblePage && pageText?.page === visiblePage && pageWidth > 0 ?
          <SelectablePdfTextLayer page={visiblePage} content={pageText.content} pageWidth={pageWidth} onSelect={onSelectText} /> : null}
        {visiblePage && activeSelection && !textInput ?
          <PdfTextQuad viewport={visiblePage.getViewport({ scale: 1 })} anchor={activeSelection} className="library-pdf-selection" /> : null}
        {visiblePage && !loading && !error && pageWidth > 0 && editPoint && textInput ?
          <InlinePdfTextInput key={activeTextPoint ? `${activeTextPoint.pageNumber}:${activeTextPoint.x}:${activeTextPoint.y}` : `${activeSelection?.pageNumber}:${activeSelection?.itemIndex}:${activeSelection?.start}:${activeSelection?.end}`}
            viewport={visiblePage.getViewport({ scale: 1 })} pageWidth={pageWidth} point={editPoint}
            source={activeTextPoint ? undefined : activeSelection ?? undefined} input={textInput} toolbar={textToolbar} /> : null}
      </div>
      {!selectable && pageText && pageText.page === visiblePage && !error ? <p className="sr-only">{pageText.text}</p> : null}
    </div>
    {showRendering && visiblePage && !loading && !error ? <span className="library-pdf-rendering" role="status"><Loader2 className="animate-spin" />Rendering page…</span> : null}
  </div>;
}

function editableFormFields(objects: Map<string, object[]> | null): PdfFormField[] {
  if (!objects) return [];
  const fields: PdfFormField[] = [];
  for (const [name, widgets] of objects) {
    const field = widgets.find(candidate => {
      const widget = candidate as { type?: string; editable?: boolean; hidden?: boolean; password?: boolean } | null;
      return widget?.type === "text" && widget.editable && !widget.hidden && !widget.password;
    }) as { value?: unknown; multiline?: unknown; charLimit?: unknown } | undefined;
    if (!field || !name) continue;
    fields.push({ name, value: typeof field.value === "string" ? field.value : "",
      multiline: field.multiline === true, charLimit: typeof field.charLimit === "number" && field.charLimit > 0 ? field.charLimit : undefined });
  }
  return fields;
}

function SelectablePdfTextLayer({ page, content, pageWidth, onSelect }: {
  page: PDFPageProxy;
  content: PageTextContent;
  pageWidth: number;
  onSelect: (anchor: PdfTextAnchor | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let disposed = false;
    let layer: InstanceType<typeof import("pdfjs-dist/legacy/build/pdf.mjs")["TextLayer"]> | undefined;
    void import("pdfjs-dist/legacy/build/pdf.mjs").then(async ({ TextLayer }) => {
      if (disposed) return;
      layer = new TextLayer({ textContentSource: content, container: element, viewport: page.getViewport({ scale: 1 }) });
      await layer.render();
      if (disposed) return;
      let textIndex = 0;
      content.items.forEach((item, index) => {
        if (!("str" in item)) return;
        const span = layer?.textDivs[textIndex++];
        if (!span || !item.str.trim() || item.dir === "ttb") return;
        span.dataset.pdfTextIndex = String(index);
        span.setAttribute("role", "button");
        span.tabIndex = 0;
      });
    }).catch(() => { /* The PDF canvas remains usable if no text can be selected. */ });
    return () => {
      disposed = true;
      layer?.cancel();
      element.replaceChildren();
    };
  }, [page, content]);

  function choose(node: Node | null, range?: Range, position?: PdfUserPoint) {
    const element = node instanceof Element ? node : node?.parentElement;
    const run = element?.closest<HTMLElement>("[data-pdf-text-index]");
    if (!run) { onSelect(null); return; }
    const index = Number(run.dataset.pdfTextIndex);
    const anchor = pdfTextAnchor(page, content, index, run, range);
    if (anchor && position && run.firstChild instanceof Text) {
      const document = run.ownerDocument;
      const caret = document.caretPositionFromPoint?.(...position);
      const fallback = caret ? null : document.caretRangeFromPoint?.(...position);
      if (caret?.offsetNode === run.firstChild) anchor.caret = caret.offset;
      else if (fallback?.startContainer === run.firstChild) anchor.caret = fallback.startOffset;
      else anchor.caret = anchor.text.length;
    }
    onSelect(anchor);
  }

  function selectPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const selection = event.currentTarget.ownerDocument.getSelection();
    if (selection && !selection.isCollapsed && selection.rangeCount) {
      const range = selection.getRangeAt(0);
      if (event.currentTarget.contains(range.startContainer) && event.currentTarget.contains(range.endContainer)) {
        choose(range.startContainer === range.endContainer ? range.startContainer : null, range);
        return;
      }
    }
    choose(event.target as Node, undefined, [event.clientX, event.clientY]);
  }

  const viewport = page.getViewport({ scale: 1 });
  const scale = pageWidth / viewport.width * page.userUnit;
  return <div className="library-pdf-text-layer" ref={container} aria-label={`Selectable text on page ${page.pageNumber}`}
    style={{ "--total-scale-factor": scale } as CSSProperties} onPointerUp={selectPointer}
    onKeyDown={event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      choose(event.target as Node);
    }} />;
}

function textRangeRatios(node: Text, start: number, end: number) {
  const caret = node.ownerDocument.createRange();
  const caretCenter = (offset: number): PdfUserPoint => {
    caret.setStart(node, offset);
    caret.collapse(true);
    const { left, top, width, height } = caret.getBoundingClientRect();
    return [left + width / 2, top + height / 2];
  };
  const origin = caretCenter(0);
  const last = caretCenter(node.length);
  const dx = last[0] - origin[0];
  const dy = last[1] - origin[1];
  const length = dx * dx + dy * dy;
  if (!length) return null;
  const progress = (offset: number) => {
    const point = caretCenter(offset);
    return Math.max(0, Math.min(1, ((point[0] - origin[0]) * dx + (point[1] - origin[1]) * dy) / length));
  };
  return [progress(start), progress(end)] as const;
}

function availableTextWidth(
  page: PDFPageProxy, content: PageTextContent, index: number,
  x: number, y: number, dx: number, dy: number, selectedWidth: number, fontSize: number,
) {
  const [left, bottom, right, top] = page.view;
  const margin = Math.min(18, (right - left) * .04, (top - bottom) * .04);
  const widthToEdge = (position: number, direction: number, min: number, max: number) => {
    if (Math.abs(direction) < 1e-6) return Infinity;
    return ((direction > 0 ? max - margin : min + margin) - position) / direction;
  };
  let limit = Math.min(widthToEdge(x, dx, left, right), widthToEdge(y, dy, bottom, top));
  const baselineTolerance = Math.max(.75, fontSize * .15);
  for (let otherIndex = 0; otherIndex < content.items.length; otherIndex++) {
    const item = content.items[otherIndex];
    if (otherIndex === index || !("str" in item) || !item.str.trim() || item.dir === "ttb") continue;
    const [a, b, , , otherX, otherY] = item.transform;
    const advance = Math.hypot(a, b);
    if (!advance || (a * dx + b * dy) / advance < .995) continue;
    const deltaX = otherX - x;
    const deltaY = otherY - y;
    const ahead = deltaX * dx + deltaY * dy;
    if (ahead < selectedWidth - .5 || Math.abs(deltaY * dx - deltaX * dy) > baselineTolerance) continue;
    limit = Math.min(limit, ahead - Math.max(.5, fontSize * .06));
  }
  // Preserve at least the source region even when the author drew text into a page margin.
  return Math.max(selectedWidth, limit);
}

function pdfTextAnchor(page: PDFPageProxy, content: PageTextContent, index: number, run: HTMLElement, range?: Range): PdfTextAnchor | null {
  const item = content.items[index];
  if (!item || !("str" in item) || item.width <= 0 || item.transform.length !== 6) return null;
  const start = range ? range.startOffset : 0;
  const end = range ? range.endOffset : item.str.length;
  const text = item.str.slice(start, end);
  if (!text.trim()) return null;
  const [a, b, c, d, e, f] = item.transform;
  const advance = Math.hypot(a, b);
  const fontSize = Math.hypot(c, d);
  if (!advance || !fontSize) return null;
  const ratios = range && run.firstChild instanceof Text && item.dir === "ltr" ? textRangeRatios(run.firstChild, start, end) : [0, 1];
  if (!ratios || (range && item.dir !== "ltr") || ratios[1] <= ratios[0]) return null;
  const selectedWidth = (ratios[1] - ratios[0]) * item.width;
  const style = content.styles[item.fontName];
  const ascent = style?.ascent || .8;
  const descent = style?.descent || -.2;
  const dx = a / advance;
  const dy = b / advance;
  const x = e + dx * ratios[0] * item.width;
  const y = f + dy * ratios[0] * item.width;
  const maxWidth = end === item.str.length ? availableTextWidth(page, content, index, x, y, dx, dy, selectedWidth, fontSize) : selectedWidth;
  const corner = (advance: number, height: number): PdfUserPoint => [x + dx * advance + c * height, y + dy * advance + d * height];
  const font: { bold?: boolean; italic?: boolean; black?: boolean; fallbackName?: string; name?: string } | undefined =
    page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) : undefined;
  const fontName = font?.name ?? item.fontName;
  const familyName = font?.fallbackName || style?.fontFamily || "";
  const family = /mono|courier/i.test(familyName) ? "mono" : /sans/i.test(familyName) ? "sans" : /serif|times/i.test(familyName) ? "serif" : "sans";
  return { pageNumber: page.pageNumber, itemIndex: index, itemText: item.str, start, end, text,
    transform: [a, b, c, d, e, f], width: item.width, selectedWidth, maxWidth,
    x, y, fontSize, height: fontSize * (ascent - descent), rotation: Math.atan2(b, a) * 180 / Math.PI,
    quad: [corner(0, ascent), corner(selectedWidth, ascent), corner(0, descent), corner(selectedWidth, descent)],
    direction: item.dir, fontName, family, bold: Boolean(font?.bold || font?.black || /bold|black/i.test(fontName)),
    italic: Boolean(font?.italic || /italic|oblique/i.test(fontName)) };
}

const editFonts = { sans: "Arial, sans-serif", serif: '"Times New Roman", serif', mono: '"Courier New", monospace' };

function sourceTextTypeface(source: PdfTextAnchor) {
  // The PDF font name can contain a subset prefix and a PostScript style suffix.
  const font = source.fontName.replace(/^[A-Z]{6}\+/, "");
  const family = font.split(/[-_,]/, 1)[0]
    .replace(/(?:PS|MT)+$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2");
  const fallback = editFonts[source.family];
  let fontFamily = fallback;
  if (/^Inter$/i.test(family)) fontFamily = `"Document PDF Inter", ${fallback}`;
  else if (/^[A-Z][A-Za-z0-9 .]{1,58}$/.test(family)) fontFamily = `"${family}", ${fallback}`;
  const fontWeight = /black|heavy/i.test(font) ? 900 : /semi.?bold|demi.?bold/i.test(font) ? 600 : source.bold ? 700 :
    /medium/i.test(font) ? 500 : /light/i.test(font) ? 300 : 400;
  return { fontFamily, fontWeight };
}

function InlinePdfTextInput({ viewport, pageWidth, point, source, input, toolbar }: {
  viewport: PageViewport;
  pageWidth: number;
  point: PdfPagePoint;
  source?: PdfTextAnchor;
  input: PdfTextInput;
  toolbar?: ReactNode;
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const submitting = useRef(false);
  const scale = pageWidth / viewport.width;
  const unitScale = Math.hypot(viewport.transform[0], viewport.transform[1]) * scale;
  const project = (x: number, y: number) => viewport.convertToViewportPoint(x, y).map(value => value * scale);
  const [baselineX, baselineY] = project(point.x, point.y);
  const angle = viewport.rotation - point.rotation;
  const angleRadians = angle * Math.PI / 180;
  const preserveSource = Boolean(source && !input.styleChanged && input.value === source.text);
  const requestedStyle = input.styleChanged || !source ? input.style : undefined;
  const sourceTypeface = source ? sourceTextTypeface(source) : undefined;
  const fontSize = (requestedStyle?.size ?? source?.fontSize ?? 11) * unitScale;
  const sourceTop = source ? project(...source.quad[0]) : undefined;
  const ascent = Math.max(fontSize * .8, sourceTop ? Math.hypot(baselineX - sourceTop[0], baselineY - sourceTop[1]) : 0);
  const minimumWidth = source ? source.selectedWidth * unitScale + 2 : 120;
  const style: CSSProperties = {
    left: baselineX + Math.sin(angleRadians) * ascent,
    top: baselineY - Math.cos(angleRadians) * ascent,
    transform: `rotate(${angle}deg)`,
    minWidth: minimumWidth,
    maxWidth: Math.max(minimumWidth, point.maxWidth * unitScale),
    height: Math.max(fontSize * 1.2, (source?.height ?? 0) * unitScale),
    color: preserveSource ? "transparent" : requestedStyle?.color ?? input.style?.color ?? "#222222",
    fontSize,
    fontFamily: requestedStyle && requestedStyle.family !== source?.family ? editFonts[requestedStyle.family] : sourceTypeface?.fontFamily ?? editFonts.sans,
    fontWeight: requestedStyle && requestedStyle.bold !== source?.bold ? (requestedStyle.bold ? 700 : 400) : sourceTypeface?.fontWeight ?? 400,
    fontStyle: (requestedStyle?.italic ?? source?.italic) ? "italic" : "normal",
  };

  const focusField = useEffectEvent(() => {
    const field = fieldRef.current;
    if (!field || input.preserveFocus) return;
    field.focus({ preventScroll: true });
    if (source && source.caret === undefined) field.select();
    else {
      const caret = Math.min(field.value.length, source?.caret ?? field.value.length);
      field.setSelectionRange(caret, caret);
    }
    input.onSelect?.(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  });
  useLayoutEffect(() => { focusField(); }, []);

  useLayoutEffect(() => {
    const controls = toolbarRef.current;
    const field = fieldRef.current;
    const frame = field?.closest<HTMLElement>(".library-pdf-page");
    const scrollArea = frame?.closest<HTMLElement>(".library-pdf-viewport");
    if (!controls || !field || !frame || !scrollArea) return;
    const measure = field.ownerDocument.createElement("canvas").getContext("2d");

    function positionToolbar() {
      if (!controls || !field || !frame || !scrollArea) return;
      const viewportBounds = scrollArea.getBoundingClientRect();
      const pageBounds = frame.getBoundingClientRect();
      const fieldBounds = field.getBoundingClientRect();
      const visibleLeft = Math.max(pageBounds.left, viewportBounds.left) + 5;
      const visibleRight = Math.min(pageBounds.right, viewportBounds.right) - 5;
      controls.style.maxWidth = `${Math.max(0, visibleRight - visibleLeft)}px`;
      const toolbarWidth = controls.offsetWidth;
      const toolbarHeight = controls.offsetHeight;
      let center = fieldBounds.left + Math.min(fieldBounds.width, visibleRight - visibleLeft) / 2;
      const start = field.selectionStart;
      const end = field.selectionEnd;
      if (measure && angle % 360 === 0 && start !== null && end !== null && start !== end) {
        const typography = getComputedStyle(field);
        measure.font = `${typography.fontStyle} ${typography.fontWeight} ${typography.fontSize} ${typography.fontFamily}`;
        const before = measure.measureText(field.value.slice(0, start)).width;
        const selected = measure.measureText(field.value.slice(start, end)).width;
        center = fieldBounds.left + Math.max(0, Math.min(fieldBounds.width, before + selected / 2 - field.scrollLeft));
      }
      const centered = center - toolbarWidth / 2;
      const left = Math.max(visibleLeft, Math.min(centered, visibleRight - toolbarWidth));
      const above = fieldBounds.top - toolbarHeight - 6;
      const top = above >= Math.max(pageBounds.top, viewportBounds.top) + 4 ? above : fieldBounds.bottom + 6;
      controls.style.left = `${left - pageBounds.left}px`;
      controls.style.top = `${top - pageBounds.top}px`;
    }

    positionToolbar();
    const observer = new ResizeObserver(positionToolbar);
    observer.observe(controls);
    observer.observe(field);
    observer.observe(scrollArea);
    scrollArea.addEventListener("scroll", positionToolbar, { passive: true });
    return () => {
      observer.disconnect();
      scrollArea.removeEventListener("scroll", positionToolbar);
    };
  }, [toolbar, pageWidth, baselineX, baselineY, angle]);

  function finish(commit: boolean) {
    if (submitting.current) return;
    submitting.current = true;
    queueMicrotask(() => { submitting.current = false; });
    if (commit) input.onCommit(fieldRef.current?.value ?? input.value);
    else input.onCancel();
  }

  return <div className="library-pdf-inline-editor"
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) finish(true);
    }}
    onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      } else if (event.key === "Enter" && event.target === fieldRef.current) {
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      }
    }}>
    {source && !preserveSource ? <PdfTextQuad viewport={viewport} anchor={source} className="library-pdf-inline-mask" /> : null}
    <input ref={fieldRef} className="library-pdf-inline-field" type="text" aria-label={source ? "Edit PDF text" : "Type PDF text"}
      data-source-visible={preserveSource || undefined} style={style} value={input.value} spellCheck={false} onChange={event => input.onChange(event.currentTarget.value)}
      onSelect={event => input.onSelect?.(event.currentTarget.selectionStart ?? 0, event.currentTarget.selectionEnd ?? 0)}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
    {toolbar ? <div ref={toolbarRef} className="library-pdf-inline-toolbar">{toolbar}</div> : null}
  </div>;
}

function PdfTextQuad({ viewport, anchor, className }: {
  viewport: PageViewport;
  anchor: PdfTextAnchor;
  className: string;
}) {
  const [topLeft, topRight, bottomLeft, bottomRight] = anchor.quad;
  return <svg className={className} aria-hidden="true" viewBox={`0 0 ${viewport.width} ${viewport.height}`} preserveAspectRatio="none">
    <polygon points={[topLeft, topRight, bottomRight, bottomLeft].map(([x, y]) => viewport.convertToViewportPoint(x, y).join(",")).join(" ")} />
  </svg>;
}
