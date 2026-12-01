"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, FolderOpen, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";
import { aiProjectNameLimit, type AiProject } from "@/lib/ai/projects";

export function AiProjectPicker({ selected, onSelect, onClose }: {
  selected: AiProject | null;
  onSelect: (project: AiProject | null) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const [projects, setProjects] = useState<AiProject[]>([]);
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [creating, setCreating] = useState(false);
  const createLock = useRef(false);

  useEffect(() => { panelRef.current?.focus(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await requestHistoryJson(`/api/ai/projects?offset=${offset}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const page = result.projects as AiProject[];
        setProjects(previous => offset ? [...new Map([...previous, ...page].map(project => [project.id, project])).values()] : page);
        setNextOffset(typeof result.nextOffset === "number" ? result.nextOffset : null);
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(reason instanceof HistoryHttpError ? reason.message : "Unable to load your projects.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [offset, retry]);

  async function createProject() {
    const name = projectName.trim();
    if (!name || createLock.current) return;
    createLock.current = true;
    setCreating(true);
    setCreationError(null);
    try {
      const result = await requestHistoryJson("/api/ai/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      onSelect(result.project as AiProject);
    } catch (reason) {
      setCreationError(reason instanceof HistoryHttpError ? reason.message : "Unable to create a project.");
    } finally {
      createLock.current = false;
      setCreating(false);
    }
  }

  return <section ref={panelRef} aria-labelledby={headingId} tabIndex={-1} className="grid min-w-0 gap-3 rounded-2xl border border-border/80 bg-card p-3 text-sm outline-none" onKeyDown={event => {
    if (event.key === "Escape" && !creating) {
      event.stopPropagation();
      onClose();
    }
  }}>
      <header className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="flex items-center gap-2 font-semibold"><FolderOpen aria-hidden="true" className="size-4 text-ai-foreground" />Projects</h2>
        <Button type="button" size="icon-xs" variant="ghost" aria-label="Close" disabled={creating} onClick={onClose}><X aria-hidden="true" /></Button>
      </header>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void createProject(); }}>
        <label className="grid min-w-0 flex-[1_1_9rem] gap-1.5">
          <span>Project name</span>
          <Input value={projectName} onChange={event => setProjectName(event.target.value)} maxLength={aiProjectNameLimit} disabled={creating} required />
        </label>
        <Button type="submit" disabled={creating || !projectName.trim()}>Create project</Button>
      </form>
      {creationError ? <p role="alert" className="text-sm text-destructive">{creationError}</p> : null}
      <div aria-busy={loading} className="max-h-48 overflow-y-auto overscroll-contain">
        {projects.map(project => <button key={project.id} type="button" disabled={creating} aria-current={project.id === selected?.id || undefined} onClick={() => onSelect(project)} className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
          <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span data-no-translate className="flex-1 truncate">{project.name}</span>
          {project.id === selected?.id ? <Check aria-hidden="true" className="size-4 shrink-0 text-ai-foreground" /> : null}
        </button>)}
        {loading ? <p role="status" className="p-2 text-muted-foreground">Loading projects</p> : null}
        {loadError ? <div className="space-y-1 p-2"><p role="alert" className="text-destructive">{loadError}</p><Button type="button" size="sm" variant="ghost" onClick={() => { setLoadError(null); setLoading(true); setRetry(value => value + 1); }}>Retry</Button></div> : null}
        {!loading && !loadError && projects.length === 0 ? <p className="p-2 text-muted-foreground">No projects yet.</p> : null}
        {nextOffset !== null && !loading && !loadError ? <Button type="button" variant="ghost" size="sm" onClick={() => { setLoading(true); setOffset(nextOffset); }}>Load more projects</Button> : null}
      </div>
      {selected ? <Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={creating} onClick={() => onSelect(null)}>Leave project</Button> : null}
  </section>;
}
