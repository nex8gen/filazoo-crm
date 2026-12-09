"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, ChevronDown, Download, ExternalLink, FileText, FolderOpen, Link2, LoaderCircle, StickyNote, Trash2, Upload, X } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";
import {
  aiProjectInstructionsLimit, aiProjectNameLimit, aiProjectResourceContentLimit, aiProjectResourceFileAccept,
  aiProjectResourceFileBytes, aiProjectResourceLimit, aiProjectResourceNameLimit, aiProjectResourceUrlLimit,
  type AiProject, type AiProjectDetail, type AiProjectResource,
} from "@/lib/ai/projects";

type SourceKind = "note" | "link";
type ProjectDraft = { name: string; instructions: string };
type ProjectSettingsProps = { project: AiProject; onUpdate: (project: AiProject) => void; onClose: () => void };

const jsonHeaders = { "Content-Type": "application/json" };
const fieldClass = "grid min-w-0 gap-1.5 text-sm font-medium";

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof HistoryHttpError ? reason.message : fallback;
}

function referenceUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function SourceForm({ kind, busy, onAdd, onCancel }: {
  kind: SourceKind;
  busy: boolean;
  onAdd: (source: { kind: SourceKind; name: string; content: string; url?: string }) => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [content, setContent] = useState("");
  const [invalidUrl, setInvalidUrl] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const urlError = useId();
  const contentId = useId();
  const contentHelpId = useId();
  const link = kind === "link";
  useEffect(() => { firstField.current?.focus({ preventScroll: true }); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (link) {
      const parsed = referenceUrl(url);
      if (!parsed) { setInvalidUrl(true); firstField.current?.focus(); return; }
      onAdd({ kind, name: name.trim() || parsed.hostname.slice(0, aiProjectResourceNameLimit), url: url.trim(), content: content.trim() });
    } else if (name.trim() && content.trim()) {
      onAdd({ kind, name: name.trim(), content: content.trim() });
    }
  }

  return <form onSubmit={submit} className="grid gap-3 rounded-xl border border-border bg-muted/35 p-3">
    {link ? <label className={fieldClass}>
      <span>{t("Reference URL")}</span>
      <Input ref={firstField} type="url" value={url} required disabled={busy} maxLength={aiProjectResourceUrlLimit} placeholder="https://example.com"
        onChange={event => { setUrl(event.target.value); setInvalidUrl(false); }} aria-invalid={invalidUrl || undefined} aria-describedby={invalidUrl ? urlError : undefined} />
      {invalidUrl ? <span id={urlError} className="text-xs text-destructive">{t("Enter an HTTP or HTTPS link.")}</span> : null}
    </label> : null}
    <label className={fieldClass}>
      <span>{t(link ? "Source name (optional)" : "Source name")}</span>
      <Input ref={link ? undefined : firstField} value={name} onChange={event => setName(event.target.value)} required={!link}
        maxLength={aiProjectResourceNameLimit} disabled={busy} />
    </label>
    <div className={fieldClass}>
      <label htmlFor={contentId}>{t(link ? "Reference text (optional)" : "Note")}</label>
      <Textarea id={contentId} value={content} onChange={event => setContent(event.target.value)} required={!link} maxLength={aiProjectResourceContentLimit}
        disabled={busy} rows={3} className="max-h-48 min-h-20" aria-describedby={link ? contentHelpId : undefined} />
      {link ? <p id={contentHelpId} className="text-xs font-normal text-muted-foreground">{t("Paste the relevant excerpt to make it available in project chats.")}</p> : null}
    </div>
    <div className="flex justify-end gap-2">
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{t("Cancel")}</Button>
      <Button type="submit" size="sm" disabled={busy || (link ? !url.trim() : !name.trim() || !content.trim())}>
        {busy ? t("Adding source…") : t("Add source")}
      </Button>
    </div>
  </form>;
}

function SourceItem({ resource, endpoint, locale, expanded, removing, busy, onToggle, onRemove, onConfirm, onCancel }: {
  resource: AiProjectResource;
  endpoint: string;
  locale: string;
  expanded: boolean;
  removing: boolean;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const previewId = useId();
  const Icon = resource.kind === "file" ? FileText : resource.kind === "note" ? StickyNote : Link2;
  const typeLabel = t(resource.kind === "file" ? "File" : resource.kind === "note" ? "Note" : "Link");
  const url = resource.kind === "link" ? referenceUrl(resource.url) : null;
  const size = resource.kind === "file" ? new Intl.NumberFormat(locale, { style: "unit", unit: resource.size < 1_000_000 ? "kilobyte" : "megabyte", maximumFractionDigits: 1 }).format(resource.size / (resource.size < 1_000_000 ? 1_000 : 1_000_000)) : null;

  return <li className="grid gap-1 rounded-xl border border-border/75 bg-card px-2 py-1.5">
    <div className="flex min-w-0 items-center gap-1">
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        aria-expanded={expanded} aria-controls={expanded ? previewId : undefined} onClick={onToggle}>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Icon className="size-4" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" data-no-translate title={resource.name}>{resource.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{typeLabel}{size ? ` · ${size}` : null}</span>
        </span>
        <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 text-muted-foreground ${expanded ? "rotate-180" : ""}`} />
      </button>
      {resource.kind === "file" ? <a href={`${endpoint}/${resource.id}`} download className={buttonVariants({ variant: "ghost", size: "icon-xs" })}
        aria-label={t("Download source")} title={t("Download source")}><Download aria-hidden="true" /></a> : null}
      {url ? <a href={url.href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", size: "icon-xs" })}
        aria-label={t("Open source link")} title={t("Open source link")}><ExternalLink aria-hidden="true" /></a> : null}
      <Button type="button" size="icon-xs" variant="ghost" aria-label={t("Remove source")} title={t("Remove source")} disabled={busy} onClick={onRemove}>
        <Trash2 aria-hidden="true" className="text-muted-foreground" />
      </Button>
    </div>
    {expanded ? <div id={previewId} className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words px-2 pb-2 text-xs leading-relaxed text-muted-foreground">
      {resource.kind === "file" ? t("Download the original to review it.") : <>
        {url ? <a href={url.href} target="_blank" rel="noopener noreferrer" className="block underline underline-offset-2" data-no-translate>{url.href}</a> : null}
        {resource.content ? <p className={url ? "mt-1.5" : undefined} data-no-translate>{resource.content}</p> : null}
      </>}
    </div> : null}
    {removing ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-2.5 py-1.5">
      <p className="text-xs">{t("Remove this source from the project?")}</p>
      <div className="flex gap-1">
        <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onCancel}>{t("Cancel")}</Button>
        <Button type="button" variant="destructive" size="xs" disabled={busy} onClick={onConfirm}>{t("Remove")}</Button>
      </div>
    </div> : null}
  </li>;
}

export function AiProjectSettings({ project, onUpdate, onClose }: ProjectSettingsProps) {
  const { language, t } = useLanguage();
  const headingId = useId();
  const instructionsId = useId();
  const instructionsHelpId = useId();
  const panel = useRef<HTMLElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const mutation = useRef<AbortController | null>(null);
  const [details, setDetails] = useState<AiProjectDetail | null>(null);
  const [draft, setDraft] = useState<ProjectDraft>({ name: project.name, instructions: "" });
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<SourceKind | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const endpoint = `/api/ai/projects/${encodeURIComponent(project.id)}`;
  const sourcesEndpoint = `${endpoint}/resources`;
  const count = details?.resources.length ?? 0;
  const capacity = aiProjectResourceLimit - count;
  const dirty = Boolean(details && (draft.name.trim() !== details.name || draft.instructions.trim() !== details.instructions));

  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    return () => mutation.current?.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void requestHistoryJson(endpoint, { signal: controller.signal }).then(({ project: loaded }: { project: AiProjectDetail }) => {
      if (controller.signal.aborted) return;
      setDetails(loaded);
      setDraft({ name: loaded.name, instructions: loaded.instructions });
    }).catch(reason => {
      if (!controller.signal.aborted) setLoadError(errorMessage(reason, "Unable to load this project."));
    });
    return () => controller.abort();
  }, [endpoint, retry]);

  async function change(run: (signal: AbortSignal) => Promise<void>, fallback: string) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try { await run(controller.signal); }
    catch (reason) { if (!controller.signal.aborted) setError(errorMessage(reason, fallback)); }
    finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || !draft.name.trim()) return;
    void change(async signal => {
      const name = draft.name.trim();
      const instructions = draft.instructions.trim();
      const changes = { ...(name !== details?.name ? { name } : {}), ...(instructions !== details?.instructions ? { instructions } : {}) };
      const { project: updated }: { project: AiProjectDetail } = await requestHistoryJson(endpoint, {
        method: "PATCH", headers: jsonHeaders, body: JSON.stringify(changes), signal,
      });
      if (signal.aborted) return;
      setDetails(updated);
      setDraft({ name: updated.name, instructions: updated.instructions });
      onUpdate({ id: updated.id, name: updated.name });
      setNotice("Project settings saved.");
    }, "Unable to save project settings.");
  }

  function addToList(resource: AiProjectResource) {
    setDetails(current => current ? { ...current, resources: [resource, ...current.resources.filter(item => item.id !== resource.id)] } : current);
  }

  function addSource(source: { kind: SourceKind; name: string; content: string; url?: string }) {
    void change(async signal => {
      const input = source.kind === "link"
        ? { kind: source.kind, name: source.name, url: source.url, ...(source.content ? { content: source.content } : {}) }
        : { kind: source.kind, name: source.name, content: source.content };
      const { resource }: { resource: AiProjectResource } = await requestHistoryJson(sourcesEndpoint, {
        method: "POST", headers: jsonHeaders, body: JSON.stringify(input), signal,
      });
      if (signal.aborted) return;
      addToList(resource);
      setAdding(null);
      setNotice("Source added.");
    }, "Unable to add this source.");
  }

  function upload(files: File[]) {
    if (!files.length) return;
    if (files.length > capacity || files.some(file => file.size < 1 || file.size > aiProjectResourceFileBytes)) {
      setNotice("");
      setError(files.length > capacity ? "Select fewer files to stay within the project source limit." : "Choose non-empty files up to 1.5 MB each.");
      return;
    }
    void change(async signal => {
      let added = 0;
      const failures: string[] = [];
      for (const file of files) {
        if (signal.aborted) return;
        const body = new FormData();
        body.set("file", file);
        try {
          const { resource }: { resource: AiProjectResource } = await requestHistoryJson(sourcesEndpoint, { method: "POST", body, signal });
          if (signal.aborted) return;
          addToList(resource);
          added++;
        } catch (reason) {
          if (signal.aborted) return;
          failures.push(`${file.name} – ${t(errorMessage(reason, "Unable to add this source."))}`);
        }
      }
      if (added) setNotice(added === 1 ? "Source added." : "Sources added.");
      if (failures.length) setError(failures.join("\n"));
    }, "Unable to upload files.");
  }

  function remove(resourceId: string) {
    void change(async signal => {
      await requestHistoryJson(`${sourcesEndpoint}/${encodeURIComponent(resourceId)}`, { method: "DELETE", signal });
      if (signal.aborted) return;
      setDetails(current => current ? { ...current, resources: current.resources.filter(item => item.id !== resourceId) } : current);
      setRemoving(null);
      setNotice("Source removed.");
    }, "Unable to remove this source.");
  }

  return <section ref={panel} tabIndex={-1} aria-labelledby={headingId} className="grid min-w-0 gap-3 rounded-2xl border border-border/80 bg-card p-3 outline-none sm:p-4"
    onKeyDown={event => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); } }}>
    <header className="flex min-w-0 items-center gap-2.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-ai-soft text-ai-foreground"><FolderOpen aria-hidden="true" className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold" title={details?.name ?? project.name} data-no-translate>{details?.name ?? project.name}</h2>
        <p id={headingId} className="text-xs text-muted-foreground">{t("Project settings")}</p>
      </div>
      <Button type="button" size="icon-xs" variant="ghost" aria-label={t("Close project settings")} title={t("Close project settings")} disabled={busy} onClick={onClose}>
        <X aria-hidden="true" />
      </Button>
    </header>
    {loadError ? <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">{t(loadError)}</p>
      <Button type="button" size="sm" variant="outline" onClick={() => { setLoadError(""); setRetry(value => value + 1); }}>{t("Retry")}</Button>
    </div> : !details ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />{t("Loading project settings…")}
    </p> : <Tabs defaultValue="sources" className="min-w-0 gap-3" onValueChange={() => { setError(""); setNotice(""); }}>
      <TabsList aria-label={t("Project settings")}>
        <TabsTrigger value="sources"><BookOpen aria-hidden="true" />{t("Sources")}<span className="text-xs tabular-nums text-muted-foreground">{count}</span></TabsTrigger>
        <TabsTrigger value="instructions"><StickyNote aria-hidden="true" />{t("Instructions")}</TabsTrigger>
      </TabsList>
      <TabsContent value="sources" className="grid max-h-[min(23rem,48dvh)] content-start gap-3 overflow-y-auto overscroll-contain p-0.5">
        <div className="flex flex-wrap gap-2">
          <input ref={uploadInput} type="file" accept={aiProjectResourceFileAccept} multiple hidden disabled={busy || capacity <= 0}
            onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ""; upload(files); }} />
          <Button type="button" size="sm" variant="outline" onClick={() => uploadInput.current?.click()} disabled={busy || capacity <= 0}>
            <Upload aria-hidden="true" />{t("Add files")}
          </Button>
          <Button type="button" size="sm" variant="outline" aria-expanded={adding === "note"} disabled={busy || capacity <= 0}
            onClick={() => { setAdding(adding === "note" ? null : "note"); setError(""); setNotice(""); }}><StickyNote aria-hidden="true" />{t("Add note")}</Button>
          <Button type="button" size="sm" variant="outline" aria-expanded={adding === "link"} disabled={busy || capacity <= 0}
            onClick={() => { setAdding(adding === "link" ? null : "link"); setError(""); setNotice(""); }}><Link2 aria-hidden="true" />{t("Add link")}</Button>
        </div>
        {capacity <= 0 ? <p className="text-xs text-muted-foreground">{t("This project has reached its source limit.")}</p> : null}
        {adding && capacity > 0 ? <SourceForm key={adding} kind={adding} busy={busy} onAdd={addSource} onCancel={() => setAdding(null)} /> : null}
        {count ? <ul aria-label={t("Project sources")} className="grid gap-1.5">
          {details.resources.map(resource => <SourceItem key={resource.id} resource={resource} endpoint={sourcesEndpoint} locale={language}
            expanded={preview === resource.id} removing={removing === resource.id} busy={busy}
            onToggle={() => setPreview(preview === resource.id ? null : resource.id)} onRemove={() => { setRemoving(resource.id); setNotice(""); }}
            onConfirm={() => remove(resource.id)} onCancel={() => setRemoving(null)} />)}
        </ul> : !adding ? <p className="rounded-xl border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
          {t("Add reference files, notes, or links to reuse across project chats.")}
        </p> : null}
      </TabsContent>
      <TabsContent value="instructions" className="max-h-[min(23rem,48dvh)] overflow-y-auto overscroll-contain p-0.5">
        <form className="grid gap-3" onSubmit={save}>
          <label className={fieldClass}><span>{t("Project name")}</span>
            <Input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} maxLength={aiProjectNameLimit} required disabled={busy} />
          </label>
          <div className={fieldClass}><label htmlFor={instructionsId}>{t("Project instructions")}</label>
            <Textarea id={instructionsId} value={draft.instructions} onChange={event => setDraft({ ...draft, instructions: event.target.value })}
              maxLength={aiProjectInstructionsLimit} rows={5} className="max-h-48" aria-describedby={instructionsHelpId} disabled={busy} />
            <p id={instructionsHelpId} className="text-xs font-normal text-muted-foreground">
              {t("Set the tone, requirements, or output format for Chat and Agent in this project.")}
            </p>
          </div>
          <Button type="submit" size="sm" className="justify-self-end" disabled={busy || !dirty || !draft.name.trim()}>
            {busy ? t("Saving…") : t("Save settings")}
          </Button>
        </form>
      </TabsContent>
    </Tabs>}
    {busy ? <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />{t("Updating project…")}
    </p> : notice ? <p role="status" className="text-xs text-muted-foreground">{t(notice)}</p> : null}
    {error ? <p role="alert" className="whitespace-pre-wrap break-words text-sm text-destructive">{t(error)}</p> : null}
  </section>;
}
