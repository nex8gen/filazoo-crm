import "server-only";
import type { WorkspaceViewer } from "../auth";
import { createSupabaseAdmin } from "../supabase/admin";
import { HistoryError, ownedConversation } from "./chat-history-server";
import { stoppedChatTurnMessage, type HistoryReference } from "./chat-history";

const cancellationPollMs = 3_000;

/** The saved request lock is shared across function instances. */
export function watchBackgroundChatTurn(reference: HistoryReference, viewer: WorkspaceViewer) {
  const controller = new AbortController();
  const { signal } = controller;
  const db = createSupabaseAdmin();
  const stopped = new HistoryError(stoppedChatTurnMessage, 409);
  let timer: ReturnType<typeof setTimeout>;

  function assertActive(activeRequest?: string | null) {
    signal.throwIfAborted();
    if (activeRequest !== reference.requestId) {
      controller.abort(stopped);
      throw stopped;
    }
  }

  async function poll() {
    try {
      const { data, error } = await db.from("ai_conversations").select("active_request")
        .eq("id", reference.conversationId).eq("user_id", viewer.id)
        .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(cancellationPollMs)])).maybeSingle();
      if (!error) assertActive(data?.active_request);
    } catch { /* A failed poll leaves immediate checks and the database completion guard in place. */ }
    if (!signal.aborted) timer = setTimeout(() => void poll(), cancellationPollMs);
  }
  timer = setTimeout(() => void poll(), cancellationPollMs);

  return {
    signal,
    async verify() {
      signal.throwIfAborted();
      const row = await ownedConversation(reference.conversationId, viewer);
      assertActive(row.active_request);
    },
    dispose() { clearTimeout(timer); controller.abort(); },
  };
}
