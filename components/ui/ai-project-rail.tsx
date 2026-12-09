"use client";

import { useId } from "react";
import { ArrowLeft, ChevronRight, Folder, FolderOpen, Plus, Settings2 } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import type { AiProjectList } from "@/components/use-ai-projects";
import type { AiProject } from "@/lib/ai/projects";

export function AiProjectRail({ list, selected, expanded, disabled, createOpen, settingsProjectId, panelId, onToggle, onSelect, onAdd, onSettings }: {
  list: AiProjectList;
  selected: AiProject | null;
  expanded: boolean;
  disabled: boolean;
  createOpen: boolean;
  settingsProjectId?: string;
  panelId: string;
  onToggle: () => void;
  onSelect: (project: AiProject | null) => void;
  onAdd: () => void;
  onSettings: (project: AiProject) => void;
}) {
  const { t } = useLanguage();
  const listId = useId();
  const createLabel = t("Create project");
  const settingsLabel = t("Project settings");

  return <section aria-label={t("Projects")} className="min-w-0 border-b border-foreground/10 pb-1.5">
    <div className="flex min-w-0 items-center gap-1">
      <Button type="button" variant="ghost" size="sm" aria-expanded={expanded} aria-controls={listId} onClick={onToggle}
        className="h-8 min-w-0 flex-1 justify-start gap-1.5 px-2 text-[13px] hover:bg-foreground/5">
        <ChevronRight aria-hidden="true" className={`size-3.5 text-muted-foreground transition-transform motion-reduce:transition-none${expanded ? " rotate-90" : " rtl:rotate-180"}`} />
        {t("Projects")}
      </Button>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={createLabel} title={createLabel} aria-expanded={createOpen}
        aria-controls={createOpen ? panelId : undefined} disabled={disabled} onClick={onAdd} className="shrink-0 text-muted-foreground hover:bg-foreground/5">
        <Plus aria-hidden="true" />
      </Button>
    </div>
    <div id={listId} hidden={!expanded} aria-busy={list.loading} className="max-h-[32dvh] overflow-y-auto overscroll-contain">
      <ul className="space-y-0.5">
        {list.projects.map(project => {
          const current = project.id === selected?.id;
          const settingsOpen = project.id === settingsProjectId;
          const ProjectIcon = current ? FolderOpen : Folder;
          return <li key={project.id} className="group/project flex min-w-0 items-center gap-0.5 rounded-md px-1 hover:bg-foreground/5 data-[current=true]:bg-foreground/10" data-current={current || undefined}>
            <button type="button" disabled={disabled} aria-current={current || undefined} title={project.name} onClick={() => onSelect(project)}
              className={`flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 text-start text-[13px] focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 ${current ? "font-medium text-ai-foreground" : "text-foreground"}`}>
              <ProjectIcon aria-hidden="true" className={`size-4 shrink-0${current ? "" : " text-muted-foreground"}`} />
              <span data-no-translate className="truncate">{project.name}</span>
            </button>
            <Button type="button" variant="ghost" size="icon-xs" disabled={disabled} aria-label={`${settingsLabel} (${project.name})`} title={settingsLabel}
              aria-expanded={settingsOpen} aria-controls={settingsOpen ? panelId : undefined} onClick={() => onSettings(project)}
              className={`shrink-0 text-muted-foreground${current || settingsOpen ? "" : " opacity-100 transition-opacity group-hover/project:opacity-100 group-focus-within/project:opacity-100 pointer-fine:opacity-0"}`}>
              <Settings2 aria-hidden="true" />
            </Button>
          </li>;
        })}
      </ul>
      {list.loading ? <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{t("Loading projects")}</p> : null}
      {list.error ? <div className="px-2 py-1 text-xs">
        <p role="alert" className="text-destructive">{t(list.error)}</p>
        <Button type="button" variant="ghost" size="xs" onClick={list.retry}>{t("Retry")}</Button>
      </div> : null}
      {!list.loading && !list.error && list.projects.length === 0 ? <p className="px-2 py-1 text-xs text-muted-foreground">{t("No projects yet.")}</p> : null}
      {list.hasMore && !list.loading && !list.error ? <Button type="button" variant="ghost" size="xs" onClick={list.loadMore} className="px-2 text-muted-foreground">{t("Load more projects")}</Button> : null}
      {selected ? <Button type="button" variant="ghost" size="xs" disabled={disabled} onClick={() => onSelect(null)} className="px-2 text-muted-foreground"><ArrowLeft aria-hidden="true" />{t("Leave project")}</Button> : null}
    </div>
  </section>;
}
