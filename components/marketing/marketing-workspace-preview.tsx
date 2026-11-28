"use client";

import { useId, useState, type JSX, type KeyboardEvent } from "react";
import {
  ArrowUpRight,
  Building2,
  ClipboardList,
  Clock3,
  GitBranch,
  LayoutDashboard,
  Mail,
  MessageSquare,
  Package,
  Sparkles,
  UserRoundCheck,
} from "lucide-react";
import { BrandMarkIcon } from "@/components/brand-mark";
import styles from "./marketing-workspace-preview.module.css";

const views = [
  { id: "home", label: "Overview", icon: LayoutDashboard },
  { id: "email", label: "Inbox", icon: Mail },
  { id: "workflow", label: "Workflows", icon: GitBranch },
  { id: "orders", label: "Orders", icon: ClipboardList },
] as const;

const metrics = [
  { label: "Customers", value: "128", icon: Building2, color: "mint" },
  { label: "Emails sent", value: "264", icon: Mail, color: "blue" },
  { label: "Purchase orders", value: "24", icon: Package, color: "gold" },
] as const;

const orderTrend = [
  { label: "Week 1", count: 3 },
  { label: "Week 2", count: 6 },
  { label: "Week 3", count: 5 },
  { label: "Week 4", count: 10 },
] as const;

const conversations = [
  { initials: "NS", color: "mint", company: "Northstar Studio", detail: "Quotation requested", time: "8 min ago" },
  { initials: "FS", color: "blue", company: "Forma Supply", detail: "Product inquiry", time: "24 min ago" },
  { initials: "AC", color: "gold", company: "Atelier Collective", detail: "Order confirmed", time: "1 hr ago" },
] as const;

const workflow = [
  { title: "New inquiry received", detail: "Start when a new lead comes in", icon: MessageSquare, color: "mint" },
  { title: "Wait 5 minutes", detail: "Allow time for any additional details", icon: Clock3, color: "blue" },
  { title: "AI reply", detail: "Answer product questions with catalog context", icon: Sparkles, color: "gold" },
  { title: "Create follow-up task", detail: "Assign to the customer owner", icon: UserRoundCheck, color: "mint" },
] as const;

const orders = [
  { id: "PO-2026-1088", company: "Northstar Studio", total: "$12,400", status: "In production", color: "gold" },
  { id: "PO-2026-1087", company: "Forma Supply", total: "$8,640", status: "Confirmed", color: "blue" },
  { id: "PO-2026-1086", company: "Atelier Collective", total: "$5,200", status: "Shipped", color: "mint" },
  { id: "PO-2026-1085", company: "Summit Trading", total: "$15,750", status: "In production", color: "gold" },
] as const;

type View = typeof views[number]["id"];

function Overview() {
  return (
    <>
      <div className={styles.panelHeading}>
        <div><h3>Workspace overview</h3><p>Sales activity across your team</p></div>
        <span className={styles.period}>This month</span>
      </div>
      <dl className={styles.metrics}>
        {metrics.map(({ label, value, icon: Icon, color }) => (
          <div className={styles.metric} key={label}>
            <dt><span className={styles.iconTile} data-color={color}><Icon size={13} aria-hidden="true" /></span>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.trend}>
        <div className={styles.moduleHeading}><h4>Orders over time</h4><span>24 confirmed</span></div>
        <ul className={styles.chart}>
          {orderTrend.map(({ label, count }) => (
            <li key={label}>
              <div className={styles.barSlot} aria-hidden="true"><i style={{ height: `${count * 10}%` }} /></div>
              <span className={styles.chartLabel}>{label} <strong>{count}</strong></span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.activity}>
        <div className={styles.moduleHeading}><h4>Recent activity</h4></div>
        <ul className={styles.activityList}>
          {conversations.slice(0, 2).map(({ initials, color, company, detail, time }) => (
            <li key={company}>
              <span className={styles.avatar} data-color={color} data-no-translate aria-hidden="true">{initials}</span>
              <div><strong data-no-translate>{company}</strong><span>{detail}</span></div>
              <small>{time}</small>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Inbox() {
  return (
    <>
      <div className={styles.panelHeading}>
        <div><h3>Inbox</h3><p>Customer conversations in one place</p></div>
        <span className={styles.period}>Sales mailbox</span>
      </div>
      <div className={styles.inbox}>
        <ul className={styles.inboxList} aria-label="Example conversations">
          {conversations.map(({ initials, color, company, detail }, index) => (
            <li key={company} data-selected={index === 0}>
              <span className={styles.avatar} data-color={color} data-no-translate aria-hidden="true">{initials}</span>
              <div><strong data-no-translate>{company}</strong><span>{detail}</span></div>
            </li>
          ))}
        </ul>
        <div className={styles.message}>
          <h4>Quotation for our next collection</h4>
          <div className={styles.sender}><span className={styles.avatar} data-color="mint" data-no-translate aria-hidden="true">AM</span><div><strong data-no-translate>Alex Martin</strong><span data-no-translate>Northstar Studio</span></div></div>
          <p>Hi Jamie, thanks for sharing your catalog. Could you send a quotation for 200 units and include the estimated delivery date?</p>
          <div className={styles.assist}><Sparkles size={15} aria-hidden="true" /><div><strong>AI-assisted reply</strong><span>Draft a response with customer and product context.</span></div></div>
        </div>
      </div>
    </>
  );
}

function Workflows() {
  return (
    <>
      <div className={styles.panelHeading}>
        <div><h3>Inquiry follow-up</h3><p>A visual workflow for your sales team</p></div>
        <span className={styles.period}>Draft</span>
      </div>
      <ol className={styles.workflow}>
        {workflow.map(({ title, detail, icon: Icon, color }) => (
          <li key={title}><span className={styles.iconTile} data-color={color}><Icon size={15} aria-hidden="true" /></span><div><strong>{title}</strong><span>{detail}</span></div></li>
        ))}
      </ol>
    </>
  );
}

function Orders() {
  return (
    <>
      <div className={styles.panelHeading}>
        <div><h3>Purchase orders</h3><p>Track what customers ordered and what ships next</p></div>
        <span className={styles.period}>This month</span>
      </div>
      <div className={styles.orders}>
        <table>
          <thead><tr><th scope="col">Order</th><th scope="col">Status</th><th scope="col">Total</th></tr></thead>
          <tbody>{orders.map(({ id, company, status, color, total }) => (
            <tr key={id}>
              <th scope="row"><strong data-no-translate>{company}</strong><span>{id}</span></th>
              <td><span className={styles.status} data-color={color}>{status}</span></td>
              <td>{total}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

const panels = { home: Overview, email: Inbox, workflow: Workflows, orders: Orders } satisfies Record<View, () => JSX.Element>;

export function MarketingWorkspacePreview() {
  const [activeIndex, setActiveIndex] = useState(0);
  const id = useId();
  const panelId = `${id}-panel`;
  const activeView = views[activeIndex];
  const Panel = panels[activeView.id];

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number, orientation: "vertical" | "horizontal") {
    const previous = orientation === "vertical" ? "ArrowUp" : "ArrowLeft";
    const next = orientation === "vertical" ? "ArrowDown" : "ArrowRight";
    let target: number;

    if (event.key === previous) target = (index + views.length - 1) % views.length;
    else if (event.key === next) target = (index + 1) % views.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = views.length - 1;
    else return;

    event.preventDefault();
    setActiveIndex(target);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=tab]")[target]?.focus();
  }

  return (
    <div className={styles.frame}>
      <div className={styles.windowBar}>
        <span className={styles.windowDots} aria-hidden="true"><i /><i /><i /></span>
        <span className={styles.windowTitle}>NewAI workspace</span>
        <span className={styles.sample}><i aria-hidden="true" />Sample data</span>
      </div>
      <div className={styles.workspace}>
        <div className={styles.navigation}>
          <div className={styles.workspaceName}><span><BrandMarkIcon /></span><strong>NewAI Demo</strong></div>
          {(["vertical", "horizontal"] as const).map(orientation => (
            <div key={orientation} className={styles.tabs} data-orientation={orientation} role="tablist" aria-label="Explore the NewAI workspace" aria-orientation={orientation}>
              {views.map(({ id: item, label, icon: Icon }, index) => (
                <button type="button" key={item} role="tab" aria-selected={activeIndex === index} aria-controls={panelId} tabIndex={activeIndex === index ? 0 : -1} onClick={() => setActiveIndex(index)} onKeyDown={event => navigateTabs(event, index, orientation)}>
                  <Icon size={15} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
          ))}
          <div className={styles.workspaceProfile}><span className={styles.avatar} data-color="mint" data-no-translate aria-hidden="true">JL</span><strong data-no-translate>Jamie Lee</strong></div>
        </div>
        <div className={styles.panel} id={panelId} role="tabpanel" aria-label={activeView.label} tabIndex={0}>
          <Panel />
        </div>
      </div>
      <div className={styles.footer}>
        <span>Interactive product preview</span>
        <a href={`/marketing/crm-demo/${activeView.id}.html`} target="_blank" rel="noopener noreferrer" aria-label={`Open actual CRM ${activeView.label.toLowerCase()} screen in a new tab`}>
          View actual CRM <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
