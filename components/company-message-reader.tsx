"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Send } from "lucide-react";
import { CompanyChannelIcon, companyChannelLabels } from "@/components/company-conversation-channels";
import { useLanguage } from "@/components/language-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { companyPortalHref } from "@/lib/company-portal";
import { messageConversationChannel } from "@/lib/company-conversation-channels";
import type { MessengerThread } from "@/lib/messenger";

export function CompanyMessageReader({ thread, companyId, canReply, onBack, onUpdated }: {
  thread: MessengerThread;
  companyId: string;
  canReply: boolean;
  onBack: () => void;
  onUpdated: () => void;
}) {
  const { language } = useLanguage();
  const [body, setBody] = useState("");
  const [sentMessages, setSentMessages] = useState<MessengerThread["messages"]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const pendingReply = useRef<{ id: string; body: string } | null>(null);
  const sendingRef = useRef(false);
  const messageLog = useRef<HTMLDivElement>(null);
  const messages = useMemo(() => [...new Map([...sentMessages, ...thread.messages].map(message => [message.id, message])).values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [sentMessages, thread.messages]);
  const latestMessageId = messages.at(-1)?.id;
  const channel = messageConversationChannel(thread);
  const label = companyChannelLabels[channel];
  const messengerHref = "/messenger?" + new URLSearchParams({ companyId, thread: thread.id });
  const timestamp = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });

  useEffect(() => {
    const log = messageLog.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [latestMessageId]);

  async function reply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = body.trim();
    if (!thread.invoiceId || !canReply || !text || sendingRef.current) return;
    const operation = pendingReply.current?.body === text ? pendingReply.current : { id: crypto.randomUUID(), body: text };
    pendingReply.current = operation;
    sendingRef.current = true;
    setSending(true);
    setError("");
    try {
      const response = await fetch(`/api/invoices/${encodeURIComponent(thread.invoiceId)}/portal?companyId=${encodeURIComponent(companyId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", ...operation }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true) throw new Error(result?.error || "Unable to send your reply. Try again.");
      setSentMessages(current => [...current, { ...operation, type: "text", status: "sent", direction: "outbound", createdAt: new Date().toISOString() }]);
      pendingReply.current = null;
      setBody("");
      onUpdated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to send your reply. Try again.");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return <section aria-label={label + " conversation"} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
    <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
      <Button type="button" size="sm" variant="ghost" onClick={onBack}><ArrowLeft />Conversations</Button>
      {thread.invoiceId ? <Link href={companyPortalHref(companyId, thread.invoiceId)} className={buttonVariants({ size: "sm", variant: "outline" })}>Invoice details<ArrowUpRight /></Link>
        : <Link href={messengerHref} prefetch={false} className={buttonVariants({ size: "sm", variant: "outline" })}>Open in Messenger<ArrowUpRight /></Link>}
    </div>
    <header className="flex shrink-0 items-center gap-3 border-b px-5 py-4">
      <div className="grid size-9 shrink-0 place-items-center rounded-full bg-muted"><CompanyChannelIcon channel={channel} className="size-4" /></div>
      <div className="min-w-0">
        <h2 data-no-translate className="truncate text-base font-semibold">{thread.customer}</h2>
        <p className="text-xs text-muted-foreground">{label}{thread.contextLabel ? ` · ${thread.contextLabel}` : ""}</p>
      </div>
    </header>
    <div ref={messageLog} role="log" aria-label={label + " messages"} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
      {messages.map(message => {
        const outbound = message.direction === "outbound";
        return <article key={message.id} className={`w-fit max-w-[85%] rounded-lg px-3.5 py-2.5 text-sm ${outbound ? "ml-auto bg-primary/10" : "bg-muted"}`}>
          <p className="mb-1 font-semibold" data-no-translate={!outbound || undefined}>{outbound ? "Your team" : thread.customer}</p>
          <p data-no-translate className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.body}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <time dateTime={message.createdAt}>{timestamp.format(new Date(message.createdAt))}</time>
            {message.status === "failed" ? <span className="text-destructive">Delivery failed</span> : null}
          </div>
        </article>;
      })}
    </div>
    {thread.invoiceId && canReply ? <form onSubmit={reply} className="shrink-0 space-y-2 border-t p-4">
      <Textarea aria-label="Reply to customer" placeholder="Write a reply…" value={body} onChange={event => setBody(event.target.value)} maxLength={4000} rows={3} required disabled={sending} />
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end"><Button type="submit" size="sm" disabled={sending || !body.trim()}><Send />{sending ? "Sending…" : "Send reply"}</Button></div>
    </form> : null}
  </section>;
}
