"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import TextStyle from "@tiptap/extension-text-style";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Italic } from "lucide-react";
import type { ReplyPdfDocument } from "@/lib/ai/reply-pdf-document";
import "./reply-pdf-document-editor.css";

type DocumentImage = { src: string; alt?: string; width?: number; height?: number };

export type ReplyPdfEditorCommands = {
  insertText: () => void;
  insertImage: (image: DocumentImage) => void;
};

type Props = {
  document: ReplyPdfDocument;
  onDocumentChange: (document: ReplyPdfDocument) => void;
  commandsRef: RefObject<ReplyPdfEditorCommands | null>;
  disabled?: boolean;
};

const fontFamilies = ["Inter", "Arial", "Helvetica", "serif", "Times New Roman", "Times", "monospace", "Courier New", "Courier", "sans-serif"];
const commonFontSizes = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72];
const pageWidth = 210 * 96 / 25.4;

function validSize(value: unknown) {
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?(?:px|pt)$/.test(value)) return null;
  const points = parseFloat(value) * (value.endsWith("px") ? .75 : 1);
  return points >= 4 && points <= 144 ? points : null;
}

const PdfTextStyle = TextStyle.extend({
  addAttributes() {
    return {
      fontFamily: {
        default: null,
        renderHTML: ({ fontFamily }) => fontFamilies.includes(fontFamily)
          ? { style: `font-family: ${fontFamily === "Inter" ? '"Reply PDF Inter", Arial, sans-serif' : fontFamily}` } : {},
      },
      fontSize: {
        default: null,
        renderHTML: ({ fontSize }) => validSize(fontSize) === null ? {} : { style: `font-size: ${fontSize}` },
      },
      color: {
        default: null,
        renderHTML: ({ color }) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? { style: `color: ${color}` } : {},
      },
    };
  },
});

const PdfImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), width: { default: null }, height: { default: null } };
  },
}).configure({ allowBase64: true });

const extensions = [
  StarterKit.configure({ code: false, strike: false, horizontalRule: false }),
  PdfTextStyle,
  PdfImage,
];

function readEditorDocument(editor: Editor) {
  function cleanNode(node: JSONContent): JSONContent {
    // The source renderer stores numbering starts, but not Tiptap's extra list type.
    const attrs = node.type === "orderedList" ? { attrs: { start: node.attrs?.start } } : {};
    if (node.type === "hardBreak") return { type: "hardBreak" };
    return node.content ? { ...node, ...attrs, content: node.content.map(cleanNode) } : { ...node, ...attrs };
  }
  return cleanNode(editor.getJSON()) as ReplyPdfDocument;
}

function pastePlainText(view: EditorView, event: ClipboardEvent) {
  const text = event.clipboardData?.getData("text/plain")
    .replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (!text) return true;
  const { state } = view;
  if (!text.includes("\n") || state.selection.$from.parent.type.spec.code) {
    view.dispatch(state.tr.insertText(text).scrollIntoView());
  } else {
    const marks = state.storedMarks ?? state.selection.$from.marks();
    const paragraphs = text.split("\n").map(line => state.schema.nodes.paragraph.create(null, line ? state.schema.text(line, marks) : null));
    const slice = Slice.maxOpen(Fragment.fromArray(paragraphs));
    view.dispatch(state.tr.replaceSelection(slice).scrollIntoView());
  }
  return true;
}

export function ReplyPdfDocumentEditor({ document, onDocumentChange, commandsRef, disabled = false }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [initialDocument] = useState(() => document);
  const editor = useEditor({
    extensions,
    content: initialDocument,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editable: !disabled,
    editorProps: {
      attributes: { role: "textbox", "aria-label": "Edit PDF document", "aria-multiline": "true" },
      handlePaste: pastePlainText,
      handleDrop: (_view, _event, _slice, moved) => !moved,
    },
    onUpdate: ({ editor, transaction }) => {
      if (transaction.docChanged) onDocumentChange(readEditorDocument(editor));
    },
  });

  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);

  useEffect(() => {
    if (!editor) return;
    const commands: ReplyPdfEditorCommands = {
      insertText() {
        if (!editor.isEditable) return;
        const { $to } = editor.state.selection;
        const chain = editor.chain().focus();
        if ($to.parent.isTextblock && !$to.parent.content.size) chain.run();
        else chain.insertContentAt($to.depth ? $to.after(1) : $to.pos, { type: "paragraph" }).run();
      },
      insertImage({ src, alt, width, height }) {
        if (!editor.isEditable || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) return;
        editor.chain().focus().insertContent({ type: "image", attrs: { src, alt, width, height } }).run();
      },
    };
    commandsRef.current = commands;
    return () => { if (commandsRef.current === commands) commandsRef.current = null; };
  }, [editor, commandsRef]);

  useEffect(() => {
    const container = viewport.current;
    const page = paper.current;
    if (!container || !page) return;
    const fit = () => {
      const width = container.clientWidth - 24;
      if (width > 0) page.style.zoom = Math.min(1, width / pageWidth).toString();
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(container);
    return () => resize.disconnect();
  }, []);

  return <div className="reply-pdf-document-editor">
    <div ref={viewport} className="reply-pdf-document-scroll">
      <section ref={paper} className="reply-pdf-document-paper" aria-label="Document">
        <div className="reply-pdf-document-wordmark" aria-hidden="true">NewAI</div>
        <EditorContent editor={editor} />
      </section>
    </div>
    {editor && !disabled ? <DocumentFormatting editor={editor} /> : null}
  </div>;
}

function DocumentFormatting({ editor }: { editor: Editor }) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const active = useEditorState({ editor, selector: ({ editor }) => {
    const { fontFamily, fontSize, color } = editor.getAttributes("textStyle");
    const heading = editor.getAttributes("heading").level;
    return { fontFamily: typeof fontFamily === "string" ? fontFamily : "Inter",
      fontSize: validSize(fontSize) ?? (heading === 1 ? 24 : heading ? 13 : 11),
      color: typeof color === "string" && color.length === 7 ? color : "#17232d",
      bold: editor.isActive("bold"), italic: editor.isActive("italic") };
  } });
  const sizes = commonFontSizes.includes(active.fontSize) ? commonFontSizes : [...commonFontSizes, active.fontSize].sort((first, second) => first - second);
  const formatting = (attrs: Record<string, string>) => editor.chain().focus().setMark("textStyle", attrs).run();
  useEffect(() => {
    const toolbar = toolbarRef.current;
    const container = toolbar?.parentElement;
    if (!toolbar || !container) return;
    let frame = 0;
    const place = () => {
      if (editor.isDestroyed) return;
      const { from, to, empty } = editor.state.selection;
      if (empty || editor.view.composing || (!editor.view.hasFocus() && !toolbar.contains(toolbar.ownerDocument.activeElement))) {
        toolbar.hidden = true;
        return;
      }
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      const bounds = container.getBoundingClientRect();
      const anchor = start.bottom >= bounds.top && start.top <= bounds.bottom ? start : end;
      if (anchor.bottom < bounds.top || anchor.top > bounds.bottom) { toolbar.hidden = true; return; }
      toolbar.hidden = false;
      const sameLine = Math.abs(start.top - end.top) < 2;
      const center = sameLine ? (start.left + end.right) / 2 : anchor.left;
      const left = Math.max(8, Math.min(center - bounds.left - toolbar.offsetWidth / 2, bounds.width - toolbar.offsetWidth - 8));
      const above = anchor.top - bounds.top - toolbar.offsetHeight - 6;
      const below = anchor.bottom - bounds.top + 6;
      toolbar.style.left = `${left}px`;
      toolbar.style.top = `${above >= 8 ? above : Math.max(8, Math.min(below, bounds.height - toolbar.offsetHeight - 8))}px`;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    editor.on("transaction", schedule);
    editor.on("focus", schedule);
    editor.on("blur", schedule);
    container.addEventListener("scroll", schedule, { capture: true, passive: true });
    container.addEventListener("focusout", schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      container.removeEventListener("scroll", schedule, true);
      container.removeEventListener("focusout", schedule);
      editor.off("transaction", schedule);
      editor.off("focus", schedule);
      editor.off("blur", schedule);
    };
  }, [editor]);
  return <div ref={toolbarRef} className="reply-pdf-document-format" role="toolbar" aria-label="Text formatting" hidden>
      <div className="reply-pdf-document-format-row">
        <select aria-label="Font family" value={active.fontFamily} onChange={event => formatting({ fontFamily: event.currentTarget.value })}>
          {fontFamilies.map(family => <option key={family} value={family}>{family}</option>)}
        </select>
        <select aria-label="Font size" value={active.fontSize} onChange={event => formatting({ fontSize: `${event.currentTarget.value}pt` })}>
          {sizes.map(size => <option key={size} value={size}>{size}</option>)}
        </select>
      </div>
      <div className="reply-pdf-document-format-row">
        <button type="button" aria-label="Bold" aria-pressed={active.bold} title="Bold" onMouseDown={event => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleBold().run()}><Bold aria-hidden="true" /></button>
        <button type="button" aria-label="Italic" aria-pressed={active.italic} title="Italic" onMouseDown={event => event.preventDefault()}
          onClick={() => editor.chain().focus().toggleItalic().run()}><Italic aria-hidden="true" /></button>
        <input type="color" aria-label="Text color" value={active.color} onChange={event => formatting({ color: event.currentTarget.value })} />
      </div>
    </div>;
}
