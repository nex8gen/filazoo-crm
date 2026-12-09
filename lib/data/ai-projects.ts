import "server-only";
import type { WorkspaceViewer } from "../auth";
import type { ProviderFile } from "../ai/image-input";
import {
  aiProjectFileTypes, aiProjectModelFileLimit, isAiProjectBinaryType,
  type AiProject, type AiProjectDetail, type AiProjectResource, type AiProjectResourceInput,
} from "../ai/projects";
import { createSupabaseAdmin } from "../supabase/admin";

type Owner = Pick<WorkspaceViewer, "id" | "workspaceId">;
type ResourceRow = {
  id: string;
  kind: AiProjectResource["kind"];
  name: string;
  content: string;
  url: string;
  media_type: string;
  size: number;
  created_at: string;
  removed_at: string | null;
};
type FileRow = Pick<ResourceRow, "id" | "name" | "media_type" | "size"> & { file_data: string };
type DetailRow = AiProject & { instructions: string; ai_project_resources: ResourceRow[] };
type FileInput = { kind: "file"; name: string; mediaType: string; content: string; bytes: Buffer };
const resourceColumns = "id,kind,name,content,url,media_type,size,created_at,removed_at";
const fileColumns = "id,name,media_type,size,file_data";
const projectDetailColumns = `id,name,instructions,ai_project_resources(${resourceColumns})`;
const binaryTypes = [...new Set(Object.values(aiProjectFileTypes).filter(isAiProjectBinaryType))];

function ownerScope(viewer: Owner) {
  return { workspace_id: viewer.workspaceId, user_id: viewer.id };
}

function projectQuery(viewer: Owner) {
  return createSupabaseAdmin().from("ai_projects").select("id,name").match(ownerScope(viewer));
}

function presentResource(row: ResourceRow, includeFileText = false): AiProjectResource {
  const { id, name, content, kind } = row;
  if (kind === "note") return { id, name, kind, content };
  if (kind === "link") return { id, name, kind, url: row.url, ...(content ? { content } : {}) };
  return {
    id, name, kind, mediaType: row.media_type, size: row.size,
    ...(includeFileText && content ? { content } : {}),
  };
}

function presentProject(row: DetailRow | null, includeFileText = false): AiProjectDetail | null {
  if (!row) return null;
  return {
    id: row.id, name: row.name, instructions: row.instructions,
    resources: row.ai_project_resources
      .filter(resource => !resource.removed_at)
      .sort((left, right) => right.created_at.localeCompare(left.created_at) || left.id.localeCompare(right.id))
      .map(resource => presentResource(resource, includeFileText)),
  };
}

function readFileBytes(row: FileRow) {
  const bytes = Buffer.from(row.file_data.slice(2), "hex");
  if (!row.file_data.startsWith("\\x") || bytes.length !== row.size) throw new Error("Invalid stored project file.");
  return bytes;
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
    .insert({ ...ownerScope(viewer), name }).select("id,name").single().throwOnError();
  return data as AiProject;
}

async function readAiProject(viewer: Owner, projectId: string, includeFileText: boolean) {
  const { data } = await createSupabaseAdmin().from("ai_projects").select(projectDetailColumns)
    .match({ ...ownerScope(viewer), id: projectId })
    .is("ai_project_resources.removed_at", null).maybeSingle().throwOnError();
  return presentProject(data as DetailRow | null, includeFileText);
}

export function loadAiProjectDetail(viewer: Owner, projectId: string) {
  return readAiProject(viewer, projectId, false);
}

export function loadAiProjectContext(viewer: Owner, projectId: string) {
  return readAiProject(viewer, projectId, true);
}

export async function updateAiProject(viewer: Owner, projectId: string, fields: { name?: string; instructions?: string }) {
  const { data } = await createSupabaseAdmin().from("ai_projects").update(fields)
    .match({ ...ownerScope(viewer), id: projectId }).select(projectDetailColumns)
    .is("ai_project_resources.removed_at", null).maybeSingle().throwOnError();
  return presentProject(data as DetailRow | null);
}

export class AiProjectResourceLimitError extends Error {}

export async function addAiProjectResource(viewer: Owner, projectId: string, resource: AiProjectResourceInput | FileInput) {
  const { data, error } = await createSupabaseAdmin().rpc("add_ai_project_resource", {
    p_workspace_id: viewer.workspaceId,
    p_user_id: viewer.id,
    p_project_id: projectId,
    p_kind: resource.kind,
    p_name: resource.name,
    p_content: resource.content ?? "",
    p_url: resource.kind === "link" ? resource.url : "",
    p_media_type: resource.kind === "file" ? resource.mediaType : "",
    p_size: resource.kind === "file" ? resource.bytes.length : 0,
    p_file_data: resource.kind === "file" ? `\\x${resource.bytes.toString("hex")}` : null,
  }).select(resourceColumns).maybeSingle();
  if (error?.code === "PT409") throw new AiProjectResourceLimitError();
  if (error) throw error;
  return data ? presentResource(data as ResourceRow) : null;
}

export async function removeAiProjectResource(viewer: Owner, projectId: string, resourceId: string) {
  const { data } = await createSupabaseAdmin().from("ai_project_resources")
    .update({ removed_at: new Date().toISOString(), content: "", url: "", media_type: "", size: 0, file_data: null })
    .match({ ...ownerScope(viewer), project_id: projectId, id: resourceId })
    .is("removed_at", null).select("id").maybeSingle().throwOnError();
  return Boolean(data);
}

function projectFileQuery(viewer: Owner, projectId: string) {
  return createSupabaseAdmin().from("ai_project_resources").select(fileColumns)
    .match({ ...ownerScope(viewer), project_id: projectId, kind: "file" }).is("removed_at", null);
}

export async function loadAiProjectFile(viewer: Owner, projectId: string, resourceId: string) {
  const { data } = await projectFileQuery(viewer, projectId).eq("id", resourceId).maybeSingle().throwOnError();
  if (!data) return null;
  const row = data as FileRow;
  return { name: row.name, mediaType: row.media_type, bytes: readFileBytes(row) };
}

export async function loadAiProjectFiles(viewer: Owner, projectId: string, resourceIds: string[], signal?: AbortSignal): Promise<ProviderFile[]> {
  const ids = [...new Set(resourceIds)].slice(0, aiProjectModelFileLimit);
  if (!ids.length) return [];
  const query = projectFileQuery(viewer, projectId).in("id", ids).in("media_type", binaryTypes);
  const { data } = await (signal ? query.abortSignal(signal) : query).throwOnError();
  const rows = new Map(((data ?? []) as FileRow[]).map(row => [row.id, row]));
  return ids.flatMap(id => {
    const row = rows.get(id);
    if (!row) return [];
    const bytes = readFileBytes(row);
    return [{ name: row.name, mediaType: row.media_type, label: "Project resource", dataUrl: `data:${row.media_type};base64,${bytes.toString("base64")}` }];
  });
}
