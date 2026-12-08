"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, LoaderCircle, LockKeyhole, Send, ShieldCheck } from "lucide-react";
import Image from "next/image";
import { CustomerPortalPasswordForm } from "@/components/customer-portal-password-form";
import { useCustomerPortalLanguage, usePortalContentLanguage } from "@/components/language-provider";
import { PortalExperience } from "@/components/portal-experience";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PortalData, PortalEntryDesign } from "@/lib/customer-portal";
import { portalWebsitePresentation } from "@/lib/portal-website-presentation";
import "@/app/invoices/invoices.css";
import "@/app/customer/customer.css";

async function requestPortal(url: string, method = "GET", input?: unknown) {
  const response = await fetch(url, { method, cache: "no-store", headers: input ? { "Content-Type": "application/json" } : undefined, body: input ? JSON.stringify(input) : undefined });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || "Unable to load the customer portal."), { status: response.status });
  return body;
}

export function CustomerPortal({ invoiceId, page = "home" }: { invoiceId: string; page?: string }) {
  const [data, setData] = useState<PortalData | null>(null);
  const [entryDesign, setEntryDesign] = useState<PortalEntryDesign>();
  const [email, setEmail] = useState("");
  const [login, setLogin] = useState(false);
  const [setup, setSetup] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [messageError, setMessageError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const started = useRef(false);
  const conversation = useRef<HTMLDivElement>(null);
  const followConversation = useRef(true);
  const pendingMessage = useRef<{ id: string; body: string } | null>(null);
  const endpoint = `/api/customer/invoices/${invoiceId}`;
  const hasSession = Boolean(data);
  const design = data?.design ?? entryDesign;
  const presentation = portalWebsitePresentation(design);
  const [language] = useCustomerPortalLanguage(presentation.lang, data?.design.features.languageSwitcher ?? true);
  const entryLocaleRoot = usePortalContentLanguage(language);
  const dialogLocaleRoot = usePortalContentLanguage(language);
  const refresh = useCallback(async () => {
    try {
      const next: PortalData = await requestPortal(endpoint);
      setData(next); setEntryDesign(next.design); setEmail(next.email); setLogin(false);
      return next;
    } catch (err) {
      if ((err as { status?: number }).status === 401 || (err as { status?: number }).status === 403) { setData(null); setLogin(true); }
      throw err;
    }
  }, [endpoint]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const key = new URLSearchParams(window.location.hash.slice(1)).get("key");
        // Do not leave a bearer credential in browser history after exchange.
        if (key) {
          window.history.replaceState(null, "", window.location.pathname);
          const result = await requestPortal("/api/customer/session", "POST", { invoiceId, key });
          setEntryDesign(result.entryDesign);
          setEmail(result.email);
          if (result.requiresLogin) { setLogin(true); return; }
        }
        await refresh();
      } catch (err) { setError((err as Error).message); }
      finally { setLoading(false); }
    })();
  }, [invoiceId, refresh]);
  useEffect(() => {
    if (!hasSession) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh().catch(err => setError(err.message)); }, 5000);
    return () => window.clearInterval(timer);
  }, [hasSession, refresh]);
  const messageCount = data?.messages.length ?? 0;
  useEffect(() => {
    if (conversation.current && followConversation.current) conversation.current.scrollTop = conversation.current.scrollHeight;
  }, [messageCount, hasSession]);
  async function manualRefresh() {
    setRefreshing(true); setError("");
    try { await refresh(); setNotice("Everything is up to date."); }
    catch (err) { setError((err as Error).message); }
    finally { setRefreshing(false); }
  }
  async function secure(event: FormEvent) {
    event.preventDefault();
    if (!login && password !== confirmation) { setError("Your passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      await requestPortal("/api/customer/session", "PATCH", { action: login ? "login" : "set-password", password });
      setPassword(""); setConfirmation(""); setSetup(false);
      await refresh(); setNotice("You are signed in securely.");
    } catch (err) {
      setError((err as Error).message);
      if ((err as { status?: number }).status === 409) { setData(null); setSetup(false); setLogin(true); }
    }
    finally { setBusy(false); }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!message.trim() || sending) return;
    setSending(true); setMessageError("");
    if (pendingMessage.current?.body !== message.trim()) pendingMessage.current = { id: crypto.randomUUID(), body: message.trim() };
    try {
      await requestPortal(`${endpoint}/messages`, "POST", pendingMessage.current);
      pendingMessage.current = null; setMessage(""); followConversation.current = true; await refresh();
    } catch (err) { setMessageError((err as Error).message); }
    finally { setSending(false); }
  }
  const securityForm = <CustomerPortalPasswordForm email={email} login={login} controls={{
    password, confirmation, busy, error, onPasswordChange: setPassword, onConfirmationChange: setConfirmation, onSubmit: secure,
  }} />;
  if (!data || loading) return <main {...presentation} ref={entryLocaleRoot} className="customer-portal portal-entry portal-website-theme" lang={language} data-no-translate data-theme={design?.theme}>
    <section className="portal-entry-card">
      {design?.logoUrl
        ? <Image src={design.logoUrl} alt={design.brandName} width={160} height={48} unoptimized referrerPolicy="no-referrer" className="portal-custom-logo" data-no-translate />
        : design && <strong className="portal-brand-name" data-no-translate>{design.brandName}</strong>}
      {loading ? <><LoaderCircle className="portal-spinner" /><p role="status">Opening your customer portal…</p></> : <>
        <span className="portal-section-icon"><ShieldCheck /></span>
        <div><p className="portal-eyebrow">YOUR PRIVATE WORKSPACE</p><h1>Customer portal</h1></div>
        <p className="portal-muted">{login && email ? "Welcome back. Sign in to view your invoice and order." : "Scan the QR code on your invoice to open your private customer portal."}</p>
        {login && email ? securityForm : error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <p className="portal-entry-footer"><LockKeyhole />Private access. Connected to your invoice.</p>
      </>}
    </section>
  </main>;
  return <>
    <PortalExperience data={data} invoiceId={invoiceId} page={page} busy={busy || sending} refreshing={refreshing} onRefresh={() => void manualRefresh()}
      onSignout={() => { setBusy(true); void requestPortal("/api/customer/session", "DELETE").then(() => { setData(null); setEmail(""); setLogin(false); setError(""); setNotice(""); setSetup(false); }).catch(err => setError(err.message)).finally(() => setBusy(false)); }}
      conversation={conversation} onConversationScroll={() => { const log = conversation.current; if (log) followConversation.current = log.scrollHeight - log.scrollTop - log.clientHeight < 64; }}
      notifications={<>{error && !setup && <p role="alert" className="text-sm text-destructive">{error}</p>}{notice && <p role="status" className="portal-notice">{notice}</p>}</>}
      security={data.needsPassword && <aside className="portal-security"><ShieldCheck /><div><strong>A little extra peace of mind</strong><p>Add a password to keep your invoice and conversations protected.</p></div><Button variant="outline" disabled={busy || sending} onClick={() => { setError(""); setSetup(true); }}>Set password<ChevronRight /></Button></aside>}
      composer={<form onSubmit={send} className="portal-composer" aria-busy={sending}><label className="sr-only" htmlFor="customer-message">Message our team</label><Textarea id="customer-message" disabled={sending} value={message} onChange={e => setMessage(e.target.value)} maxLength={4000} required placeholder="How can we help?" />{messageError && <p role="alert" className="portal-message-error">{messageError}</p>}<div className="portal-composer-actions"><p><LockKeyhole />Private conversation</p><Button type="submit" disabled={busy || sending || !message.trim()}>{sending ? <LoaderCircle className="portal-spinner" /> : <Send />}{sending ? "Sending…" : "Send message"}</Button></div></form>}
    />
    <Dialog open={setup} onOpenChange={setSetup}><DialogContent {...presentation} ref={dialogLocaleRoot} className="portal-website-theme" lang={language} data-no-translate><DialogHeader><DialogTitle>Secure your customer account</DialogTitle><DialogDescription>Create a password to protect your invoice and conversations.</DialogDescription></DialogHeader>{securityForm}</DialogContent></Dialog>
  </>;
}
