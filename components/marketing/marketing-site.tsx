import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUpRight, Box, Building2, Check, ChevronDown, ClipboardCheck, Download, FileText, Globe2, Mail, MessageCircle, Package, Play, ShieldCheck, Sparkles, Workflow } from "lucide-react";
import { planPrice, plans } from "@/lib/billing/plans";
import { MARKETING_APP_ORIGIN, WINDOWS_DOWNLOAD_PATH } from "@/lib/marketing";
import { MarketingFooter, MarketingHeader } from "./marketing-chrome";
import { faqs } from "./marketing-data";
import { MarketingFeatureDirectory } from "./marketing-feature-directory";
import { MarketingPlanName } from "./marketing-plan-name";
import { MarketingWorkspacePreview } from "./marketing-workspace-preview";
import styles from "./marketing.module.css";

const app = MARKETING_APP_ORIGIN;
const yuan = new Intl.NumberFormat("en-US", { style: "currency", currency: "CNY", currencyDisplay: "narrowSymbol", minimumFractionDigits: 0, maximumFractionDigits: 2 });

const connections = [
  { name: "Business email", description: "Connect Gmail, NetEase, or a compatible SMTP/IMAP mailbox.", icon: Mail },
  { name: "Shopify", description: "Bring store inquiries into CRM and assign a team member to follow up.", image: "/shopify-mark.svg", limited: true },
  { name: "Meta", description: "Bring in lead ads and manage supported Facebook, Instagram, and WhatsApp conversations.", image: "/meta-mark.svg", limited: true },
  { name: "Lingxing ERP", description: "Sync read-only warehouse availability and match inventory to your catalog SKUs.", icon: Box },
] as const;

const salesSteps = [
  { title: "Find and qualify buyers", text: "Research companies, capture inbound inquiries, and give each account a clear owner.", icon: Building2, href: "/marketing/crm-demo/home.html", demo: "See workspace overview", example: "Wholesale inquiry", detail: "Northstar Supply · New lead", tone: "capture" },
  { title: "Reply and follow up", text: "Read buyer history, draft a reply with AI, and automate the next follow-up or handoff task.", icon: Workflow, href: "/marketing/crm-demo/workflow.html", demo: "See a sample workflow", example: "Buyer follow-up", detail: "Wait 2 days · Create task", tone: "followup" },
  { title: "Quote and fulfill", text: "Build a quantity-priced quote, turn it into a purchase order, and track delivery, invoices, and payments.", icon: FileText, href: "/marketing/crm-demo/orders.html", demo: "See sample orders", example: "Purchase order #1048", detail: "Quotation accepted · Order drafted", tone: "order" },
] as const;

function ConnectionMark({ connection }: { connection: (typeof connections)[number] }) {
  return "image" in connection
    ? <Image src={connection.image} alt="" width={25} height={25} unoptimized />
    : <connection.icon size={22} strokeWidth={1.7} aria-hidden="true" />;
}

export function MarketingSite() {
  return (
    <div className={styles.site}>
      <MarketingHeader />
      <main id="marketing-main" tabIndex={-1}>
        <section className={styles.hero} aria-labelledby="hero-title">
          <div className={`${styles.shell} ${styles.heroGrid}`}>
            <div className={styles.heroCopy}>
              <div className={styles.eyebrow}><i aria-hidden="true" /> AI CRM for B2B sales</div>
              <h1 id="hero-title">From first inquiry <em>to purchase order.</em></h1>
              <p>Manage buyers, email, and follow-ups in one workspace. Then turn the conversation into a quote, an order, and an invoice.</p>
              <div className={styles.heroActions}>
                <a className={styles.primary} href={`${app}/signup`}>Get started <ArrowUpRight size={18} aria-hidden="true" /></a>
                <a className={styles.secondary} href="#product-tour"><Play size={15} aria-hidden="true" /> Explore the CRM</a>
                <a className={styles.secondary} href={WINDOWS_DOWNLOAD_PATH} download><Download size={17} aria-hidden="true" /> Download for Windows</a>
              </div>
              <Link className={styles.heroNote} href="/pricing" prefetch={false}>Workspace plans from {yuan.format(planPrice(plans[0], "monthly").monthlyFen / 100)}/month (CNY) <ArrowRight size={13} aria-hidden="true" /></Link>
            </div>
            <div id="product-tour" className={styles.heroStage}>
              <div className={styles.stageBackdrop} aria-hidden="true" />
              <MarketingWorkspacePreview />
            </div>
          </div>
          <div className={`${styles.shell} ${styles.connectionStrip}`}>
            <a href="#integrations">Works with your sales tools <ArrowDown size={14} aria-hidden="true" /></a>
            <ul aria-label="Selected connections">
              {connections.map(connection => <li key={connection.name}><ConnectionMark connection={connection} /><span>{connection.name}</span></li>)}
            </ul>
          </div>
        </section>

        <section id="how-it-works" className={styles.journey} aria-labelledby="journey-title">
          <div className={styles.shell}>
            <div className={styles.sectionIntro}>
              <div><span className={styles.eyebrow}><i aria-hidden="true" /> How it works</span><h2 id="journey-title">One workspace for <em>the whole sale.</em></h2></div>
              <p>Start with a buyer and keep their conversations, follow-ups, and order details connected through every handoff.</p>
            </div>
            <div className={styles.journeyGrid}>
              {salesSteps.map(({ title, text, icon: Icon, href, demo, example, detail, tone }) => (
                <article className={styles.journeyCard} key={title}>
                  <div className={`${styles.stepPreview} ${styles[tone]}`} aria-hidden="true">
                    <span className={styles.stepIcon}><Icon size={19} strokeWidth={1.65} /></span>
                    <div><strong>{example}</strong><small>{detail}</small></div>
                    <Check className={styles.stepCheck} size={15} />
                  </div>
                  <h3>{title}</h3><p>{text}</p>
                  <a href={href} target="_blank" rel="noreferrer" aria-label={`${demo} (opens in a new tab)`}>{demo} <ArrowUpRight size={15} aria-hidden="true" /></a>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className={`${styles.shell} ${styles.wholesale}`} aria-labelledby="wholesale-title">
          <div className={styles.wholesaleVisual}>
            <Image src="/marketing/wholesale-worktable.webp" alt="Two people reviewing product samples and order paperwork at a wholesale worktable" fill sizes="(max-width: 880px) 90vw, 580px" unoptimized />
          </div>
          <div className={styles.wholesaleCopy}>
            <span className={styles.eyebrow}><i aria-hidden="true" /> For suppliers & wholesalers</span>
            <h2 id="wholesale-title">Your catalog belongs in <em>your CRM.</em></h2>
            <p>Keep product and customer details together so your team can quote the right variants and quantities, then follow through on delivery.</p>
            <ul>
              <li><Package size={19} aria-hidden="true" /> Variants, SKUs, and volume pricing</li>
              <li><ClipboardCheck size={19} aria-hidden="true" /> Customer-specific quotes and purchase orders</li>
              <li><Globe2 size={19} aria-hidden="true" /> Customer portals for order and invoice access <small>Beta</small></li>
            </ul>
          </div>
        </section>

        <section id="features" className={styles.featuresBand} aria-labelledby="features-title">
          <div className={styles.shell}>
            <div className={styles.sectionIntro}>
              <div><span className={styles.eyebrow}><i aria-hidden="true" /> Product features</span><h2 id="features-title">Everything behind <em>a sale.</em></h2></div>
              <p>Explore the tools for finding buyers, managing conversations, and delivering orders.</p>
            </div>
            <MarketingFeatureDirectory />
          </div>
        </section>

        <section className={`${styles.shell} ${styles.aiSection}`} aria-labelledby="ai-title">
          <div className={styles.aiCard}>
            <div className={styles.aiCopy}>
              <span className={styles.eyebrow}><i aria-hidden="true" /> NewAI assistant</span>
              <h2 id="ai-title">Pick up where <em>the buyer left off.</em></h2>
              <p>Summarize a thread, draft your next reply, or ask NewAI to propose a CRM update. Your workspace settings and customer assignments govern what AI can access.</p>
              <a href="#faq"><ShieldCheck size={17} aria-hidden="true" /> See how AI access works <ArrowDown size={14} aria-hidden="true" /></a>
            </div>
            <div className={styles.aiVisual} role="group" aria-label="Example AI conversation using sample data">
              <div className={styles.aiVisualHeader}><Sparkles size={19} aria-hidden="true" /><strong>NewAI assistant</strong></div>
              <div className={styles.aiPrompt}><MessageCircle size={16} aria-hidden="true" /> What does Northstar need before we quote?</div>
              <div className={styles.aiReply}><span><Check size={15} aria-hidden="true" /> From the buyer’s last email</span><p>Northstar asked for pricing on 200 units, two color options, and an estimated delivery date.</p><small>Suggested next step · Draft a reply with quantity pricing</small></div>
            </div>
          </div>
        </section>

        <section id="integrations" className={`${styles.shell} ${styles.integrationSection}`} aria-labelledby="integrations-title">
          <div className={styles.sectionIntro}>
            <div><span className={styles.eyebrow}><i aria-hidden="true" /> Integrations</span><h2 id="integrations-title">Connect the tools <em>you sell with.</em></h2></div>
            <p>Bring messages, incoming leads, and inventory into the workspace where your team follows up.</p>
          </div>
          <div className={styles.integrationGrid}>
            {connections.map(connection => <article key={connection.name}><div className={styles.integrationTop}><span><ConnectionMark connection={connection} /></span>{"limited" in connection && <small>Limited access</small>}</div><h3>{connection.name}</h3><p>{connection.description}</p></article>)}
          </div>
          <p className={styles.integrationNote}>Shopify and Meta connections are available in existing enabled workspaces.</p>
        </section>

        <section className={styles.pricingBand} aria-labelledby="pricing-title">
          <div className={`${styles.shell} ${styles.pricingSummary}`}>
            <div>
              <span className={styles.eyebrow}><i aria-hidden="true" /> Pricing</span>
              <h2 id="pricing-title">A plan for <em>your workspace.</em></h2>
              <p>Choose the member capacity, catalog size, and automation allowances your team needs.</p>
              <Link className={styles.primary} href="/pricing" prefetch={false}>Compare plans <ArrowRight size={17} aria-hidden="true" /></Link>
            </div>
            <dl className={styles.priceList}>
              {plans.map(plan => <div key={plan.id}><dt><MarketingPlanName id={plan.id} name={plan.name} /><small>{plan.members} {plan.members === 1 ? "member included" : "members included"}</small></dt><dd>{yuan.format(planPrice(plan, "monthly").monthlyFen / 100)} <small>/ month</small></dd></div>)}
            </dl>
          </div>
        </section>

        <section id="faq" className={`${styles.shell} ${styles.faqSection}`} aria-labelledby="faq-title">
          <div><span className={styles.eyebrow}><i aria-hidden="true" /> FAQs</span><h2 id="faq-title">Frequently asked <em>questions.</em></h2></div>
          <div className={styles.faqList}>
            {faqs.map(([question, answer]) => <details key={question}><summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary><p>{answer}</p></details>)}
          </div>
        </section>

        <section className={styles.finalBand} aria-labelledby="final-title">
          <div className={`${styles.shell} ${styles.finalContent}`}>
            <div><h2 id="final-title">Bring your next sale <em>into NewAI.</em></h2><p>Set up a workspace for your customers, catalog, and team.</p></div>
            <a className={styles.primary} href={`${app}/signup`}>Get started <ArrowUpRight size={18} aria-hidden="true" /></a>
          </div>
        </section>
      </main>
      <MarketingFooter />
    </div>
  );
}
