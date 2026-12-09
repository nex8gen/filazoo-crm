import { loadAiProjectFile, removeAiProjectResource } from "@/lib/data/ai-projects";
import { emailAttachmentHeaders } from "@/lib/email-files";
import { projectError, projectHeaders, withProjectRequest } from "../../../project-request";

type Context = { params: Promise<{ id: string; resourceId: string }> };

export function GET(request: Request, { params }: Context) {
  return withProjectRequest(request, params, "Unable to download this project file.", async (viewer, { id, resourceId }) => {
    const file = await loadAiProjectFile(viewer, id, resourceId);
    if (!file) return projectError("Project file not found.", 404);
    return new Response(new Uint8Array(file.bytes), {
      headers: { ...emailAttachmentHeaders(file.name, file.mediaType, file.bytes, true), "Content-Length": String(file.bytes.length) },
    });
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withProjectRequest(request, params, "Unable to remove this project resource.", async (viewer, { id, resourceId }) => {
    if (!await removeAiProjectResource(viewer, id, resourceId)) return projectError("Project resource not found.", 404);
    return Response.json({ removed: true }, { headers: projectHeaders });
  });
}
