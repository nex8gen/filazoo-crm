import { createGateway, generateImage, NoImageGeneratedError } from "ai";
import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { budgetedAiImageFetch, IMAGE_GENERATION_MODEL } from "@/lib/ai/budget-server";
import { aiFailureResponse } from "@/lib/ai/failure-server";
import { generatedImageExtension, MAX_IMAGE_PROMPT_LENGTH } from "@/lib/ai/image-generation";
import { ChatBodyTooLargeError, MAX_CHAT_BODY_BYTES, readChatRequestBody } from "@/lib/ai/image-input";
import { resolveGatewayTokenAsync } from "@/lib/ai/provider-credentials";
import { AiPolicyError } from "@/lib/ai-policy";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const maxDuration = 90;

const feature = "image_generation";
const imageRequest = z.object({ prompt: z.string().trim().min(1).max(MAX_IMAGE_PROMPT_LENGTH) }).strict();

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return aiFailureResponse(undefined, feature, { code: "access_denied", status: 403 });
  }

  let viewer: Awaited<ReturnType<typeof getWorkspaceViewer>>;
  try { viewer = await getWorkspaceViewer(); }
  catch (error) { return aiFailureResponse(error, feature, { code: "session_unavailable", status: 503 }); }
  if (!viewer) return aiFailureResponse(undefined, feature, { code: "sign_in", status: 401 });

  return withWorkspaceViewer(viewer, async () => {
    try {
      const policy = await requireAiFeature("images");
      if (!policy.features.chat && !policy.features.agent) throw new AiPolicyError("Workspace AI conversations are disabled.");
    } catch (error) {
      return aiFailureResponse(error, feature, error instanceof AiPolicyError
        ? { code: "access_denied", status: 403 }
        : { code: "session_unavailable", status: 503 });
    }

    let body: unknown;
    try { body = await readChatRequestBody(request); }
    catch (error) {
      return aiFailureResponse(error, feature, error instanceof ChatBodyTooLargeError
        ? { code: "context_limit", status: 413 }
        : { code: "invalid_input", status: 400 });
    }
    const parsed = imageRequest.safeParse(body);
    if (!parsed.success) return aiFailureResponse(undefined, feature, { code: "invalid_input", status: 400 });

    try {
      const token = await resolveGatewayTokenAsync();
      if (!token) return aiFailureResponse(undefined, feature, { code: "configuration", status: 503 });
      const gateway = createGateway({ apiKey: token, fetch: budgetedAiImageFetch(viewer.id) });
      const { image } = await generateImage({
        model: gateway.image(IMAGE_GENERATION_MODEL),
        prompt: parsed.data.prompt,
        aspectRatio: "1:1",
        n: 1,
        maxRetries: 0,
        abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(70_000)]),
        providerOptions: { gateway: { user: viewer.id, tags: ["feature:image_generation"] } },
      });
      if (!generatedImageExtension(image.mediaType) || !image.uint8Array.length || image.uint8Array.length > MAX_CHAT_BODY_BYTES) {
        return aiFailureResponse(undefined, feature, { code: "incomplete_output", status: 502 });
      }
      return new Response(new Uint8Array(image.uint8Array), {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Type": image.mediaType,
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      return aiFailureResponse(error, feature, NoImageGeneratedError.isInstance(error) ? { code: "incomplete_output" } : {});
    }
  });
}
