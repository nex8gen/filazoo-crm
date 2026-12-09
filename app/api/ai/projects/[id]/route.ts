import { z } from "zod";
import { aiProjectInstructionsLimit, aiProjectInstructionsSchema, aiProjectNameSchema } from "@/lib/ai/projects";
import { loadAiProjectDetail, updateAiProject } from "@/lib/data/ai-projects";
import { boundedProjectRequest, projectError, projectHeaders, withProjectRequest } from "../project-request";

type Context = { params: Promise<{ id: string }> };
const projectSettings = z.strictObject({
  name: aiProjectNameSchema.optional(),
  instructions: aiProjectInstructionsSchema.optional(),
}).refine(fields => fields.name !== undefined || fields.instructions !== undefined);

export function GET(request: Request, { params }: Context) {
  return withProjectRequest(request, params, "Unable to load this project.", async (viewer, { id }) => {
    const project = await loadAiProjectDetail(viewer, id);
    return project ? Response.json({ project }, { headers: projectHeaders }) : projectError("Project not found.", 404);
  });
}

export function PATCH(request: Request, { params }: Context) {
  return withProjectRequest(request, params, "Unable to save your project.", async (viewer, { id }) => {
    const body = await boundedProjectRequest(request, aiProjectInstructionsLimit * 6 + 1_500);
    const fields = projectSettings.safeParse(await body.json().catch(() => null));
    if (!fields.success) return projectError("Enter a valid project name or instructions.", 400);
    const project = await updateAiProject(viewer, id, fields.data);
    return project ? Response.json({ project }, { headers: projectHeaders }) : projectError("Project not found.", 404);
  });
}
