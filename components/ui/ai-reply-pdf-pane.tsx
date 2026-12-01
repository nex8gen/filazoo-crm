"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { FileText, Plus, X } from "lucide-react";
import type { DocumentPdfView } from "@/components/document-pdf-preview";
import { useLanguage } from "@/components/language-provider";
import { ReplyPdfDownloadButton, type ReplyPdfPreview } from "@/components/ui/ai-reply-files";
import { Button } from "@/components/ui/button";
import { PdfEditorPreview, type ReplyPdfDraft } from "@/components/ui/pdf-editor-preview";
import type { ReplyPdfDocument } from "@/lib/ai/reply-pdf-document";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type ReplyPdfTab = { id: string; pdf: ReplyPdfPreview };

function focusTab(button: HTMLButtonElement | undefined) {
  button?.focus({ preventScroll: true });
  button?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

export function AiReplyPdfPane({ tabs, activeTabId, availableFiles, id, onSelectTab, onOpenTab, onCloseTab, onClose, onAccessLost }: {
  tabs: readonly ReplyPdfTab[];
  activeTabId: string;
  availableFiles: readonly ReplyPdfTab[];
  id: string;
  onSelectTab: (id: string) => void;
  onOpenTab: (tab: ReplyPdfTab) => void;
  onCloseTab: (id: string) => void;
  onClose: () => void;
  onAccessLost: () => void;
}) {
  const { t } = useLanguage();
  const tabButtons = useRef(new Map<string, HTMLButtonElement>());
  const [views, setViews] = useState(() => new Map<string, DocumentPdfView>());
  const [editingTabs, setEditingTabs] = useState(() => new Set<string>());
  const [editedFiles, setEditedFiles] = useState(() => new Map<string, Uint8Array>());
  const [replyDrafts, setReplyDrafts] = useState(() => new Map<string, ReplyPdfDraft>());
  const [editorActions, setEditorActions] = useState<HTMLDivElement | null>(null);
  const menuSelection = useRef<string | null>(null);
  useLayoutEffect(() => { focusTab(tabButtons.current.get(activeTabId)); }, [activeTabId]);

  const activeTab = tabs.find(tab => tab.id === activeTabId);
  if (!activeTab) return null;
  const pdf = activeTab.pdf;
  const otherFiles = availableFiles.filter(file => file.id !== activeTabId);
  const source = pdf.path ? { url: pdf.path } : { inlineFile: pdf.inlineFile ?? "" };
  const editorFile = pdf.path ? { kind: "reply", name: pdf.name, format: "pdf", path: pdf.path } as const
    : { kind: "inline", name: pdf.name, format: "pdf", inlineFile: pdf.inlineFile ?? "" } as const;
  const editing = editingTabs.has(activeTabId);

  function setEditing(tabId: string, value: boolean) {
    setEditingTabs(previous => {
      const next = new Set(previous);
      if (value) next.add(tabId);
      else next.delete(tabId);
      return next;
    });
  }

  function closeTab(index: number) {
    const tabId = tabs[index].id;
    const focusId = tabId === activeTabId ? (tabs[index + 1] ?? tabs[index - 1])?.id : activeTabId;
    if (focusId) focusTab(tabButtons.current.get(focusId));
    setViews(current => {
      if (!current.has(tabId)) return current;
      const next = new Map(current);
      next.delete(tabId);
      return next;
    });
    setEditing(tabId, false);
    setEditedFiles(current => {
      if (!current.has(tabId)) return current;
      const next = new Map(current);
      next.delete(tabId);
      return next;
    });
    setReplyDrafts(current => {
      if (!current.has(tabId)) return current;
      const next = new Map(current);
      next.delete(tabId);
      return next;
    });
    onCloseTab(tabId);
  }

  function rememberView(tabId: string, view: DocumentPdfView) {
    setViews(current => {
      const saved = current.get(tabId);
      return saved?.pageNumber === view.pageNumber && saved.zoom === view.zoom ? current : new Map(current).set(tabId, view);
    });
  }

  function rememberReplyDraft(tabId: string, document: ReplyPdfDocument, exported: boolean) {
    setReplyDrafts(current => {
      const previous = current.get(tabId);
      const next = exported ? { document: previous?.document ?? document, exported: document } : { document, exported: previous?.exported };
      return new Map(current).set(tabId, next);
    });
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "Delete") {
      event.preventDefault();
      closeTab(index);
      return;
    }
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
      : event.key === "ArrowRight" ? (index + 1) % tabs.length : undefined;
    if (next === undefined) return;
    event.preventDefault();
    onSelectTab(tabs[next].id);
  }

  return <aside id={id} aria-label={t("PDF preview")} className="workspace-ai-pdf-preview" onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing) setEditing(activeTabId, false);
    else onClose();
  }}>
    <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border bg-background px-1.5">
      <div role="tablist" aria-label={t("PDF tabs")} className="workspace-ai-pdf-tab-list flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:thin]">
        {tabs.map((tab, index) => {
          const selected = tab.id === activeTabId;
          const closeLabel = `${t("Close tab")} ${tab.pdf.name}`;
          return <div key={tab.id} role="presentation" className={`flex h-8 min-w-28 max-w-48 flex-[0_1_12rem] items-center rounded-lg border pe-0.5 ${selected ? "border-border bg-background text-foreground shadow-xs" : "border-transparent text-muted-foreground hover:bg-muted"}`}>
            <button ref={node => { if (node) tabButtons.current.set(tab.id, node); else tabButtons.current.delete(tab.id); }}
              type="button" id={`${id}-tab-${tab.id}`} role="tab" aria-selected={selected} aria-controls={`${id}-panel-${tab.id}`} tabIndex={selected ? 0 : -1}
              className="workspace-ai-pdf-tab flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md text-left text-xs font-medium focus-visible:outline-offset-[-2px]"
              title={tab.pdf.name} onClick={() => onSelectTab(tab.id)} onKeyDown={event => onTabKeyDown(event, index)}>
              <FileText aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate" data-no-translate>{tab.pdf.name}</span>
            </button>
            <button type="button" className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-offset-[-2px]"
              aria-label={closeLabel} title={closeLabel} tabIndex={selected ? 0 : -1} onClick={() => closeTab(index)}>
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </div>;
        })}
      </div>
      {otherFiles.length ? <DropdownMenu onOpenChange={open => { if (open) menuSelection.current = null; }}>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" />} aria-label={t("Open PDF")} title={t("Open PDF")}>
          <Plus aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" positionerClassName="z-[80]" className="w-64" finalFocus={() => menuSelection.current ? tabButtons.current.get(menuSelection.current) ?? false : true}>
          {otherFiles.map(file => <DropdownMenuItem key={file.id} title={file.pdf.name} className="min-w-0" onClick={() => { menuSelection.current = file.id; onOpenTab(file); }}>
            <FileText aria-hidden="true" className="text-muted-foreground" />
            <span className="truncate" data-no-translate>{file.pdf.name}</span>
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu> : null}
      <div ref={setEditorActions} className="shrink-0" />
      <ReplyPdfDownloadButton key={activeTabId} pdf={pdf} onAccessLost={onAccessLost} />
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Close preview")} title={t("Close preview")} onClick={onClose}>
        <X aria-hidden="true" />
      </Button>
    </header>
    {tabs.map(tab => {
      const selected = tab.id === activeTabId;
      return <div key={tab.id} id={`${id}-panel-${tab.id}`} role="tabpanel" aria-labelledby={`${id}-tab-${tab.id}`} hidden={!selected} tabIndex={selected ? 0 : -1} className={selected ? "flex min-h-0 flex-1 flex-col" : undefined}>
        {selected ? <PdfEditorPreview original={source} file={editorFile} layout="pane" initialView={views.get(tab.id)}
          onViewChange={view => rememberView(tab.id, view)} onAccessLost={onAccessLost} editing={editing} editedBytes={editedFiles.get(tab.id)}
          replyDraft={replyDrafts.get(tab.id)} onReplyDraft={(document, exported) => rememberReplyDraft(tab.id, document, exported)}
          actionsHost={editorActions} onStart={() => setEditing(tab.id, true)}
          onEdit={bytes => setEditedFiles(current => new Map(current).set(tab.id, bytes))} onDone={() => setEditing(tab.id, false)} /> : null}
      </div>;
    })}
  </aside>;
}
