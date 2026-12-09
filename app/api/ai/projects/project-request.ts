import { z } from "zod";
import { getWorkspaceViewer, type WorkspaceViewer } from "@/lib/auth";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { workspaceSessionUnavailableResponse } from "@/lib/workspace-session-response";

export const projectHeaders = { "Cache-Control": "private, no-store" };
type ProjectIds = { id: string; resourceId?: string };
const routeIds = z.object({ id: z.uuid(), resourceId: z.uuid().optional() });

export class ProjectRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export function projectError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: projectHeaders });
}

export async function withProjectRequest<T extends ProjectIds>(
  request: Request,
  params: Promise<T>,
  fallback: string,
  work: (viewer: WorkspaceViewer, ids: T) => Promise<Response>,
) {
  const origin = request.headers.get("origin");
  if (request.method !== "GET" && origin && origin !== new URL(request.url).origin) return projectError("Invalid request origin.", 403);
  let viewer;
  try { viewer = await getWorkspaceViewer(); }
  catch { return workspaceSessionUnavailableResponse(); }
  if (!viewer) return projectError("Sign in to access your AI projects.", 401);
  const ids = await params;
  if (!routeIds.safeParse(ids).success) return projectError("Project or resource not found.", 404);
  return withWorkspaceViewer(viewer, async () => {
    try { return await work(viewer, ids); }
    catch (error) {
      if (error instanceof ProjectRequestError) return projectError(error.message, error.status);
      return projectError(fallback, 503);
    }
  });
}

// Match the real request length even when Content-Length is missing or untrusted.
export async function boundedProjectRequest(request: Request, limit: number) {
  const tooLarge = () => new ProjectRequestError("Project details or file are too large.", 413);
  if (Number(request.headers.get("content-length")) > limit) throw tooLarge();
  const reader = request.body?.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel().catch(() => {});
          throw tooLarge();
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  return new Response(new Blob(chunks), { headers: { "Content-Type": request.headers.get("content-type") ?? "application/json" } });
}
