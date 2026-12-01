import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { AiPolicyError, restrictedAiContext } from "@/lib/ai-policy";
import { HistoryError, ownedConversation } from "@/lib/ai/chat-history-server";
import { replyCsv } from "@/lib/ai/reply-csv";
import { MAX_REPLY_FILE_CHARS, parseReplyFiles, replyFileFormatSchema, replyFileName, replyFileSection } from "@/lib/ai/reply-files";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const query = z.object({ id: z.uuid(), requestId: z.uuid(), format: replyFileFormatSchema });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let viewer;
  try { viewer = await getWorkspaceViewer(); }
  catch { return Response.json({ error: "Unable to verify your workspace session. Please retry." }, { status: 503, headers }); }
  if (!viewer) return Response.json({ error: "Sign in to download this file." }, { status: 401, headers });

  const { searchParams } = new URL(request.url);
  const parsed = query.safeParse({ id: (await params).id, requestId: searchParams.get("requestId"), format: searchParams.get("format") });
  if (!parsed.success) return Response.json({ error: "Invalid reply file request." }, { status: 400, headers });
  const { id, requestId, format } = parsed.data;

  try {
    return await withWorkspaceViewer(viewer, async () => {
      // Recheck saved history ownership, current role, and customer access on each download.
      const conversation = await ownedConversation(id, viewer);
      if (conversation.mode === "customer") throw new HistoryError("Reply file unavailable.", 404);
      const policy = await requireAiFeature(conversation.mode);
      if (restrictedAiContext(policy) || policy.actions.exports === "deny") {
        throw new AiPolicyError("Reply downloads are unavailable with the current AI access settings.");
      }

      const { data, error } = await createSupabaseAdmin().from("ai_chat_turns").select("response")
        .eq("conversation_id", id).eq("request_id", requestId).eq("status", "completed").maybeSingle();
      if (error) throw new HistoryError("Unable to load the reply file. Please retry.", 503);
      const reply = data?.response as { output?: unknown; replyFiles?: unknown; presentation?: unknown } | undefined;
      const files = parseReplyFiles(reply?.replyFiles);
      if (files?.requestId !== requestId || !files.formats.includes(format) || typeof reply?.output !== "string"
        || reply.output.length > MAX_REPLY_FILE_CHARS || !reply.output.trim()) {
        throw new HistoryError("Reply file unavailable.", 404);
      }

      const fileHeaders = {
        ...headers,
        "Content-Disposition": `attachment; filename="${replyFileName(files.title, format)}"`,
      };
      if (format === "csv") {
        const csv = replyCsv(reply.output, files.csvSource === "reply" ? undefined : replyFileSection(reply.presentation));
        return new Response(csv, { headers: { ...fileHeaders, "Content-Type": "text/csv; charset=utf-8" } });
      }

      const { renderReplyPdf } = await import("@/lib/ai/reply-pdf");
      const pdf = await renderReplyPdf({ title: files.title, text: reply.output });
      return new Response(new Uint8Array(pdf), { headers: { ...fileHeaders, "Content-Type": "application/pdf" } });
    });
  } catch (error) {
    const expected = error instanceof HistoryError || error instanceof AiPolicyError;
    return Response.json({ error: expected ? error.message : "Unable to prepare your reply file. Please retry." }, { status: expected ? error.status : 503, headers });
  }
}
