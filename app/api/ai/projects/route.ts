import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { aiProjectNameSchema } from "@/lib/ai/projects";
import { createAiProject, listAiProjects } from "@/lib/data/ai-projects";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { workspaceSessionUnavailableResponse } from "@/lib/workspace-session-response";

const headers = { "Cache-Control": "private, no-store" };
const projectInput = z.object({ name: aiProjectNameSchema }).strict();
const pageSize = 30;

async function handle(request: Request, create: boolean) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (create && origin && origin !== url.origin) return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
  let viewer;
  try { viewer = await getWorkspaceViewer(); }
  catch { return workspaceSessionUnavailableResponse(); }
  if (!viewer) return Response.json({ error: "Sign in to access your AI projects." }, { status: 401, headers });
  const currentViewer = viewer;
  return withWorkspaceViewer(currentViewer, async () => {
    try {
      if (create) {
        const text = await request.text();
        if (text.length > 1000) return Response.json({ error: "Project details are too large." }, { status: 413, headers });
        let body: unknown;
        try { body = JSON.parse(text); } catch { /* Validated below. */ }
        const input = projectInput.safeParse(body);
        if (!input.success) return Response.json({ error: "Enter a project name of up to 80 characters." }, { status: 400, headers });
        const project = await createAiProject(currentViewer, input.data.name);
        return Response.json({ project }, { status: 201, headers });
      }
      const offset = z.coerce.number().int().min(0).max(10000).safeParse(url.searchParams.get("offset") ?? 0);
      if (!offset.success) return Response.json({ error: "Invalid project page." }, { status: 400, headers });
      const projects = await listAiProjects(currentViewer, offset.data, pageSize);
      return Response.json({ projects: projects.slice(0, pageSize), nextOffset: projects.length > pageSize ? offset.data + pageSize : null }, { headers });
    } catch {
      return Response.json({ error: create ? "Unable to create a project." : "Unable to load your projects." }, { status: 503, headers });
    }
  });
}

export const GET = (request: Request) => handle(request, false);
export const POST = (request: Request) => handle(request, true);
