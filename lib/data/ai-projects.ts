import "server-only";
import type { WorkspaceViewer } from "../auth";
import type { AiProject } from "../ai/projects";
import { createSupabaseAdmin } from "../supabase/admin";

type Owner = Pick<WorkspaceViewer, "id" | "workspaceId">;

function projectQuery(viewer: Owner) {
  return createSupabaseAdmin().from("ai_projects").select("id,name")
    .eq("workspace_id", viewer.workspaceId).eq("user_id", viewer.id);
}

export async function listAiProjects(viewer: Owner, offset: number, pageSize: number) {
  const { data } = await projectQuery(viewer).order("created_at", { ascending: false }).order("id")
    .range(offset, offset + pageSize).throwOnError();
  return (data ?? []) as AiProject[];
}

export async function findAiProject(viewer: Owner, projectId: string) {
  const { data } = await projectQuery(viewer).eq("id", projectId).maybeSingle().throwOnError();
  return data as AiProject | null;
}

export async function createAiProject(viewer: Owner, name: string) {
  const { data } = await createSupabaseAdmin().from("ai_projects")
    .insert({ workspace_id: viewer.workspaceId, user_id: viewer.id, name }).select("id,name").single().throwOnError();
  return data as AiProject;
}
