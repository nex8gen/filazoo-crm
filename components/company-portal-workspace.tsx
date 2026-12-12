"use client";
import { NotificationToast } from "@/components/ui/notification-toast";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, LockKeyhole, MessageCircle, ReceiptText, RefreshCw, ShieldCheck, Truck } from "lucide-react";
import { InvoiceCustomerPortal } from "@/components/invoice-customer-portal";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/invoices";
import { companyPortalHref, type CompanyPortalData, type CompanyPortalInvoice } from "@/lib/company-portal";
import { shipmentLabels } from "@/lib/customer-portal";

export function CompanyPortalWorkspace({ companyId, companyName, initial, invoiceId, canWrite }: { companyId: string; companyName: string; initial: CompanyPortalData; invoiceId?: string; canWrite: boolean }) {
  const [data, setData] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial.selected?.id ?? initial.invoices[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(invoiceId && !initial.selected ? "This invoice is not connected to this customer profile." : "");
  const selected = data.invoices.find(item => item.id === selectedId) ?? (data.selected?.id === selectedId ? data.selected : null);
  async function load(page = data.page, keepSelection = true) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/companies/${companyId}/portal?page=${page}${keepSelection && selectedId ? `&invoiceId=${selectedId}` : ""}`, { cache: "no-store" });
      const next: CompanyPortalData & { error?: string } = await response.json();
      if (!response.ok) throw new Error(next.error || "Unable to load the customer portal.");
      setData(next);
      if (!keepSelection) setSelectedId(next.invoices[0]?.id ?? "");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  function select(invoice: CompanyPortalInvoice) {
    setSelectedId(invoice.id); setError("");
    window.history.replaceState(null, "", companyPortalHref(companyId, invoice.id));
  }
  return <section className="company-portal-workspace space-y-5 p-4 sm:p-6" data-empty={data.count === 0} aria-label="Customer portal management">
    <Link href={`/companies/${encodeURIComponent(companyId)}?tab=purchase-orders`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"><ArrowLeft aria-hidden="true" className="size-4" />View customer orders</Link>
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="flex items-center gap-2 text-xl font-semibold"><MessageCircle className="size-5" />Customer portal</h2><p className="mt-1 text-sm text-muted-foreground">Manage this customer’s invoices, conversations and deliveries together.</p></div><Button variant="outline" disabled={busy} onClick={() => void load()}><RefreshCw className={busy ? "animate-spin" : ""} />Refresh</Button></header>
    <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl border p-4"><p className="text-xs text-muted-foreground">Connected invoices</p><p className="mt-1 text-2xl font-semibold">{data.count}</p></div>{data.balances.filter(row => row.outstanding_minor || row.paid_minor).map(row => <div key={row.currency} className="rounded-xl border p-4"><p className="text-xs text-muted-foreground">Outstanding balance · {row.currency}</p><p className="mt-1 text-xl font-semibold">{formatMoney(row.outstanding_minor, row.currency)}</p><p className="mt-1 text-xs text-muted-foreground">{formatMoney(row.paid_minor, row.currency)} received</p></div>)}</div>
    {error && <NotificationToast>{error}</NotificationToast>}
    {!data.count ? <div className="company-portal-empty rounded-xl border border-dashed p-8 text-center"><ReceiptText className="mx-auto mb-3 size-7 text-muted-foreground" /><h3 className="font-semibold">No customer portal invoices yet</h3><p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">Issue an invoice from this customer profile to connect its QR access, payments, conversation and tracking automatically.</p>{canWrite ? <Link href={`/purchase-orders/new?companyId=${encodeURIComponent(companyId)}`} className="mt-5 inline-block text-sm font-medium text-primary underline">New purchase order</Link> : null}</div> : <div className="grid items-start gap-5 xl:grid-cols-[270px_minmax(0,1fr)]">
      <aside className="overflow-hidden rounded-xl border"><div className="border-b bg-muted/30 px-4 py-3"><h3 className="text-sm font-semibold">Invoices & conversations</h3><p data-no-translate className="mt-1 truncate text-xs text-muted-foreground">{companyName}</p></div><div className="max-h-[550px] overflow-y-auto" aria-label="Connected customer invoices">{data.invoices.map(invoice => <button key={invoice.id} type="button" aria-pressed={invoice.id === selectedId} onClick={() => select(invoice)} className={`block w-full border-b p-4 text-left transition-colors last:border-b-0 hover:bg-muted/40 ${invoice.id === selectedId ? "border-l-2 border-l-primary bg-primary/5" : "border-l-2 border-l-transparent"}`}><div className="flex justify-between gap-2"><span className="text-sm font-semibold">{invoice.label}</span><span className="text-xs capitalize text-muted-foreground">{invoice.status === "issued" ? "Unpaid" : invoice.status}</span></div><p data-no-translate className="mt-1 truncate text-xs text-muted-foreground">{invoice.reference || invoice.email}</p><p className="mt-2 text-sm">{formatMoney(invoice.totalMinor, invoice.currency)}</p>{invoice.shipment && <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Truck className="size-3" />{shipmentLabels[invoice.shipment.status]}</p>}</button>)}</div><div className="border-t p-2"><div className="flex items-center justify-between gap-2 text-xs"><Button size="sm" variant="ghost" disabled={busy || data.page === 0} onClick={() => void load(data.page - 1, false)}>Previous</Button><span>{data.page + 1} / {Math.max(1, Math.ceil(data.count / 25))}</span><Button size="sm" variant="ghost" disabled={busy || (data.page + 1) * 25 >= data.count} onClick={() => void load(data.page + 1, false)}>Next</Button></div></div></aside>
      {selected && <div className="min-w-0 space-y-4"><section className="space-y-4 rounded-xl border p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">{selected.label}</h3><p data-no-translate className="mt-1 text-sm text-muted-foreground">{selected.email}</p></div><div className="flex flex-wrap gap-3 text-sm"><Link href={`/invoices/${selected.id}`} className="font-medium text-primary underline">View invoice</Link>{selected.portalUrl && <a href={selected.portalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline">Open customer view<ExternalLink className="size-3" /></a>}</div></div><div className="grid gap-4 sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Payment status</p><p className="mt-1 text-sm font-medium capitalize">{selected.status === "issued" ? "Unpaid" : selected.status}</p></div><div><p className="text-xs text-muted-foreground">Amount due</p><p className="mt-1 text-sm font-medium">{formatMoney(selected.status === "void" ? 0 : Math.max(0, selected.totalMinor - selected.paidMinor), selected.currency)}</p></div><div><p className="text-xs text-muted-foreground">Account security</p><p className="mt-1 flex items-center gap-1.5 text-sm font-medium">{selected.security === "secured" ? <ShieldCheck className="size-4 text-emerald-600" /> : <LockKeyhole className="size-4 text-muted-foreground" />}{selected.security === "secured" ? "Password set" : selected.security === "password_needed" ? "Password not set" : "Not opened yet"}</p></div></div>{selected.order ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-3 text-sm"><div><span className="font-medium">Connected order: </span><span data-no-translate>{selected.order.reference}</span><span className="ml-2 capitalize text-muted-foreground">{selected.order.status.replaceAll("_", " ")}</span></div>{selected.order.deliveryDate && <span className="text-muted-foreground">Estimated delivery: {selected.order.deliveryDate}</span>}</div> : selected.reference && <p className="text-xs text-muted-foreground">Invoice reference: <span data-no-translate>{selected.reference}</span></p>}</section><InvoiceCustomerPortal key={selected.id} id={selected.id} companyId={companyId} canWrite={canWrite} portalUrl={selected.portalUrl} embedded onUpdated={() => void load()} /></div>}
    </div>}
  </section>;
}
