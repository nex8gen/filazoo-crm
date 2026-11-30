"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { conversationScope, historyExpired, type Conversation, type ConversationInput, type HistoryDetail, type HistoryMessage, type HistoryReference } from "@/lib/ai/chat-history";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";

const jsonRequest = (url: string, init?: RequestInit) => requestHistoryJson(url, init, fetch);

export function useAiConversation(input: ConversationInput, onRestore: (detail: HistoryDetail, prepend?: boolean, preserveDraft?: boolean) => void, enabled = true, browseAll = false, autoResume = true, browsePage = false, includeFiles = false) {
  const encoded = JSON.stringify(input);
  const scope = conversationScope(input);
  const choices = useRef(new Map<string, Conversation | null>());
  const [state, setState] = useState<{ scope: string; conversation: Conversation | null; loading: boolean; error: string | null; errorStatus?: number; openingId?: string; hasMore?: boolean; before?: number; attachments?: HistoryDetail["attachments"]; accessUnverified?: boolean }>({ scope, conversation: null, loading: enabled && autoResume, error: null });
  const restore = useEffectEvent(onRestore);
  const selection = useRef(0);
  const [reload, setReload] = useState(0);
  const lastOpened = useRef<{ scope: string; id: string; recheck: boolean } | null>(null);
  const openingRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const invalidate = () => { selection.current++; openingRequest.current?.abort(); };
    if (!enabled || !autoResume) return invalidate;
    const controller = new AbortController();
    const generation = ++selection.current;
    async function load() {
      setState({ scope, conversation: choices.current.get(scope) ?? null, loading: true, error: null });
      try {
        let conversation = choices.current.get(scope);
        let detail: HistoryDetail | null = null;
        if (conversation === undefined) {
          const list = await jsonRequest(`/api/ai/history?${new URLSearchParams({ scope, resume: "true", detail: "true" })}`, { signal: controller.signal });
          conversation = (list.conversations as Conversation[]).filter((c) => c.version > 0).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null;
          detail = list.detail ?? null;
        }
        if (conversation && !detail) detail = await jsonRequest(`/api/ai/history/${conversation.id}`, { signal: controller.signal });
        if (controller.signal.aborted || selection.current !== generation) return;
        const active = detail?.conversation ?? null;
        choices.current.set(scope, active);
        if (detail) restore(detail, false, true);
        setState({ scope, conversation: active, loading: false, error: null, hasMore: detail?.hasMore, before: detail?.before });
      } catch (error) {
        if (!controller.signal.aborted && selection.current === generation) setState({ scope, conversation: null, loading: false, error: error instanceof Error ? error.message : "Unable to restore history.", errorStatus: error instanceof HistoryHttpError ? error.status : undefined });
      }
    }
    void load();
    return () => { controller.abort(); openingRequest.current?.abort(); invalidate(); };
  }, [scope, enabled, reload, autoResume]);

  const current = state.scope === scope ? state : { scope, conversation: null, loading: enabled && autoResume, error: null };
  async function open(id: string, { recheck = false } = {}) {
    const generation = ++selection.current;
    openingRequest.current?.abort();
    const controller = new AbortController();
    openingRequest.current = controller;
    lastOpened.current = { scope, id, recheck };
    setState((s) => ({ ...s, scope, loading: true, openingId: id, error: null, accessUnverified: recheck }));
    try {
      const detail: HistoryDetail = await jsonRequest(`/api/ai/history/${id}${includeFiles ? "?files=true" : ""}`, { signal: controller.signal });
      if (generation !== selection.current) return false;
      const allowed = browseAll || (browsePage && detail.conversation.mode !== "customer" && detail.conversation.pathname === input.pathname) || conversationScope(detail.conversation) === scope;
      if (!allowed) throw new Error("Open the original page to continue this conversation.");
      if (recheck) {
        // Re-entering the page verifies access before reusing the transcript.
        // Keep the current draft, message position and any reply arriving in flight.
        setState((s) => ({ ...s, loading: false, openingId: undefined, accessUnverified: false, attachments: detail.attachments }));
        return true;
      }
      choices.current.set(scope, detail.conversation);
      onRestore(detail);
      setState({ scope, conversation: detail.conversation, loading: false, error: null, hasMore: detail.hasMore, before: detail.before, attachments: detail.attachments });
      return true;
    } catch (error) {
      if (generation === selection.current) setState((s) => ({ ...s, loading: false, openingId: undefined, error: error instanceof Error ? error.message : "Unable to open history.", errorStatus: error instanceof HistoryHttpError ? error.status : undefined }));
      return false;
    }
  }
  async function ensure(requestId: string): Promise<HistoryReference> {
    if (current.loading) throw new Error("Wait for saved history to load.");
    if (current.error) throw new Error(current.error);
    let conversation = choices.current.get(scope);
    if (conversation && historyExpired(conversation)) throw new Error("This conversation was deleted after 7 days. Start a new conversation.");
    if (!conversation) {
      const result = await jsonRequest("/api/ai/history", { method: "POST", headers: { "Content-Type": "application/json" }, body: encoded });
      conversation = result.conversation as Conversation;
      choices.current.set(scope, conversation);
      setState((s) => s.scope === scope ? { scope, conversation: conversation!, loading: false, error: null } : s);
    }
    if (conversation.archived) throw new Error("Restore this archived conversation from History before continuing.");
    if (conversation.pending) throw new Error("A saved request is still processing. Reopen this conversation from History to check its reply.");
    return { conversationId: conversation.id, requestId, version: conversation.version };
  }
  function accept(result: { conversationId: string; version: number; title?: string; summary?: string } | undefined) {
    const prior = choices.current.get(scope);
    if (!result || !prior || prior.id !== result.conversationId) return;
    const conversation = { ...prior, version: result.version, title: result.title ?? prior.title, summary: result.summary ?? prior.summary, pending: false, updated_at: new Date().toISOString() };
    choices.current.set(scope, conversation);
    setState((s) => s.scope === scope ? { ...s, conversation } : s);
  }
  function newConversation(target?: ConversationInput) {
    const nextScope = target ? conversationScope(target) : scope;
    selection.current++;
    openingRequest.current?.abort();
    lastOpened.current = null;
    choices.current.set(nextScope, null);
    setState({ scope: nextScope, conversation: null, loading: false, error: null });
  }
  function update(patch: { title?: string; pinned?: boolean; archived?: boolean }) {
    const prior = choices.current.get(scope);
    if (!prior) return;
    const conversation = { ...prior, ...patch, ...(patch.title ? { title: patch.title.trim() } : {}) };
    choices.current.set(scope, conversation);
    setState((s) => s.scope === scope ? { ...s, conversation } : s);
  }
  function forget(id: string) {
    for (const [key, choice] of choices.current) if (choice?.id === id) choices.current.delete(key);
    if (current.conversation?.id === id) newConversation();
  }
  async function loadOlder(messageId?: string) {
    if (!current.conversation || !current.hasMore || current.loading) return false;
    const generation = ++selection.current;
    openingRequest.current?.abort();
    const controller = new AbortController();
    openingRequest.current = controller;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const pages: HistoryMessage[][] = [];
      const actionResults: HistoryDetail["actionResults"] = {};
      let detail: HistoryDetail;
      let before = current.before;
      let found = false;
      do {
        detail = await jsonRequest(`/api/ai/history/${current.conversation.id}?before=${before}`, { signal: controller.signal });
        if (generation !== selection.current) return false;
        pages.push(detail.messages);
        Object.assign(actionResults, detail.actionResults);
        found = Boolean(messageId && detail.messages.some((message) => message.id === messageId));
        if (!messageId || found || !detail.hasMore) break;
        if (detail.before === undefined || (before !== undefined && detail.before >= before)) throw new Error("Unable to find the earlier message.");
        before = detail.before;
      } while (true);
      onRestore({ ...detail, messages: pages.reverse().flat(), actionResults }, true);
      setState((s) => ({ ...s, loading: false, before: detail.before, hasMore: detail.hasMore }));
      return !messageId || found;
    } catch (error) {
      if (generation === selection.current) setState((s) => ({ ...s, loading: false, error: error instanceof Error ? error.message : "Unable to load older messages.", errorStatus: error instanceof HistoryHttpError ? error.status : undefined }));
      return false;
    }
  }
  const retry = () => { if (!autoResume && lastOpened.current?.scope === scope) void open(lastOpened.current.id, { recheck: lastOpened.current.recheck }); else setReload(value => value + 1); };
  const recheckAccess = () => {
    if (current.conversation && !current.loading) return open(current.conversation.id, { recheck: true });
  };
  return { ...current, scope, browseAll, browsePage, open, ensure, accept, update, forget, newConversation, loadOlder, retry, recheckAccess };
}
export type AiConversationController = ReturnType<typeof useAiConversation>;
