"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { conversationScope, historyExpired, type Conversation, type ConversationInput, type HistoryDetail, type HistoryMessage, type HistoryReference } from "@/lib/ai/chat-history";
import { HistoryHttpError, requestHistoryJson } from "@/lib/ai/history-http";

const jsonRequest = (url: string, init?: RequestInit) => requestHistoryJson(url, init, fetch);
type ConversationChange = (conversation: Conversation, localPending?: boolean) => void;
type LocalTurn = { conversation: Conversation; requestId: string };
function rememberVersion(versions: Map<string, number>, conversation: Conversation) {
  if ((versions.get(conversation.id) ?? -1) >= conversation.version) return;
  versions.delete(conversation.id);
  versions.set(conversation.id, conversation.version);
  if (versions.size > 100) versions.delete(versions.keys().next().value!);
}

export function useAiConversation(input: ConversationInput, onRestore: (detail: HistoryDetail, prepend?: boolean, preserveDraft?: boolean) => void, enabled = true, browseAll = false, autoResume = true, browsePage = false, includeFiles = false, onConversationChange?: ConversationChange) {
  const encoded = JSON.stringify(input);
  const scope = conversationScope(input);
  const choices = useRef(new Map<string, Conversation | null>());
  const localTurns = useRef(new Map<string, LocalTurn>());
  const knownVersions = useRef(new Map<string, number>());
  const [state, setState] = useState<{ scope: string; conversation: Conversation | null; loading: boolean; error: string | null; errorStatus?: number; openingId?: string; hasMore?: boolean; before?: number; attachments?: HistoryDetail["attachments"]; accessUnverified?: boolean }>({ scope, conversation: null, loading: enabled && autoResume, error: null });
  const restore = useEffectEvent(onRestore);
  const notifyConversationChange = useEffectEvent((conversation: Conversation, localPending?: boolean) => onConversationChange?.(conversation, localPending));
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
          conversation = (list.conversations as Conversation[]).filter(c => c.version > 0 || c.pending).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null;
          detail = list.detail ?? null;
        }
        if (conversation && !detail) detail = await jsonRequest(`/api/ai/history/${conversation.id}`, { signal: controller.signal });
        if (controller.signal.aborted || selection.current !== generation) return;
        const active = detail?.conversation ?? null;
        if (active && active.version < (knownVersions.current.get(active.id) ?? -1)) throw new HistoryHttpError("Saved conversations are temporarily unavailable. Retry loading them.", 503);
        if (active) rememberVersion(knownVersions.current, active);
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
  const conversationId = current.conversation?.id;
  const waitingForSavedReply = Boolean(current.conversation?.pending && !current.loading && !current.error);
  useEffect(() => {
    if (!enabled || !conversationId || !waitingForSavedReply) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refreshPending() {
      if (controller.signal.aborted || choices.current.get(scope)?.id !== conversationId) return;
      const generation = selection.current;
      if (!localTurns.current.has(conversationId!)) {
        try {
          const detail: HistoryDetail = await jsonRequest(`/api/ai/history/${conversationId}${includeFiles ? "?files=true" : ""}`, { signal: controller.signal });
          if (controller.signal.aborted || generation !== selection.current) return;
          if (!detail.conversation.pending && !localTurns.current.has(conversationId!) && detail.conversation.version >= (knownVersions.current.get(conversationId!) ?? -1)) {
            if (choices.current.get(scope)?.id !== conversationId) return;
            const prior = choices.current.get(scope);
            choices.current.set(scope, detail.conversation);
            rememberVersion(knownVersions.current, detail.conversation);
            if (detail.conversation.version > (prior?.version ?? -1)) restore(detail, false, true);
            setState(value => value.scope === scope && value.conversation?.id === conversationId
              ? { ...value, conversation: detail.conversation, hasMore: detail.hasMore, before: detail.before, attachments: detail.attachments }
              : value);
            notifyConversationChange(detail.conversation, false);
            return;
          }
        } catch (error) {
          if (controller.signal.aborted || generation !== selection.current) return;
          if (error instanceof HistoryHttpError && [401, 403, 404].includes(error.status)) {
            setState(value => value.scope === scope && value.conversation?.id === conversationId
              ? { ...value, error: error.message, errorStatus: error.status, accessUnverified: true }
              : value);
            return;
          }
        }
      }
      timer = setTimeout(() => void refreshPending(), 2_500);
    }
    timer = setTimeout(() => void refreshPending(), 2_500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, scope, conversationId, waitingForSavedReply, includeFiles]);

  async function open(id: string, { recheck = false } = {}) {
    const generation = ++selection.current;
    openingRequest.current?.abort();
    const controller = new AbortController();
    openingRequest.current = controller;
    lastOpened.current = { scope, id, recheck };
    setState((s) => ({ ...s, scope, loading: true, openingId: id, error: null, accessUnverified: recheck }));
    try {
      const url = `/api/ai/history/${id}${includeFiles ? "?files=true" : ""}`;
      let detail: HistoryDetail = await jsonRequest(url, { signal: controller.signal });
      if (generation !== selection.current) return false;
      if (!recheck && detail.conversation.version < (knownVersions.current.get(id) ?? -1)) {
        detail = await jsonRequest(url, { signal: controller.signal });
        if (generation !== selection.current) return false;
        if (detail.conversation.version < (knownVersions.current.get(id) ?? -1)) throw new HistoryHttpError("Saved conversations are temporarily unavailable. Retry loading them.", 503);
      }
      const allowed = detail.conversation.projectId === input.projectId
        && (browseAll || (browsePage && detail.conversation.mode !== "customer" && detail.conversation.pathname === input.pathname) || conversationScope(detail.conversation) === scope);
      if (!allowed) throw new Error("Open the original page to continue this conversation.");
      if (recheck) {
        // Re-entering the page verifies access before reusing the transcript.
        // Keep the current draft, message position and any reply arriving in flight.
        setState((s) => ({ ...s, loading: false, openingId: undefined, accessUnverified: false, attachments: detail.attachments }));
        return true;
      }
      const localTurn = localTurns.current.get(id);
      if (localTurn && detail.conversation.version <= localTurn.conversation.version) {
        detail.conversation = { ...detail.conversation, pending: true, pendingRequestId: detail.conversation.pendingRequestId ?? localTurn.requestId };
      }
      rememberVersion(knownVersions.current, detail.conversation);
      choices.current.set(scope, detail.conversation);
      onRestore(detail);
      setState({ scope, conversation: detail.conversation, loading: false, error: null, hasMore: detail.hasMore, before: detail.before, attachments: detail.attachments });
      return true;
    } catch (error) {
      if (generation === selection.current) setState((s) => ({ ...s, loading: false, openingId: undefined, error: error instanceof Error ? error.message : "Unable to open history.", errorStatus: error instanceof HistoryHttpError ? error.status : undefined }));
      return false;
    }
  }
  function publish(conversation: Conversation, localPending?: boolean) {
    rememberVersion(knownVersions.current, conversation);
    for (const [key, prior] of choices.current) {
      if (prior?.id === conversation.id && prior.version <= conversation.version) choices.current.set(key, conversation);
    }
    setState(value => value.conversation?.id === conversation.id && value.conversation.version <= conversation.version
      ? { ...value, conversation }
      : value);
    onConversationChange?.(conversation, localPending);
  }

  async function ensure(requestId: string, options?: { onConversation?: (conversation: Conversation) => void; signal?: AbortSignal }): Promise<HistoryReference> {
    if (current.loading) throw new Error("Wait for saved history to load.");
    if (current.error) throw new Error(current.error);
    const generation = selection.current;
    let conversation = choices.current.get(scope);
    if (conversation && historyExpired(conversation)) throw new Error("This conversation was deleted after 7 days. Start a new conversation.");
    if (!conversation) {
      const result = await jsonRequest("/api/ai/history", { method: "POST", headers: { "Content-Type": "application/json" }, body: encoded, signal: options?.signal });
      conversation = result.conversation as Conversation;
    }
    options?.signal?.throwIfAborted();
    if (conversation.archived) throw new Error("Restore this archived conversation from History before continuing.");
    if (conversation.pending || localTurns.current.has(conversation.id)) throw new Error("A saved request is still processing. Reopen this conversation from History to check its reply.");
    const pendingConversation = { ...conversation, pending: true, pendingRequestId: requestId };
    localTurns.current.set(conversation.id, { conversation: pendingConversation, requestId });
    options?.onConversation?.(pendingConversation);
    if (generation === selection.current) {
      choices.current.set(scope, pendingConversation);
      setState(value => value.scope === scope
        ? { ...value, conversation: pendingConversation }
        : value);
    }
    onConversationChange?.(pendingConversation, true);
    return { conversationId: conversation.id, requestId, version: conversation.version, ...(input.projectId ? { projectId: input.projectId } : {}) };
  }
  function accept(result: { conversationId: string; version: number; title?: string; summary?: string } | undefined) {
    if (!result) return;
    const prior = localTurns.current.get(result.conversationId)?.conversation
      ?? [...choices.current.values()].find(conversation => conversation?.id === result.conversationId);
    if (!prior || prior.version >= result.version) return;
    const conversation = { ...prior, version: result.version, title: result.title ?? prior.title, summary: result.summary ?? prior.summary, pending: false, pendingRequestId: undefined, updated_at: new Date().toISOString() };
    localTurns.current.delete(conversation.id);
    publish(conversation, false);
  }
  function finish(reference: HistoryReference, { uncertain = false }: { uncertain?: boolean } = {}) {
    const turn = localTurns.current.get(reference.conversationId);
    if (turn?.requestId !== reference.requestId) return;
    localTurns.current.delete(reference.conversationId);
    publish({ ...turn.conversation, pending: uncertain, pendingRequestId: uncertain ? reference.requestId : undefined }, false);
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
    knownVersions.current.delete(id);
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
  return { ...current, scope, browseAll, browsePage, open, ensure, accept, finish, update, forget, newConversation, loadOlder, retry, recheckAccess };
}
export type AiConversationController = ReturnType<typeof useAiConversation>;
