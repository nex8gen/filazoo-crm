import { createGateway, generateImage, NoImageGeneratedError } from "ai";
import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { budgetedAiImageFetch, IMAGE_GENERATION_MODEL } from "@/lib/ai/budget-server";
import { aiFailureResponse } from "@/lib/ai/failure-server";
import { generatedImageExtension, MAX_IMAGE_PROMPT_LENGTH } from "@/lib/ai/image-generation";
import { resolveGatewayTokenAsync } from "@/lib/ai/provider-credentials";
import { AiPolicyError, assertAiFeature, restrictedAiContext } from "@/lib/ai-policy";
import { requireWorkspaceFeature, WorkspaceFeatureUnavailableError } from "@/lib/billing/feature-access";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { DocumentError } from "@/lib/data/documents";
import { readProductLibraryImage } from "@/lib/data/product-media";
import { maxWebsiteImageSourceBytes, storeWebsiteImage, WebsiteImageError, WebsiteImageStorageError, websiteImageWorkspaceId } from "@/lib/data/website-images";
import { canManagePortal } from "@/lib/portal-design";
import { productLibraryMediaPattern } from "@/lib/product-media";
import { maxWebsiteImageUploadBytes, websiteImageUploadTypes } from "@/lib/website-image";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const maxDuration = 90;
const feature = "Website Developer image";
const headers = { "Cache-Control": "private, no-store" };
const maxFormBytes = maxWebsiteImageUploadBytes + 64 * 1024;
const landscape = "16:9";
const imagePrompt = z.string().trim().min(1).max(MAX_IMAGE_PROMPT_LENGTH);
const allowedTypes = new Set<string>(websiteImageUploadTypes);

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

async function readImageForm(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;") || !request.body) {
    throw new WebsiteImageError("Choose an image source.", 400);
  }
  if (Number(request.headers.get("content-length")) > maxFormBytes) {
    throw new WebsiteImageError("Choose an image up to 4 MB.", 413);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxFormBytes) {
        void reader.cancel().catch(() => undefined);
        throw new WebsiteImageError("Choose an image up to 4 MB.", 413);
      }
      chunks.push(value);
    }
    return await new Response(Buffer.concat(chunks, size), { headers: { "Content-Type": contentType } }).formData();
  } catch (cause) {
    if (cause instanceof WebsiteImageError) throw cause;
    throw new WebsiteImageError("Unable to read this image request.", 400);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return error("Open the website editor in this CRM to add an image.", 403);
  }
  try {
    const viewer = await getWorkspaceViewer();
    if (!viewer) return aiFailureResponse(undefined, feature, { code: "sign_in", status: 401 });
    if (!viewer.subscriptionActive || !canManagePortal(viewer.role)) {
      return error("Only workspace administrators on an active plan can add website images.", 403);
    }

    return await withWorkspaceViewer(viewer, async () => {
      await requireWorkspaceFeature(viewer.workspaceId, "website");
      const policy = await requireAiFeature("chat");
      assertAiFeature(policy, "pageContext");
      if (restrictedAiContext(policy)) throw new AiPolicyError("The website developer needs visible page context. Review the workspace AI data settings.");

      const workspaceId = await websiteImageWorkspaceId(viewer.workspaceId);
      if (!workspaceId) return error("Unable to verify the workspace for this website image.", 503);

      const form = await readImageForm(request);
      const source = form.get("source");
      let bytes: Uint8Array;
      if (source === "upload") {
        const file = form.get("file");
        if (!(file instanceof File) || !allowedTypes.has(file.type) || !file.size) {
          return error("Choose a JPG, PNG, WebP, GIF, or AVIF image.", 400);
        }
        if (file.size > maxWebsiteImageUploadBytes) return error("Choose an image up to 4 MB.", 413);
        bytes = new Uint8Array(await file.arrayBuffer());
      } else if (source === "library") {
        const url = form.get("url");
        if (typeof url !== "string" || !productLibraryMediaPattern.test(url)) return error("Choose an image from company files.", 400);
        const file = await readProductLibraryImage(url, viewer.id);
        if (!allowedTypes.has(file.type)) return error("Choose a JPG, PNG, WebP, GIF, or AVIF image.", 400);
        if (file.size > maxWebsiteImageSourceBytes) return error("Choose a company image up to 10 MB.", 413);
        bytes = new Uint8Array(await file.arrayBuffer());
      } else if (source === "generate") {
        assertAiFeature(policy, "images");
        const prompt = imagePrompt.safeParse(form.get("prompt"));
        if (!prompt.success) return error("Describe the image in up to 1,000 characters.", 400);
        const placement = form.get("placement");
        if (placement !== null && placement !== "background" && placement !== "image") return error("Choose how to use this website image.", 400);
        const token = await resolveGatewayTokenAsync();
        if (!token) return aiFailureResponse(undefined, feature, { code: "configuration", status: 503 });
        const gateway = createGateway({ apiKey: token, fetch: budgetedAiImageFetch(viewer.id, undefined, landscape) });
        const promptPrefix = placement === "image" ? "Image for a website section." : "Wide website section background with room for foreground text.";
        const { image } = await generateImage({
          model: gateway.image(IMAGE_GENERATION_MODEL),
          prompt: `${promptPrefix} ${prompt.data}`,
          aspectRatio: landscape,
          n: 1,
          maxRetries: 0,
          abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(70_000)]),
          providerOptions: { gateway: { user: viewer.id, tags: ["feature:website_image"] } },
        });
        bytes = image.uint8Array;
        if (!generatedImageExtension(image.mediaType) || !bytes.length || bytes.length > maxWebsiteImageSourceBytes) {
          return aiFailureResponse(undefined, feature, { code: "incomplete_output", status: 502 });
        }
      } else {
        return error("Choose an image source.", 400);
      }

      return Response.json({ imageUrl: await storeWebsiteImage(workspaceId, bytes) }, { headers });
    });
  } catch (cause) {
    if (cause instanceof WebsiteImageError || cause instanceof DocumentError) return error(cause.message, cause.status);
    if (cause instanceof WebsiteImageStorageError) return aiFailureResponse(cause, feature, { code: "website_image_storage", status: 503 });
    if (cause instanceof AiPolicyError || cause instanceof WorkspaceFeatureUnavailableError) return error(cause.message, 403);
    return aiFailureResponse(cause, feature, NoImageGeneratedError.isInstance(cause) ? { code: "incomplete_output" } : {});
  }
}
