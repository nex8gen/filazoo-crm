"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import { PortalLocalTime } from "@/components/portal-local-time";
import { useBackgroundRefresh } from "@/components/use-background-refresh";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const chatCopy = {
  en: {
    title: "Chat support",
    description: "Message our support team. You can return to this conversation in this browser.",
    conversation: "Support conversation",
    loading: "Opening chat…",
    empty: "No messages yet.",
    unavailable: "Chat could not be refreshed.",
    retry: "Retry",
    customer: "You",
    staff: "Support team",
    message: "Message",
    placeholder: "Write your message…",
    send: "Send message",
    sending: "Sending…",
    sendFailed: "Your message could not be sent. Please try again.",
    slowDown: "Please wait a moment before sending another message.",
  },
  "zh-CN": {
    title: "在线客服",
    description: "给客服团队留言。您可以在此浏览器中返回并继续对话。",
    conversation: "客服对话",
    loading: "正在打开对话…",
    empty: "暂无消息。",
    unavailable: "暂时无法刷新对话。",
    retry: "重试",
    customer: "您",
    staff: "客服团队",
    message: "消息",
    placeholder: "请输入您的消息…",
    send: "发送消息",
    sending: "正在发送…",
    sendFailed: "无法发送消息，请重试。",
    slowDown: "请稍候再发送消息。",
  },
};

type ChatMessage = { id: string; sender: "customer" | "staff"; body: string; created_at: string };
type OutboundChatMessage = Pick<ChatMessage, "id" | "body">;

async function requestChat(workspaceId: string, signal: AbortSignal, message?: OutboundChatMessage) {
  const endpoint = "/api/customer/website-chat";
  const response = message
    ? await fetch(endpoint, {
      method: "POST", cache: "no-store", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, ...message }),
    })
    : await fetch(`${endpoint}?${new URLSearchParams({ workspaceId })}`, { cache: "no-store", signal });
  if (!response.ok) return { status: response.status, messages: null };
  const data: { messages?: ChatMessage[] } | null = await response.json().catch(() => null);
  return { status: response.status, messages: Array.isArray(data?.messages) ? data.messages : null };
}

export function WebsiteChat({ workspaceId, language, preview = false }: {
  workspaceId: string;
  language: keyof typeof chatCopy;
  preview?: boolean;
}) {
  const copy = chatCopy[language];
  const headingId = useId();
  const inputId = useId();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<"sendFailed" | "slowDown" | null>(null);
  const readRequest = useRef<AbortController | null>(null);
  const sendRequest = useRef<AbortController | null>(null);
  const unsent = useRef<OutboundChatMessage | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  const refresh = useCallback(async () => {
    if (preview || readRequest.current || sendRequest.current) return;
    const request = new AbortController();
    readRequest.current = request;
    const timeout = window.setTimeout(() => request.abort(), 10_000);
    try {
      const result = await requestChat(workspaceId, request.signal);
      if (readRequest.current !== request) return;
      if (result.messages) setMessages(result.messages);
      setReadFailed(!result.messages);
    } catch {
      if (readRequest.current === request) setReadFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (readRequest.current === request) readRequest.current = null;
    }
  }, [preview, workspaceId]);

  useBackgroundRefresh(refresh, !preview, 5);
  useEffect(() => () => {
    readRequest.current?.abort();
    sendRequest.current?.abort();
    readRequest.current = null;
    sendRequest.current = null;
  }, [preview, workspaceId]);

  const latestMessageId = messages?.at(-1)?.id;
  useEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [latestMessageId]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (preview || !messages || readFailed || !body || sendRequest.current) return;
    if (unsent.current?.body !== body) unsent.current = { id: crypto.randomUUID(), body };

    readRequest.current?.abort();
    readRequest.current = null;
    const request = new AbortController();
    sendRequest.current = request;
    const timeout = window.setTimeout(() => request.abort(), 10_000);
    setSending(true);
    setSendError(null);
    try {
      const result = await requestChat(workspaceId, request.signal, unsent.current);
      if (sendRequest.current !== request) return;
      if (!result.messages) {
        setSendError(result.status === 429 ? "slowDown" : "sendFailed");
        return;
      }
      unsent.current = null;
      follow.current = true;
      setDraft("");
      setMessages(result.messages);
    } catch {
      if (sendRequest.current === request) setSendError("sendFailed");
    } finally {
      window.clearTimeout(timeout);
      if (sendRequest.current === request) {
        sendRequest.current = null;
        setSending(false);
      }
    }
  }

  return <section className="pws-section" aria-labelledby={headingId}>
    <div className="mx-auto w-full max-w-2xl">
      <h1 id={headingId} className="text-3xl font-semibold tracking-tight">{copy.title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{copy.description}</p>
      <div className="mt-5 rounded-xl border border-border">
        <div ref={log} role="log" aria-label={copy.conversation} tabIndex={0}
          className="flex min-h-44 max-h-[min(50svh,30rem)] flex-col gap-3 overflow-y-auto rounded-t-xl p-4 sm:p-5"
          onScroll={event => {
            const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
            follow.current = scrollHeight - scrollTop - clientHeight < 64;
          }}>
          {messages?.length ? messages.map(item => <article key={item.id}
            className={`max-w-[90%] shrink-0 rounded-lg border border-border px-3.5 py-2.5 ${item.sender === "customer" ? "self-end bg-primary/10" : "self-start bg-muted"}`}>
            <p className="mb-1 text-xs font-semibold">{copy[item.sender]}</p>
            <p className="whitespace-pre-wrap wrap-anywhere" data-no-translate>{item.body}</p>
            <span className="mt-1.5 block text-xs text-muted-foreground"><PortalLocalTime value={item.created_at} compact language={language} /></span>
          </article>) : (!readFailed || preview) && <p className="m-auto text-sm text-muted-foreground">{preview || messages ? copy.empty : copy.loading}</p>}
          {readFailed && !preview && <div className="m-auto flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
            <p>{copy.unavailable}</p><Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>{copy.retry}</Button>
          </div>}
        </div>
        <form method="post" onSubmit={send} aria-busy={sending} className="space-y-3 border-t border-border p-4 sm:p-5">
          <label className="sr-only" htmlFor={inputId}>{copy.message}</label>
          <Textarea id={inputId} value={draft} maxLength={4000} required rows={3} placeholder={copy.placeholder}
            className="max-h-52 resize-y" disabled={preview || sending} onChange={event => setDraft(event.target.value)} />
          {sendError && <p role="alert" className="text-sm text-destructive">{copy[sendError]}</p>}
          <div className="flex justify-end">
            <Button type="submit" disabled={preview || !messages || readFailed || sending || !draft.trim()}>
              <Send aria-hidden="true" />{sending ? copy.sending : copy.send}
            </Button>
          </div>
        </form>
      </div>
    </div>
  </section>;
}
