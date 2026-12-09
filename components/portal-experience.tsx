"use client";

import { type CSSProperties, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowDownToLine, ArrowRight, ArrowUpRight, BookOpen, Check, CheckCheck, ChevronRight, CircleCheck, Clock3, Download, FileText, Headphones, House, LockKeyhole, LogOut, MapPin, MessageCircle, MoreHorizontal, Package, ReceiptText, RefreshCw, ShieldCheck, Truck, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useCustomerPortalLanguage, usePortalContentLanguage } from "@/components/language-provider";
import { PortalLocalTime } from "@/components/portal-local-time";
import { InvoicePaper } from "@/components/invoice-paper";
import { formatMoney } from "@/lib/invoices";
import type { AppLanguage } from "@/lib/app-language";
import { shipmentLabels, type PortalData, type PortalEntryDesign } from "@/lib/customer-portal";
import { portalFeatureAllowed } from "@/lib/portal-design";
import { portalPageHref, portalPages, type PortalPage } from "@/lib/portal-themes";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import "./portal-app.css";

const steps = [{ value: "confirmed", label: "Confirmed", icon: Check }, { value: "in_production", label: "In production", icon: Package }, { value: "shipped", label: "Shipped", icon: Truck }, { value: "completed", label: "Completed", icon: CircleCheck }];
const pageIcons = { home: House, tracking: Package, invoice: ReceiptText, messages: MessageCircle, content: BookOpen };
function portalDate(value: string, language: AppLanguage) {
  if (!value) return "To be confirmed";
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
function PortalPageLink({ pageId, active, preview, href, onNavigate, className, children }: { pageId: string; active?: boolean; preview: boolean; href: string; onNavigate?: (page: string) => void; className?: string; children: ReactNode }) {
  return preview ? <Button type="button" variant="ghost" className={className} aria-current={active ? "page" : undefined} onClick={() => onNavigate?.(pageId)}>{children}</Button>
    : <Button variant="ghost" nativeButton={false} render={<Link href={href} />} className={className} aria-current={active ? "page" : undefined}>{children}</Button>;
}
export type PortalExperienceData = Omit<PortalData, "design"> & {
  design: Omit<PortalData["design"], "website"> & Pick<PortalEntryDesign, "website">;
};
export type PortalWebsiteAccountLinks = { href: string; websiteHref: string; catalogHref?: string; chatHref?: string; contactHref?: string };

export function PortalExperience({ data, preview = false, invoiceId = "preview", page = "home", onPageChange, onWebsiteHome, websiteAccount, busy = false, refreshing = false, onRefresh, onSignout, security, composer, notifications, conversation, onConversationScroll }: {
  data: PortalExperienceData; preview?: boolean; invoiceId?: string; page?: string; onPageChange?: (page: string) => void; busy?: boolean; refreshing?: boolean;
  onRefresh?: () => void; onSignout?: () => void; security?: ReactNode; composer?: ReactNode; notifications?: ReactNode;
  conversation?: RefObject<HTMLDivElement | null>; onConversationScroll?: () => void;
  onWebsiteHome?: () => void; websiteAccount?: PortalWebsiteAccountLinks;
}) {
  const design = data.design;
  const presentation = portalWebsitePresentation(design);
  const canSwitchLanguage = design.features.languageSwitcher && !preview;
  const [language, selectLanguage] = useCustomerPortalLanguage(presentation.lang, canSwitchLanguage);
  const localeRoot = usePortalContentLanguage(language);
  const dateLabel = (value: string) => portalDate(value, language);
  const pages = portalPages(design);
  const current = pages.find(item => item.id === page);
  const selectedSection = design.sections.find(section => section.id === current?.sectionId);
  const overviewSection = design.sections.find(section => section.type === "overview");
  const overview = data.overview;
  const invoice = data.invoice;
  const today = new Date().toISOString().slice(0, 10);
  const status = overview?.status === "issued" ? (overview.paid_minor >= overview.total_minor ? "paid" : overview.dueDate < today ? "overdue" : overview.paid_minor > 0 ? "partial" : "issued") : overview?.status;
  const invoiceStatus = invoice?.status === "issued" ? (invoice.paid_minor >= invoice.total_minor ? "paid" : invoice.document.dueDate < today ? "overdue" : invoice.paid_minor > 0 ? "partial" : "issued") : invoice?.status;
  const statusLabel = (value: string | undefined) => value === "issued" ? "Awaiting payment" : value === "partial" ? "Partially paid" : value === "paid" ? "Paid in full" : value === "void" ? "Voided" : value === "overdue" ? "Overdue" : value ?? "Pending";
  const balance = !overview || overview.status === "void" ? 0 : Math.max(0, overview.total_minor - overview.paid_minor);
  const shipment = data.shipment;
  const activeStep = steps.findIndex(step => step.value === data.order?.status);
  const deliveryDate = shipment?.expected_delivery || data.order?.deliveryDate;
  const download = portalFeatureAllowed(design, "downloadInvoice");
  const sendAllowed = portalFeatureAllowed(design, "sendMessages");
  const endpoint = invoice ? `/api/customer/invoices/${invoice.id}` : "";
  const style = { ...presentation.style, "--cpa-accent": design.accent } as CSSProperties;
  const heading = ["Your order, at a glance.", "Everything you need. One place."].includes(design.heading) ? "" : design.heading;
  const welcome = ["Everything you need, all in one place.", "Your orders, invoices, and conversations, always within reach."].includes(design.welcome) ? "" : design.welcome;
  const footer = design.footer === "Invoice, order updates, and a team that has your back." ? "" : design.footer;
  const initials = (data.customerName || data.email).split(/\s+/).slice(0, 2).map(name => name[0]).join("").toUpperCase() || "C";
  const pageHref = (id: string) => websiteAccount
    ? `${websiteAccount.href}${id === "home" ? "" : `/${id.split("/").map(encodeURIComponent).join("/")}`}`
    : portalPageHref(invoiceId, id);
  const supportLink = websiteAccount?.chatHref ? { href: websiteAccount.chatHref, label: "Chat support" as const }
    : websiteAccount?.contactHref ? { href: websiteAccount.contactHref, label: "Contact sales" as const } : undefined;
  const navLink = (item: PortalPage) => {
    const Icon = pageIcons[item.type];
    return <PortalPageLink key={item.id} pageId={item.id} active={page === item.id} preview={preview} href={pageHref(item.id)} onNavigate={onPageChange} className="cpa-nav-link"><Icon /><span data-no-translate={item.type === "content" || undefined}>{item.label}</span>{item.type === "messages" && data.messages.length > 0 && <small>{data.messages.length}</small>}</PortalPageLink>;
  };
  const quickPages = pages.filter(item => item.type !== "home" && item.type !== "content");
  const primaryPages = pages.filter(item => item.type !== "content");
  const extraPages = pages.filter(item => item.type === "content");
  const customTitle = current?.type !== "home" ? selectedSection?.title : undefined;
  return <main {...presentation} ref={localeRoot} className="customer-portal portal-app portal-website-theme" lang={language} data-no-translate data-theme={design.theme} style={style}>
    {!preview && <a className="portal-skip-link" href="#customer-page">Skip to content</a>}
    <aside className="cpa-sidebar" aria-label="Customer sidebar">
      <div className="cpa-brand" data-no-translate>{design.logoUrl ? <Image src={design.logoUrl} alt={design.brandName} width={150} height={42} unoptimized referrerPolicy="no-referrer" /> : <><span className="cpa-brand-symbol">{design.brandName[0]}</span><strong>{design.brandName}</strong></>}</div>
      {onWebsiteHome && <Button variant="ghost" className="cpa-nav-link" onClick={onWebsiteHome}><ArrowUpRight />Back to website</Button>}
      <nav aria-label="Customer pages">{pages.map(navLink)}</nav>
      <div className="cpa-sidebar-bottom"><div className="cpa-profile"><span>{initials}</span><div data-no-translate><strong>{data.customerName}</strong><small>{data.email}</small></div><button type="button" aria-label="Sign out" disabled={preview || busy} onClick={onSignout}><LogOut /></button></div></div>
    </aside>
    <div className="cpa-main">
      <header className="cpa-topbar">
        {websiteAccount && design.logoUrl ? <div className="cpa-mobile-brand cpa-mobile-logo" data-no-translate><Image src={design.logoUrl} alt={design.brandName} width={88} height={28} unoptimized referrerPolicy="no-referrer" /></div> : null}
        <h1 data-no-translate={Boolean(customTitle) || undefined}>{customTitle || current?.label || "Page unavailable"}</h1>
        <div className="cpa-topbar-actions">
          {current?.type === "invoice" && invoice && download && <Button variant="outline" size="sm" nativeButton={false} render={<a href={preview ? undefined : `${endpoint}/pdf`} aria-disabled={preview} />}><Download />Download</Button>}
          {websiteAccount && <Button variant="ghost" size="sm" nativeButton={false} render={<a href={websiteAccount.websiteHref} />}><ArrowUpRight />{portalWebsiteText(language, "Back to website")}</Button>}
          {canSwitchLanguage && <select aria-label="Change language" className="h-8 rounded-md border bg-background px-2 text-sm" value={language} onChange={event => selectLanguage(event.target.value === "zh-CN" ? "zh-CN" : "en")}>
            <option value="en" lang="en" data-no-translate>English</option>
            <option value="zh-CN" lang="zh-CN" data-no-translate>简体中文</option>
          </select>}
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Refresh portal" disabled={preview || refreshing} onClick={onRefresh}><RefreshCw className={refreshing ? "portal-spinner" : ""} /></Button>
          <details className="cpa-account-menu">
            <summary className="cpa-header-avatar" aria-label="Customer account">{initials}</summary>
            <div><strong data-no-translate>{data.customerName}</strong><small data-no-translate>{data.email}</small><Button type="button" variant="ghost" disabled={preview || busy} onClick={onSignout}><LogOut />Sign out</Button></div>
          </details>
        </div>
      </header>
      <div className="cpa-scroll" key={page} id="customer-page" tabIndex={-1}>
        {design.announcement && <div className="cpa-announcement"><span data-no-translate>{design.announcement}</span><ShieldCheck /></div>}
        <div className="cpa-page-content">{notifications}{security}
          {current?.type !== "content" && selectedSection?.body && !["All the details, whenever you need them", "A direct line to your sales team"].includes(selectedSection.body) && <p className="cpa-page-description" data-no-translate>{selectedSection.body}</p>}
          {!current && <div className="cpa-unavailable"><LockKeyhole /><h1>This page isn’t available</h1><p>This page is hidden or has been removed from your portal.</p><PortalPageLink pageId="home" preview={preview} href={pageHref("home")} onNavigate={onPageChange}>Back to home<ArrowRight /></PortalPageLink></div>}
          {current?.type === "home" && <>
            {(heading || welcome) && <div className="cpa-intro" data-no-translate>{heading && <h2>{heading}</h2>}{welcome && <p>{welcome}</p>}</div>}
            {overview && <section className="cpa-metrics" aria-label={overviewSection?.title ?? "Payment overview"}><Card size="sm" className="cpa-metric gap-0"><span className="cpa-metric-icon"><Wallet /></span><p>Outstanding balance</p><strong>{formatMoney(balance, overview.currency)}</strong><small>{status === "void" ? "No payment required" : balance ? `Due ${dateLabel(overview.dueDate)}` : "You're all settled"}</small></Card><Card size="sm" className="cpa-metric gap-0"><span className="cpa-metric-icon"><CheckCheck /></span><p>Payments received</p><strong>{formatMoney(overview.paid_minor, overview.currency)}</strong><small>of {formatMoney(overview.total_minor, overview.currency)} total</small></Card><Card size="sm" className="cpa-metric gap-0"><span className="cpa-metric-icon"><ReceiptText /></span><p>Payment status</p><strong className="cpa-status-value">{statusLabel(status)}</strong><small data-no-translate>{data.label}</small></Card></section>}
            
            <section className="cpa-shortcuts" aria-label="Your portal pages">{quickPages.map(item => {
              const Icon = pageIcons[item.type];
              return <PortalPageLink key={item.id} pageId={item.id} preview={preview} href={pageHref(item.id)} onNavigate={onPageChange} className="cpa-shortcut"><span className={`cpa-shortcut-icon is-${item.type}`}><Icon /></span><h3>{item.label}</h3><span className="cpa-shortcut-action">{item.type === "tracking" ? "Track order" : item.type === "invoice" ? "View invoice" : "Open messages"}<ArrowRight /></span></PortalPageLink>;
            })}
              {websiteAccount?.catalogHref && <Button variant="ghost" nativeButton={false} render={<a href={websiteAccount.catalogHref} />} className="cpa-shortcut whitespace-normal"><Package /><span>{portalWebsiteText(language, "Browse products and request quotes")}</span><span className="cpa-shortcut-action"><ArrowRight /></span></Button>}
              {supportLink && <Button variant="ghost" nativeButton={false} render={<a href={supportLink.href} />} className="cpa-shortcut"><Headphones /><span>{portalWebsiteText(language, supportLink.label)}</span><span className="cpa-shortcut-action"><ArrowRight /></span></Button>}
            </section>
            {shipment && <section className="cpa-latest"><span className="cpa-latest-icon"><Truck /></span><div><h3>{shipmentLabels[shipment.status]}</h3><span data-no-translate={Boolean(shipment.location || shipment.carrier) || undefined}>{shipment.location || shipment.carrier || "Your team is keeping your order up to date."}</span></div>{deliveryDate && <div className="cpa-latest-date"><Clock3 /><span>Estimated arrival<strong>{dateLabel(deliveryDate)}</strong></span></div>}</section>}
          </>}
          {current?.type === "tracking" && <>
            <Card className="cpa-panel gap-0 py-0"><div className="cpa-panel-heading"><span className="cpa-panel-icon"><Package /></span><div><h2 data-no-translate={Boolean(data.order?.reference || data.reference) || undefined}>{data.order?.reference || data.reference || "Your order"}</h2></div><Badge variant="secondary" className="cpa-badge">{data.order?.status === "cancelled" ? "Cancelled" : shipment ? shipmentLabels[shipment.status] : "Order updates"}</Badge></div>
              {data.order && data.order.status !== "cancelled" && <ol className="cpa-order-steps" aria-label="Order progress">{steps.map((step, index) => <li key={step.value} data-complete={index <= activeStep} aria-current={index === activeStep ? "step" : undefined}><span>{index < activeStep ? <Check /> : <step.icon />}</span><strong>{step.label}</strong>{index === activeStep && <small>Current stage</small>}</li>)}</ol>}
              {!data.order && !shipment && <div className="cpa-empty"><Package /><h3>No order updates</h3></div>}
              {shipment && <div className="cpa-shipping-grid"><div><span><MapPin />Latest location</span><strong data-no-translate={Boolean(shipment.location) || undefined}>{shipment.location || "Not yet available"}</strong></div><div><span><Truck />Carrier</span><strong data-no-translate={Boolean(shipment.carrier) || undefined}>{shipment.carrier || "To be confirmed"}</strong></div><div><span><Package />Tracking number</span><strong data-no-translate={Boolean(shipment.tracking_number) || undefined}>{shipment.tracking_number || "Not yet available"}</strong></div><div><span><Clock3 />Estimated arrival</span><strong>{dateLabel(deliveryDate || "")}</strong></div></div>}
              {shipment?.tracking_url && <a className="cpa-carrier-link" href={preview ? undefined : shipment.tracking_url} target="_blank" rel="noopener noreferrer">Track with carrier<ArrowUpRight /></a>}
            </Card>
          </>}
          {current?.type === "invoice" && invoice && <>
            <section className="cpa-invoice-balance"><span className="cpa-panel-icon"><Wallet /></span><div><p>Balance on this invoice</p><strong>{formatMoney(invoice.status === "void" ? 0 : Math.max(0, invoice.total_minor - invoice.paid_minor), invoice.document.currency)}</strong></div><Badge variant="secondary" className="cpa-badge">{statusLabel(invoiceStatus)}</Badge></section>
            <Card className="cpa-panel gap-0 py-0"><div className="cpa-invoice-row"><span className="cpa-file-icon"><FileText /></span><div><h2 data-no-translate>{data.label}</h2><p>Issued {dateLabel(invoice.document.issueDate)}</p></div><div><span>Total</span><strong>{formatMoney(invoice.total_minor, invoice.document.currency)}</strong></div><div><span>Due date</span><strong>{dateLabel(invoice.document.dueDate)}</strong></div>{download && <a href={preview ? undefined : `${endpoint}/pdf`} aria-label="Download invoice PDF" aria-disabled={preview}><ArrowDownToLine /></a>}</div><details className="cpa-invoice-details"><summary>View invoice details<ChevronRight /></summary><div className="customer-invoice-preview" data-no-translate><InvoicePaper invoice={invoice} today={today} customerView /></div></details></Card>
          </>}
          {current?.type === "invoice" && !invoice && websiteAccount && <Card className="cpa-panel gap-0 py-0"><div className="cpa-empty"><ReceiptText /><p>{portalWebsiteText(language, "No invoices yet.")}</p></div></Card>}
          {current?.type === "messages" && (websiteAccount
            ? <Card className="cpa-panel gap-0 py-0"><div className="cpa-empty"><MessageCircle /><p>No messages</p>{supportLink && sendAllowed && <Button variant="outline" nativeButton={false} render={<a href={supportLink.href} />}>{portalWebsiteText(language, supportLink.label)}<ArrowUpRight /></Button>}</div></Card>
            : <Card className="cpa-panel gap-0 py-0 cpa-chat"><div className="cpa-chat-heading"><span className="cpa-team-avatar"><Headphones /></span><div><h2>Your account team</h2></div><span><LockKeyhole />Private</span></div><div ref={conversation} onScroll={onConversationScroll} role="log" aria-label="Customer conversation" aria-live="polite" tabIndex={0} className="portal-conversation cpa-conversation">{data.messages.length ? data.messages.map(item => <article key={item.id} className={`cpa-message ${item.sender === "customer" ? "is-own" : ""}`}><span>{item.sender === "customer" ? "You" : "Account team"}</span><p data-no-translate>{item.body}</p><PortalLocalTime value={item.created_at} compact language={language} /></article>) : <div className="cpa-empty"><MessageCircle /><h3>No messages</h3></div>}</div>{sendAllowed ? preview ? <div className="cpa-demo-composer"><span>Write a message to your team…</span><Button disabled>Send message<ArrowUpRight /></Button></div> : composer : <p className="cpa-readonly"><LockKeyhole />Your team’s updates appear here. Customer replies are turned off.</p>}</Card>)}
          {current?.type === "content" && <Card className="cpa-panel cpa-content-page" data-no-translate>{selectedSection?.body}</Card>}
          {(footer || design.supportEmail) && <footer className="cpa-footer">{footer && <p data-no-translate>{footer}</p>}{design.supportEmail && <a href={preview ? undefined : `mailto:${design.supportEmail}`}>Contact support<ArrowUpRight /></a>}</footer>}
        </div>
      </div>
      <nav className="cpa-mobile-nav" aria-label="Mobile customer pages">{primaryPages.map(navLink)}{extraPages.length > 0 && <details key={page} className="cpa-more-menu"><summary><MoreHorizontal /><span>More</span></summary><div>{extraPages.map(navLink)}</div></details>}</nav>
    </div>
  </main>;
}
