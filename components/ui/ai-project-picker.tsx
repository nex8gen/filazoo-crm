"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, FolderOpen, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AiProjectList } from "@/components/use-ai-projects";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";
import { aiProjectNameLimit, type AiProject } from "@/lib/ai/projects";

export function AiProjectPicker({ list, selected, createOnly = false, onSelect, onCreated, onClose }: {
  list: AiProjectList;
  selected: AiProject | null;
  createOnly?: boolean;
  onSelect: (project: AiProject | null) => void;
  onCreated: (project: AiProject) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [creating, setCreating] = useState(false);
  const creationRequest = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    (createOnly ? nameRef.current : panelRef.current)?.focus();
    return () => creationRequest.current?.abort();
  }, [createOnly]);

  async function createProject() {
    const name = projectName.trim();
    if (!name || creationRequest.current) return;
    const controller = new AbortController();
    creationRequest.current = controller;
    setCreating(true);
    setCreationError(null);
    try {
      const result = await requestHistoryJson("/api/ai/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }), signal: controller.signal });
      if (!controller.signal.aborted) onCreated(result.project as AiProject);
    } catch (reason) {
      if (!controller.signal.aborted) setCreationError(reason instanceof HistoryHttpError ? reason.message : "Unable to create a project.");
    } finally {
      creationRequest.current = null;
      if (!controller.signal.aborted) setCreating(false);
    }
  }

  return <section ref={panelRef} aria-labelledby={headingId} tabIndex={-1} className="grid min-w-0 gap-3 rounded-2xl border border-border/80 bg-card p-3 text-sm outline-none" onKeyDown={event => {
    if (event.key === "Escape" && !creating) {
      event.stopPropagation();
      onClose();
    }
  }}>
      <header className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="flex items-center gap-2 font-semibold"><FolderOpen aria-hidden="true" className="size-4 text-ai-foreground" />{createOnly ? "Create project" : "Projects"}</h2>
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Close" disabled={creating} onClick={onClose}><X aria-hidden="true" /></Button>
      </header>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void createProject(); }}>
        <label className="grid min-w-0 flex-[1_1_9rem] gap-1.5">
          <span>Project name</span>
          <Input ref={nameRef} value={projectName} onChange={event => setProjectName(event.target.value)} maxLength={aiProjectNameLimit} disabled={creating} required />
        </label>
        <Button type="submit" disabled={creating || !projectName.trim()}>Create project</Button>
      </form>
      {creationError ? <p role="alert" className="text-sm text-destructive">{creationError}</p> : null}
      {!createOnly ? <div aria-busy={list.loading} className="max-h-48 overflow-y-auto overscroll-contain">
        {list.projects.map(project => <button key={project.id} type="button" disabled={creating} aria-current={project.id === selected?.id || undefined} onClick={() => onSelect(project)} className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
          <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span data-no-translate className="flex-1 truncate">{project.name}</span>
          {project.id === selected?.id ? <Check aria-hidden="true" className="size-4 shrink-0 text-ai-foreground" /> : null}
        </button>)}
        {list.loading ? <p role="status" className="p-2 text-muted-foreground">Loading projects</p> : null}
        {list.error ? <div className="space-y-1 p-2"><p role="alert" className="text-destructive">{list.error}</p><Button type="button" size="sm" variant="ghost" onClick={list.retry}>Retry</Button></div> : null}
        {!list.loading && !list.error && list.projects.length === 0 ? <p className="p-2 text-muted-foreground">No projects yet.</p> : null}
        {list.hasMore && !list.loading && !list.error ? <Button type="button" variant="ghost" size="sm" onClick={list.loadMore}>Load more projects</Button> : null}
      </div> : null}
      {!createOnly && selected ? <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={creating} onClick={() => onSelect(null)}>Leave project</Button> : null}
  </section>;
}
