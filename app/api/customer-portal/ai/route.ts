import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { requireWorkspaceFeature, WorkspaceFeatureUnavailableError } from "@/lib/billing/feature-access";
import { AiPolicyError, assertAiFeature, restrictedAiContext } from "@/lib/ai-policy";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { getPortalDesign } from "@/lib/data/portal-design";
import { loadWebsiteBusinessContext } from "@/lib/data/website-business-context";
import { aiFailureResponse } from "@/lib/ai/failure-server";
import { generateGatewayText } from "@/lib/ai/gateway";
import { aiLanguageSchema } from "@/lib/ai/language";
import { EXPERT_AI_MODEL } from "@/lib/ai/model-routing";
import { resolveGatewayTokenAsync } from "@/lib/ai/provider-credentials";
import { applyWebsiteBuilderResult, websiteAiSelectionExists, websiteAiSelectionSchema, websiteBuilderInstruction, websiteBuilderPrompt, websiteBuilderResponseSchema } from "@/lib/ai/website-builder";
import { applyDirectWebsiteEdit } from "@/lib/ai/website-builder-direct";
import { explicitWebsiteImageRequest, websiteImageQuestionReply } from "@/lib/ai/website-builder-image";
import { canManagePortal, portalDesignSchema } from "@/lib/portal-design";
import { livePortalThemeId, portalLibraryThemes, portalThemeIdSchema, websiteAiTheme } from "@/lib/portal-themes";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const maxDuration = 90;

const headers = { "Cache-Control": "private, no-store" };
const maxBodyBytes = 3 * 1024 * 1024 + 200_000;
const requestSchema = z.strictObject({
  design: portalDesignSchema,
  themeId: portalThemeIdSchema,
  revision: z.number().int().nonnegative(),
  prompt: z.string().trim().min(1).max(8_000),
  pageId: portalThemeIdSchema.optional(),
  selection: websiteAiSelectionSchema.optional(),
  language: aiLanguageSchema,
  history: z.array(z.strictObject({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(4_000),
  })).max(12).default([]),
});

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

async function readBody(request: Request): Promise<{ data: unknown } | Response> {
  if (Number(request.headers.get("content-length")) > maxBodyBytes) return error("This website request is too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) return error("Enter a request for your website.", 400);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        return error("This website request is too large.", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return { data: JSON.parse(text + decoder.decode()) as unknown };
  } catch {
    return error("Enter a valid request for your website.", 400);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const viewer = await getWorkspaceViewer();
  if (!viewer) return error("Sign in to use the website developer.", 401);
  if (!viewer.subscriptionActive) return error("An active subscription is required.", 403);
  if (!canManagePortal(viewer.role)) return error("Only workspace administrators can use the website developer.", 403);
  if (request.headers.get("origin") !== new URL(request.url).origin) return error("Open the website editor in this CRM to use the website developer.", 403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return error("Enter a valid request for your website.", 415);

  try {
    return await withWorkspaceViewer(viewer, async () => {
      await requireWorkspaceFeature(viewer.workspaceId, "website");
      const policy = await requireAiFeature("chat");
      assertAiFeature(policy, "pageContext");
      if (restrictedAiContext(policy)) throw new AiPolicyError("The website developer needs visible page context. Review the workspace AI data settings.");

      const body = await readBody(request);
      if (body instanceof Response) return body;
      const parsed = requestSchema.safeParse(body.data);
      if (!parsed.success) return error("Check the website draft and describe what you want to build or change.", 400);

      const input = parsed.data;
      const view = await getPortalDesign(viewer.workspaceName);
      const target = websiteAiTheme(view, viewer.workspaceName);
      const themes = portalLibraryThemes(view);
      if (view.revision !== input.revision || target?.id !== input.themeId) {
        return error("The website theme library changed. Reopen the AI editor before trying again.", 409);
      }
      if (themes.length >= 20 && !themes.some(theme => theme.id === target.id)) return error("Your library supports up to 20 themes.", 409);
      if (input.selection && !websiteAiSelectionExists(input.design, input.selection)) {
        return error("This website selection is no longer available. Select it again before sending a request.", 409);
      }

      const imageRequest = explicitWebsiteImageRequest(input.prompt);
      if (imageRequest) return Response.json(
        websiteImageQuestionReply(input.design, imageRequest, input.selection, input.pageId, input.language), { headers },
      );

      const directEdit = applyDirectWebsiteEdit(input);
      if (directEdit) return Response.json(directEdit, { headers });

      const token = await resolveGatewayTokenAsync();
      if (!token) return aiFailureResponse(undefined, "Website developer", { code: "configuration" });
      const businessContext = await loadWebsiteBusinessContext(policy);
      const isLive = Boolean(livePortalThemeId(view));
      const output = await generateGatewayText({
        token,
        usageUserId: viewer.id,
        model: EXPERT_AI_MODEL,
        maxOutputTokens: isLive || input.design.website ? 5500 : 8500,
        systemInstruction: websiteBuilderInstruction(input.language, input.selection),
        prompt: websiteBuilderPrompt({ ...input, isLive, businessContext }),
        responseJsonSchema: websiteBuilderResponseSchema,
        signal: request.signal,
      });

      try {
        const edited = applyWebsiteBuilderResult(output, input.design, isLive, input.selection);
        if (edited.imageRequest) {
          const reply = websiteImageQuestionReply(edited.design, edited.imageRequest, input.selection, input.pageId, input.language);
          return Response.json({
            ...reply,
            message: edited.design === input.design ? reply.message : `${edited.message}\n${reply.message}`,
          }, { headers });
        }
        return Response.json(edited, { headers });
      } catch (cause) {
        return aiFailureResponse(cause, "Website developer", { code: "incomplete_output", status: 502 });
      }
    });
  } catch (cause) {
    if (cause instanceof AiPolicyError || cause instanceof WorkspaceFeatureUnavailableError) return error(cause.message, 403);
    return aiFailureResponse(cause, "Website developer");
  }
}
