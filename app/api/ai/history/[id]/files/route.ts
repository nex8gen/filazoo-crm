import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { AiPolicyError, restrictedAiContext } from "@/lib/ai-policy";
import { HistoryError, ownedConversation } from "@/lib/ai/chat-history-server";
import { replyCsv } from "@/lib/ai/reply-csv";
import { parseReplyPdfDocument, replyPdfBody, replyPdfDocumentFromMarkdown, replyPdfDocumentMaxBytes, replyPdfDocumentTitle } from "@/lib/ai/reply-pdf-document";
import { MAX_REPLY_FILE_CHARS, parseReplyFiles, replyFileFormatSchema, replyFileName, replyFileSection } from "@/lib/ai/reply-files";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const query = z.object({ id: z.uuid(), requestId: z.uuid(), format: replyFileFormatSchema, source: z.enum(["1", "document"]).nullable() });
const editedPdf = z.object({ title: z.string().trim().min(1).max(120), text: z.string().max(MAX_REPLY_FILE_CHARS) }).strict();
const documentEdit = z.strictObject({ document: z.unknown() });
const maxEditBytes = (MAX_REPLY_FILE_CHARS + 120) * 6 + 512;
type Context = { params: Promise<{ id: string }> };

async function readPdfEdit(request: Request) {
  const tooLarge = () => new HistoryError("The edited PDF is too large.", 413);
  if (Number(request.headers.get("content-length")) > replyPdfDocumentMaxBytes) throw tooLarge();
  if (!request.body) throw new HistoryError("Provide a title and text for the edited PDF.", 400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > replyPdfDocumentMaxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  let input: unknown;
  try { input = JSON.parse(text); } catch { /* The schema rejects invalid JSON. */ }
  const rich = documentEdit.safeParse(input);
  if (rich.success) {
    const document = parseReplyPdfDocument(rich.data.document);
    if (!document) throw new HistoryError("The edited PDF document is empty or contains unsupported content.", 400);
    return { document };
  }
  if (bytes > maxEditBytes) throw tooLarge();
  const result = editedPdf.safeParse(input);
  if (!result.success) throw new HistoryError("Provide a title and text for the edited PDF.", 400);
  return result.data;
}

async function handle(request: Request, { params }: Context, method: "GET" | "POST") {
  const { origin, searchParams } = new URL(request.url);
  const requestOrigin = request.headers.get("origin");
  if (method === "POST" && requestOrigin && requestOrigin !== origin) return Response.json({ error: "Invalid request origin." }, { status: 403, headers });

  let viewer;
  try { viewer = await getWorkspaceViewer(); }
  catch { return Response.json({ error: "Unable to verify your workspace session. Please retry." }, { status: 503, headers }); }
  if (!viewer) return Response.json({ error: "Sign in to download this file." }, { status: 401, headers });

  const parsed = query.safeParse({ id: (await params).id, requestId: searchParams.get("requestId"), format: searchParams.get("format"), source: searchParams.get("source") });
  if (!parsed.success) return Response.json({ error: "Invalid reply file request." }, { status: 400, headers });
  const { id, requestId, format, source } = parsed.data;
  if ((format !== "pdf" && (source || method === "POST")) || (source && method === "POST")) {
    return Response.json({ error: "Invalid reply file request." }, { status: 400, headers });
  }

  try {
    return await withWorkspaceViewer(viewer, async () => {
      // Recheck saved history ownership, current role, and customer access on every request.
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

      if (format === "csv") {
        const csv = replyCsv(reply.output, files.csvSource === "reply" ? undefined : replyFileSection(reply.presentation));
        return new Response(csv, { headers: { ...headers, "Content-Disposition": `attachment; filename="${replyFileName(files.title, format)}"`, "Content-Type": "text/csv; charset=utf-8" } });
      }

      const original = { title: files.title, text: reply.output };
      if (source === "1") return Response.json({ title: original.title, text: replyPdfBody(original) }, { headers });
      if (source === "document") return Response.json({ document: replyPdfDocumentFromMarkdown(original) }, { headers });

      const content = method === "POST" ? await readPdfEdit(request) : original;
      const { renderReplyPdf, renderReplyPdfDocument, InvalidReplyPdfImage } = await import("@/lib/ai/reply-pdf");
      const title = "document" in content ? replyPdfDocumentTitle(content.document, original.title) : content.title;
      let pdf: Uint8Array;
      try {
        pdf = "document" in content ? await renderReplyPdfDocument(content.document, original.title) : await renderReplyPdf(content);
      } catch (error) {
        if (error instanceof InvalidReplyPdfImage) throw new HistoryError(error.message, 400);
        throw error;
      }
      return new Response(new Uint8Array(pdf), { headers: {
        ...headers,
        "Content-Disposition": `attachment; filename="${replyFileName(title, format)}"`,
        "Content-Type": "application/pdf",
      } });
    });
  } catch (error) {
    const expected = error instanceof HistoryError || error instanceof AiPolicyError;
    return Response.json({ error: expected ? error.message : "Unable to prepare your reply file. Please retry." }, { status: expected ? error.status : 503, headers });
  }
}

export const GET = (request: Request, context: Context) => handle(request, context, "GET");
export const POST = (request: Request, context: Context) => handle(request, context, "POST");
