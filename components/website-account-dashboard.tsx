"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { submitWebsiteAccount } from "@/components/website-account-form";
import { portalWebsiteText } from "@/lib/portal-website-presentation";

type AccountInvoice = { id: string; label: string };

export function WebsiteAccountDashboard({ workspaceId, accountHref, language, invoices, candidate }: {
  workspaceId: string;
  accountHref: string;
  language: Parameters<typeof portalWebsiteText>[0];
  invoices: AccountInvoice[];
  candidate: AccountInvoice | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const siteText = (message: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(language, message);
  async function act(payload: { action: "sign-out" } | { action: "attach" | "open"; invoiceId: string }) {
    setBusy(true);
    setError("");
    try {
      const endpoint = payload.action === "sign-out" ? undefined : "/api/customer/website-invoice";
      await submitWebsiteAccount(workspaceId, payload, endpoint);
      const next = payload.action === "sign-out" ? `${accountHref}/sign-in`
        : payload.action === "open" ? `/customer/invoices/${payload.invoiceId}` : undefined;
      // Reload the server-rendered view with the updated session cookies.
      if (next) window.location.assign(next);
      else window.location.reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : siteText("Something went wrong. Please try again."));
      setBusy(false);
    }
  }

  return <div className="w-full space-y-4">
    <h2 className="font-semibold">{siteText("Invoices")}</h2>
    {invoices.length > 0 ? <ul className="divide-y rounded-lg border px-3">
      {invoices.map(invoice => <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span className="break-all">{invoice.label}</span>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void act({ action: "open", invoiceId: invoice.id })}
          aria-label={`${siteText("Open invoice")} ${invoice.label}`}>{siteText("Open invoice")}</Button>
      </li>)}
    </ul> : <p className="portal-muted">{siteText("No invoices are linked to your account yet.")}</p>}
    {candidate ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
      <span className="break-all">{candidate.label}</span>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void act({ action: "attach", invoiceId: candidate.id })}
        aria-label={`${siteText("Link invoice")} ${candidate.label}`}>{siteText("Link invoice")}</Button>
    </div> : <p className="portal-muted">{siteText("To link an invoice, sign in using its secure link on this domain, then reload this page in the same browser.")}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button variant="outline" disabled={busy} onClick={() => void act({ action: "sign-out" })}>{siteText("Sign out")}</Button>
  </div>;
}
