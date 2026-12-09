import {
  aiProjectFileTypes, aiProjectResourceContentLimit, aiProjectResourceFileBytes, aiProjectResourceInputSchema,
  aiProjectResourceLimit, aiProjectResourceNameSchema, isAiProjectBinaryType,
} from "@/lib/ai/projects";
import { extractProviderFileText } from "@/lib/ai/file-input-server";
import { addAiProjectResource, AiProjectResourceLimitError } from "@/lib/data/ai-projects";
import { detectEmailFileType } from "@/lib/email-files";
import { boundedProjectRequest, projectError, projectHeaders, ProjectRequestError, withProjectRequest } from "../../project-request";

type Context = { params: Promise<{ id: string }> };

async function readFile(body: Response) {
  const form = await body.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File) || [...form.keys()].length !== 1 || !file.size) {
    throw new ProjectRequestError("Choose one file to add to this project.", 400);
  }
  if (file.size > aiProjectResourceFileBytes) throw new ProjectRequestError("Choose a file up to 1.5 MB.", 413);
  const name = aiProjectResourceNameSchema.safeParse(file.name);
  const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
  if (!name.success || !Object.hasOwn(aiProjectFileTypes, extension)) {
    throw new ProjectRequestError("Choose a supported PDF, Office file, text file, or image.", 400);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const mediaType = aiProjectFileTypes[extension];
  const binary = isAiProjectBinaryType(mediaType);
  if (binary && detectEmailFileType(bytes) !== mediaType) throw new ProjectRequestError("This file does not match its filename extension.", 400);
  const content = binary ? "" : extractProviderFileText(name.data, bytes).text
    ?.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, aiProjectResourceContentLimit).toWellFormed();
  if (content === undefined) throw new ProjectRequestError("Unable to read this document. Use a readable file or text export.", 400);
  return { kind: "file" as const, name: name.data, mediaType, content, bytes };
}

export function POST(request: Request, { params }: Context) {
  return withProjectRequest(request, params, "Unable to add this project resource.", async (viewer, { id }) => {
    const multipart = request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data");
    const body = await boundedProjectRequest(request, multipart ? aiProjectResourceFileBytes + 32_768 : aiProjectResourceContentLimit * 6 + 14_000);
    const input = multipart ? await readFile(body) : aiProjectResourceInputSchema.safeParse(await body.json().catch(() => null)).data;
    if (!input) return projectError("Enter a resource name and a valid note or link.", 400);
    try {
      const resource = await addAiProjectResource(viewer, id, input);
      return resource ? Response.json({ resource }, { status: 201, headers: projectHeaders }) : projectError("Project not found.", 404);
    } catch (error) {
      if (error instanceof AiProjectResourceLimitError) return projectError(`This project already has ${aiProjectResourceLimit} resources.`, 409);
      throw error;
    }
  });
}
