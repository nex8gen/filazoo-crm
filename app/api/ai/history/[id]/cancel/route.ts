import { z } from "zod";
import { getWorkspaceViewer } from "@/lib/auth";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { HistoryError, ownedConversation } from "@/lib/ai/chat-history-server";

const headers = { "Cache-Control": "private, no-store" };
const inputSchema = z.object({ requestId: z.uuid() }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
  let viewer;
  try { viewer = await getWorkspaceViewer(); }
  catch { return Response.json({ error: "Unable to verify your workspace session. Please retry." }, { status: 503, headers }); }
  if (!viewer) return Response.json({ error: "Sign in to stop a saved AI request." }, { status: 401, headers });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return Response.json({ error: "Invalid conversation." }, { status: 400, headers });
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > 200) return Response.json({ error: "Invalid AI request." }, { status: 400, headers });
    body = JSON.parse(text);
  } catch { return Response.json({ error: "Invalid AI request." }, { status: 400, headers }); }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid AI request." }, { status: 400, headers });
  const { requestId } = parsed.data;

  try {
    return await withWorkspaceViewer(viewer, async () => {
      const row = await ownedConversation(id, viewer);
      const db = createSupabaseAdmin();
      if (row.active_request === requestId) {
        // This RPC takes the same row lock as finish and compares the exact request ID.
        const { error } = await db.rpc("fail_ai_chat_turn", { p_user_id: viewer.id, p_conversation_id: id, p_request_id: requestId });
        if (error) throw new HistoryError("Unable to stop the saved AI request. Please retry.", 503);
      }
      const { data, error } = await db.from("ai_chat_turns").select("status")
        .eq("conversation_id", id).eq("request_id", requestId).maybeSingle();
      if (error || data?.status === "pending") throw new HistoryError("Unable to confirm that the AI request stopped. Please retry.", 503);
      const status = data?.status === "completed" ? "completed" : data?.status === "failed" ? "stopped" : "not_started";
      return Response.json({ status }, { headers });
    });
  } catch (error) {
    return Response.json({ error: error instanceof HistoryError ? error.message : "Unable to stop the saved AI request." }, { status: error instanceof HistoryError ? error.status : 503, headers });
  }
}
