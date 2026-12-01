import "server-only";
import type { WorkspaceViewer } from "../auth";
import type { AppLanguage } from "../app-language";
import { beginSavedTurn, finishSavedTurn, failSavedTurn, saveChatUsage } from "./chat-history-server";
import { conversationMemory, memoryPrompt, pendingInvoicePrompt, type ConversationInput, type HistoryReference } from "./chat-history";
import { trackAiUsage } from "./chat-usage";
import type { ChatImage, ChatFile } from "./image-input";

export async function startChatSession(reference: HistoryReference | undefined, input: ConversationInput & { language?: AppLanguage }, viewer: WorkspaceViewer, userMessage: { role: "user" | "assistant"; content: string; images?: ChatImage[]; files?: ChatFile[] }) {
  if (!reference) return undefined; // Older API clients retain their existing behavior.
  const prior = await beginSavedTurn(reference, input, viewer);
  let rates: unknown = {};
  try { rates = JSON.parse(process.env.AI_CHAT_MODEL_RATES_JSON || "{}"); } catch { /* Unknown prices are displayed as unavailable. */ }
  const tracker = trackAiUsage(fetch, rates && typeof rates === "object" ? rates as Record<string, { input: number; output: number }> : {});
  const memory = conversationMemory(prior.messages, prior.row.summary);
  let completionAttempted = false;
  let failureAttempted = false;
  const started = Date.now();
  let flushed = false;
  return {
    replay: prior.replay,
    messages: [...memory.messages, userMessage],
    previousReply: prior.messages.findLast(message => message.role === "assistant"),
    summaryPrompt: memoryPrompt(memory.summary) + pendingInvoicePrompt("pendingInvoices" in prior ? prior.pendingInvoices ?? [] : []),
    completedActionIds: prior.completedActionIds,
    fetcher: tracker.fetcher,
    async complete(payload: { output: string; [key: string]: unknown }) {
      completionAttempted = true;
      return finishSavedTurn(reference, viewer, prior, userMessage, { ...payload, durationMs: Date.now() - started }, input.language);
    },
    async fail() {
      if (completionAttempted || failureAttempted || prior.replay) return;
      failureAttempted = true;
      await failSavedTurn(reference, viewer);
    },
    async flush() { if (!flushed && !prior.replay) { flushed = true; await saveChatUsage(reference, viewer, tracker.usage); } },
  };
}
