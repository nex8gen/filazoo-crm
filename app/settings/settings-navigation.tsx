"use client";

import { AgentIcon } from "@/components/agent-icon";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type CSSProperties } from "react";
import { useWorkspaceState } from "@/components/workspace-memory";
import { useSettingsReturnTo } from "@/components/workspace-navigation";
import { Building2, ChevronDown, ChevronLeft, CreditCard, Globe, LayoutGrid, Mail, MailCheck, Plug, ReceiptText, Search, Settings2, ShieldCheck, UsersRound, Workflow, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { settingsGroups, settingsSectionForPath, visibleSettingsSections } from "@/lib/settings-sections";
import "./settings.css";

const icons = { bot: AgentIcon, settings: Settings2, shield: ShieldCheck, mailCheck: MailCheck, apps: LayoutGrid, mail: Mail, plug: Plug, creditCard: CreditCard, receipt: ReceiptText, users: UsersRound, workflow: Workflow, globe: Globe };

export function SettingsNavigation({ isAdmin, workspaceName }: { isAdmin: boolean; workspaceName: string }) {
  const pathname = usePathname();
  const returnTo = useSettingsReturnTo();
  const active = settingsSectionForPath(pathname);
  const [search, setSearch] = useWorkspaceState("settings.search", "");
  const [expanded, setExpanded] = useState(false);
  const [entering, setEntering] = useState(true);
  const filtered = visibleSettingsSections(isAdmin, search);

  // Finish the entrance once, so searching and switching sections stay immediate.
  useEffect(() => {
    // Effects resume when Next.js reveals a cached layout after a return visit.
    const frame = window.requestAnimationFrame(() => setEntering(true));
    const timeout = window.setTimeout(() => setEntering(false), 2200);
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timeout); };
  }, [expanded]);

  function revealStyle(order: number) {
    return { "--settings-reveal-order": order } as CSSProperties;
  }

  function links(sections: typeof filtered, start: number) {
    return <ul className="settings-menu-list">{sections.map((section, index) => {
      const Icon = section.id === "workspace" ? Building2 : icons[section.icon];
      const selected = active?.id === section.id;
      return <li key={section.id} className="settings-reveal-item" style={revealStyle(start + index)}><Link href={section.href} aria-current={selected ? "page" : undefined} onClick={() => { setExpanded(false); setSearch(""); }} className={`settings-menu-link ${selected ? "is-active" : ""}`}><Icon aria-hidden="true" /><span>{section.title}</span></Link></li>;
    })}</ul>;
  }

  return <aside className="settings-navigation" data-entering={entering && !search || undefined}>
    <Link href={returnTo} aria-label="Back to previous page" className="settings-back settings-reveal-item" style={revealStyle(0)}><ChevronLeft aria-hidden="true" className="size-4" /><span>Settings</span></Link>
    <button type="button" aria-expanded={expanded} aria-controls="settings-menu" onClick={() => { setExpanded(!expanded); if (!expanded) setEntering(true); }} className="settings-mobile-toggle">{active?.title || "Settings"}<ChevronDown aria-hidden="true" className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`} /></button>
    <div id="settings-menu" className={`settings-menu ${expanded ? "is-expanded" : ""}`}>
      <div className="settings-search settings-reveal-item" style={revealStyle(1)}><Search aria-hidden="true" className="settings-search-icon" /><Input type="search" aria-label="Search settings" value={search} onChange={event => { setEntering(false); setSearch(event.target.value); }} placeholder="Search settings" />{search ? <button type="button" aria-label="Clear settings search" onClick={() => setSearch("")}><X aria-hidden="true" className="size-3.5" /></button> : null}</div>
      <nav aria-label="Settings navigation">
        <p className="settings-account-context">{workspaceName}</p>
        {settingsGroups.map((group, index) => {
          const sections = filtered.filter(section => section.group === group);
          return sections.length ? <section key={group} aria-label={group} className="settings-nav-group"><h2 className="settings-group-title">{group}</h2>{links(sections, 2 + index * 4)}</section> : null;
        })}
        {!filtered.length ? <div role="status" className="settings-no-results"><p>No settings found.</p><p>Try a different keyword.</p><button type="button" onClick={() => setSearch("")}>Clear search</button></div> : null}
      </nav>
    </div>
  </aside>;
}
