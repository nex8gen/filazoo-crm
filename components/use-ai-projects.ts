"use client";

import { useEffect, useState } from "react";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";
import type { AiProject } from "@/lib/ai/projects";

type ProjectQuery = { offset: number };
type ProjectPage = { query: ProjectQuery | null; projects: AiProject[]; nextOffset: number | null; error: string | null };

export function useAiProjects(enabled: boolean) {
  const [query, setQuery] = useState<ProjectQuery>({ offset: 0 });
  const [page, setPage] = useState<ProjectPage>({ query: null, projects: [], nextOffset: null, error: null });
  const loading = enabled && page.query !== query;

  useEffect(() => {
    if (!enabled || page.query === query) return;
    const controller = new AbortController();
    async function load() {
      try {
        const result = await requestHistoryJson(`/api/ai/projects?offset=${query.offset}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!Array.isArray(result.projects)) throw new Error("Invalid project list.");
        const projects: AiProject[] = result.projects;
        const nextOffset = typeof result.nextOffset === "number" ? result.nextOffset : null;
        setPage(previous => ({
          query,
          projects: query.offset ? [...new Map([...previous.projects, ...projects].map(project => [project.id, project])).values()] : projects,
          nextOffset,
          error: null,
        }));
      } catch (reason) {
        if (controller.signal.aborted) return;
        const error = reason instanceof HistoryHttpError ? reason.message : "Unable to load your projects.";
        const accessLost = reason instanceof HistoryHttpError && (reason.status === 401 || reason.status === 403);
        setPage(previous => ({ ...previous, query, error, ...(accessLost ? { projects: [], nextOffset: null } : {}) }));
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled, page.query, query]);

  function loadMore() {
    const nextOffset = page.nextOffset;
    if (nextOffset !== null && !loading) setQuery(current => current === query ? { offset: nextOffset } : current);
  }

  function refresh() {
    setQuery(current => current.offset === 0 && current !== page.query ? current : { offset: 0 });
  }

  function remember(project: AiProject) {
    const existing = page.projects.find(item => item.id === project.id);
    if (existing?.name === project.name) return;
    setPage(previous => ({
      ...previous,
      projects: previous.projects.some(item => item.id === project.id)
        ? previous.projects.map(item => item.id === project.id ? project : item)
        : [project, ...previous.projects],
    }));
    if (!existing) setQuery({ offset: 0 });
    else if (loading) setQuery({ offset: query.offset });
  }

  return {
    projects: page.projects,
    loading,
    error: loading ? null : page.error,
    hasMore: page.nextOffset !== null,
    retry: () => setQuery({ offset: query.offset }),
    loadMore,
    refresh,
    remember,
  };
}

export type AiProjectList = ReturnType<typeof useAiProjects>;
