"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Copy, Globe, LoaderCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { updatePortalDomain } from "@/app/customer-portal/domains/actions";
import { portalDomainLabels, type PortalDomain } from "@/lib/portal-domains";

export function PortalDomainSettings({ domain: initial, hostingReady, canWrite, embedded = false }: { domain: PortalDomain | null; hostingReady: boolean; canWrite: boolean; embedded?: boolean }) {
  const [domain, setDomain] = useState(initial);
  const [hostname, setHostname] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const locked = useRef(false);
  const connected = domain?.status === "connected";
  const showDnsSetup = domain?.status === "pending_dns" || domain?.status === "pending_ssl";
  const Heading = embedded ? "h2" : "h1";
  const HostnameHeading = embedded ? "h3" : "h2";

  async function run(action: "connect" | "verify" | "disconnect") {
    if (!canWrite || locked.current) return;
    locked.current = true;
    setBusy(action);
    setError("");
    try {
      const result = await updatePortalDomain(action, hostname);
      if ("error" in result) {
        setError(result.error || "Unable to update your domain.");
        if (result.domain !== undefined) setDomain(result.domain);
      } else {
        setDomain(result.domain);
        if (action === "disconnect") toast.success("Custom domain disconnected. Your standard portal links still work.");
        else if (result.domain?.status === "connected") toast.success("Your custom domain is connected and secured with HTTPS.");
      }
    } catch {
      setError("Unable to update your domain. Please try again.");
    } finally {
      locked.current = false;
      setBusy("");
    }
  }

  function submit(event: FormEvent) { event.preventDefault(); void run("connect"); }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Copied to clipboard.", { id: "portal-domain-copy" });
    } catch {
      toast.error("Unable to copy. Select and copy the record manually.", { id: "portal-domain-copy" });
    }
  }

  const content = <div className={embedded ? "space-y-5" : "mx-auto max-w-3xl space-y-5"}>
      {!embedded && <Link href="/customer-portal" className="inline-flex items-center gap-2 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
        <ArrowLeft className="size-4" aria-hidden="true" />Back to website
      </Link>}

      <header className={embedded ? "flex flex-wrap items-center justify-between gap-3" : undefined}>
        <div>
          <Heading className={embedded ? "text-lg font-semibold tracking-tight" : "text-2xl font-semibold tracking-tight sm:text-[1.75rem]"}>Website domain</Heading>
          {!domain && <p className="mt-1 text-sm leading-6 text-muted-foreground">Connect a custom domain to your website.</p>}
        </div>
        {embedded && <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/customer-portal" />}>
          Manage website<ArrowUpRight aria-hidden="true" />
        </Button>}
      </header>

      {!canWrite && <p className="rounded-lg bg-muted/45 p-3 text-sm text-muted-foreground">Only workspace admins can connect or disconnect a domain.</p>}
      {!hostingReady && <p role="status" className="rounded-lg bg-muted/45 p-3 text-sm text-muted-foreground">Custom domain connections are not enabled for this installation yet. The installation administrator needs to enable domain hosting first.</p>}
      {error && <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

      {domain ? <>
        <section aria-labelledby="portal-domain-hostname" className="rounded-xl border bg-card shadow-xs">
          <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-foreground"><Globe className="size-5" aria-hidden="true" /></span>
              <div className="min-w-0 space-y-1.5">
                <HostnameHeading id="portal-domain-hostname" data-no-translate className="text-base leading-5 font-semibold wrap-anywhere">{domain.hostname}</HostnameHeading>
                <Badge variant="secondary" className={connected ? "rounded-full bg-emerald-500/10 px-2 text-emerald-700 dark:text-emerald-400" : "rounded-full px-2"}>
                  {connected && <Check aria-hidden="true" />}{portalDomainLabels[domain.status]}
                </Badge>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              {connected && <Button size="sm" className="grow max-sm:h-10 sm:grow-0" nativeButton={false} render={<a href={`https://${domain.hostname}`} target="_blank" rel="noopener noreferrer" />}>
                View website<ArrowUpRight aria-hidden="true" />
              </Button>}
              <Button type="button" variant="outline" size="sm" className={connected ? "grow max-sm:h-10 sm:grow-0" : "max-sm:h-10"} disabled={!canWrite || !hostingReady || Boolean(busy) || domain.status === "disconnecting"} onClick={() => void run("verify")}>
                {busy === "verify" ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
                Check connection
              </Button>
            </div>
          </div>
          {domain.message && <p role="status" className="border-t px-4 py-3 text-sm leading-5 text-muted-foreground sm:px-5">{domain.message}</p>}
        </section>

        {domain.records.length > 0 && <details key={showDnsSetup ? "setup" : "reference"} open={showDnsSetup} className="group rounded-xl border bg-card shadow-xs">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-4 text-sm font-semibold hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5 [&::-webkit-details-marker]:hidden">
            DNS records<ChevronDown className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-4 border-t p-4 sm:p-5">
            {showDnsSetup ? <div className="space-y-1">
              <h3 className="text-sm font-medium">Add these records at your DNS provider</h3>
              <p className="text-xs leading-5 text-muted-foreground">Use the full record names below, or just the subdomain if your provider adds your domain automatically. Keep these records in place. Turn off proxying while connecting.</p>
            </div> : <p className="text-sm text-muted-foreground">Keep these records in place to maintain the connection.</p>}

            <div className="overflow-hidden rounded-lg border">
              <div aria-hidden="true" className="hidden grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.15fr)] gap-4 border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid">
                <span>Type</span><span>Name</span><span>Value</span>
              </div>
              <ul aria-label="Required custom domain DNS records" className="divide-y">
                {domain.records.map((record, index) => <li key={`${record.type}:${record.name}:${index}`} className="grid gap-3 px-3 py-3 sm:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1.15fr)] sm:gap-4">
                  <Badge variant="outline" data-no-translate className="w-fit self-start font-mono sm:mt-1">{record.type}</Badge>
                  {[
                    { label: "Name", value: record.name, copyLabel: `Copy DNS name ${record.name}` },
                    { label: "Value", value: record.value, copyLabel: `Copy ${record.type} value` },
                  ].map(({ label, value, copyLabel }) => <div key={label} className="min-w-0">
                    <span className="text-xs font-medium text-muted-foreground sm:sr-only">{label}</span>
                    <div className="flex items-start gap-1">
                      <code data-no-translate className="min-w-0 flex-1 pt-1 text-xs leading-5 wrap-anywhere">{value}</code>
                      <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={copyLabel} onClick={() => void copy(value)}>
                        <Copy aria-hidden="true" />
                      </Button>
                    </div>
                  </div>)}
                </li>)}
              </ul>
            </div>

            {showDnsSetup && <p className="text-xs leading-5 text-muted-foreground">The connection becomes active after ownership, DNS, and HTTPS are verified. DNS updates can take up to 48 hours.</p>}
          </div>
        </details>}

        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" disabled={!canWrite || Boolean(busy)} onClick={() => setConfirm(true)}>
            {busy === "disconnect" ? "Disconnecting…" : "Disconnect domain"}
          </Button>
        </div>
      </> : <form onSubmit={submit} className="rounded-xl border bg-card p-4 shadow-xs sm:p-5">
        <label htmlFor="portal-custom-domain" className="text-sm font-medium">Connect a domain you own</label>
        <p className="mt-1 mb-4 text-xs leading-5 text-muted-foreground">We recommend a subdomain so your main website stays where it is.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id="portal-custom-domain" value={hostname} onChange={event => setHostname(event.target.value)} placeholder="portal.yourbrand.com" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={253} disabled={!canWrite || Boolean(busy)} />
          <Button type="submit" disabled={!canWrite || !hostingReady || Boolean(busy) || !hostname.trim()}>
            {busy === "connect" && <LoaderCircle className="animate-spin" aria-hidden="true" />}Connect domain
          </Button>
        </div>
      </form>}

      <ConfirmActionDialog open={confirm} onOpenChange={setConfirm} title="Disconnect this domain?" description="Links using this custom domain will stop working. Your standard portal links will continue to work. You can connect the domain again later." confirmLabel="Disconnect domain" pendingLabel="Disconnecting…" onConfirm={() => run("disconnect")} />
    </div>;

  return embedded ? content : <div className="scroll-surface h-full overflow-auto px-4 py-6 sm:px-8 sm:py-8">{content}</div>;
}
