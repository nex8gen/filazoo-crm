"use client";

import Link from "next/link";
import type { WorkspaceAiLaunchRequest } from "@/components/workspace-ai-assistant";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams, useSelectedLayoutSegment, useSelectedLayoutSegments } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Gauge, Menu, Search } from "lucide-react";
import { navigation } from "@/lib/navigation";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/brand-mark";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useSessionRecoveryRefresh } from "@/components/use-session-recovery-refresh";
import { useCustomerTagRefresh } from "@/components/use-customer-tag-refresh";
import { WorkspaceSidebar, itemIsActive, useWorkspaceSidebar } from "@/components/workspace-sidebar";
import { isStandaloneRoute } from "@/lib/standalone-routes";
import { WorkspacePageHeader } from "@/components/workspace-page-header";
import { WorkspaceTableHeaders } from "@/components/workspace-table-headers";
import { PageHeaderProvider } from "@/components/page-header";
import { CompanyProfileReturnContext } from "@/components/company-profile-navigation";
import { isCompanyProfilePath } from "@/lib/company-tabs";
import { workspaceAiLaunchEvent, type WorkspaceAiLaunchDetail } from "@/lib/ai/launch";
import type { AiPartnerState } from "@/lib/ai/partner-state";
import { HomeAiComposerContext } from "@/components/home-ai-composer-context";

const loadAiAssistant = () => import("@/components/workspace-ai-assistant");
const WorkspaceAiAssistant = lazy(() => loadAiAssistant().then((module) => ({ default: module.WorkspaceAiAssistant })));

const WorkspaceCommandMenu = dynamic(() => import("@/components/workspace-command-menu").then((module) => module.WorkspaceCommandMenu));
// These controls read browser state and fetch their data after hydration. Keep
// them out of the initial page scripts so the main workspace renders first.
const AiLauncher = dynamic(() => import("@/components/ai-launcher").then(module => module.AiLauncher), { ssr: false });
const FlowActivityBell = dynamic(() => import("@/components/flow-activity-bell").then(module => module.FlowActivityBell), {
  ssr: false,
  loading: () => <span aria-hidden="true" className="inline-block size-8 shrink-0" />,
});

export function AppShell({ children, userMenu }: { children: React.ReactNode; userMenu?: React.ReactNode }) {
  const currentPathname = usePathname();
  const searchParams = useSearchParams();
  const companySegment = useSelectedLayoutSegment("company");
  const companyPopupOpen = isCompanyProfilePath(currentPathname) && (companySegment === "(.)companies" || companySegment === "companies");
  const backgroundSegments = useSelectedLayoutSegments();
  const companyListBackground = backgroundSegments[0] === "companies" && backgroundSegments.length > 1;
  // Soft navigation preserves its originating workspace; hard loads use the company list.
  const pathname = companyPopupOpen ? companyListBackground ? "/companies" : `/${backgroundSegments.filter(segment => !segment.startsWith("(")).join("/")}` : currentPathname;
  const isHome = pathname === "/";
  const isAiLeads = pathname === "/lead-channel/ai-leads";
  const router = useRouter();
  const isPurchaseOrders = pathname === "/purchase-orders" || pathname.startsWith("/purchase-orders/");
  const { expanded: sidebarExpanded, toggle: toggleSidebar, isDesktop } = useWorkspaceSidebar(isPurchaseOrders ? "filazoo:po-sidebar-expanded:v1" : undefined);
  const isMessenger = pathname === "/messenger" || pathname.startsWith("/messenger/");
  const isFlowBuilder = pathname === "/workflow" || pathname.startsWith("/workflow/");
  const isEmails = pathname === "/email" || pathname.startsWith("/email/workflows") || pathname === "/email/campaigns";
  const isDocuments = pathname === "/documents";
  const isSettings = pathname === "/settings" || pathname.startsWith("/settings/");
  const [settingsSidebarExpanded, setSettingsSidebarExpanded] = useState(false);
  const effectiveSidebarExpanded = isSettings ? settingsSidebarExpanded : sidebarExpanded;
  const toggleVisibleSidebar = useCallback(() => {
    if (isSettings) setSettingsSidebarExpanded(value => !value);
    else toggleSidebar();
  }, [isSettings, toggleSidebar]);
  const isWebsiteOverview = pathname === "/customer-portal";
  const isPortalEditor = pathname === "/customer-portal/ai" || pathname.startsWith("/customer-portal/themes/");
  const usesViewportCanvas = isMessenger || isFlowBuilder || isEmails || isDocuments || isPortalEditor;
  const workspaceContentLayout = usesViewportCanvas
    ? "overflow-hidden p-0"
    : isSettings
      ? "overflow-y-auto p-0 lg:overflow-hidden"
      : isWebsiteOverview
        ? "scrollbar-hidden overflow-y-auto overscroll-y-contain p-0"
        : `overflow-y-auto overscroll-y-contain pb-6 ${isAiLeads ? "ai-leads-content" : "px-5 pt-4 sm:px-6"}`;
  const [commandOpen, setCommandOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const pageAiOpen = aiOpen && isHome;
  const sidebarAiOpen = aiOpen && !isHome;
  const [aiLoaded, setAiLoaded] = useState(false);
  const [aiLaunchRequest, setAiLaunchRequest] = useState<WorkspaceAiLaunchRequest>({ id: 0, mode: "chat" });
  const [homeComposerTarget, setHomeComposerTarget] = useState<HTMLDivElement | null>(null);
  const [homeAiMode, setHomeAiMode] = useState<WorkspaceAiLaunchDetail["mode"]>("chat");
  const [homePartnerState, setHomePartnerState] = useState<AiPartnerState>("ready");
  const navigationTriggerRef = useRef<HTMLButtonElement>(null);
  const isStandalonePage = isStandaloneRoute(`${currentPathname}?${searchParams}`);
  const hideWorkspaceChrome = isStandalonePage || isPortalEditor;
  // Only company views render server-owned customer tags. Inbox tags have
  // their own mailbox refresh; other pages don't need another polling request.
  useCustomerTagRefresh(companyPopupOpen || pathname === "/companies" || pathname.startsWith("/companies/"));
  // Routine router.refresh() evicts every visited route in Next's BFCache.
  // Keep session memory; live views refresh their own data in place.
  useSessionRecoveryRefresh(!hideWorkspaceChrome);

  useEffect(() => {
    if (hideWorkspaceChrome) return;
    const launch = (event: Event) => {
      const detail = (event as CustomEvent<WorkspaceAiLaunchDetail>).detail;
      if (!detail || !["chat", "agent"].includes(detail.mode)) return;
      setAiLaunchRequest(current => ({ id: current.id + 1, mode: detail.mode, prompt: detail.prompt?.slice(0, 6_000), submit: detail.submit === true, pathname }));
      setAiLoaded(true);
      setAiOpen(true);
    };
    window.addEventListener(workspaceAiLaunchEvent, launch);
    return () => window.removeEventListener(workspaceAiLaunchEvent, launch);
  }, [hideWorkspaceChrome, isHome, pathname]);

  useEffect(() => {
    if (hideWorkspaceChrome) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const editing = event.target instanceof HTMLElement && (event.target.isContentEditable || Boolean(event.target.closest("input, textarea, select")));
      if (!editing && !event.defaultPrevented && event.key?.toLowerCase() === "b" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (window.matchMedia("(min-width: 1024px)").matches) toggleVisibleSidebar();
        else setMobileOpen(open => !open);
      }
      if (event.key?.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hideWorkspaceChrome, toggleVisibleSidebar]);

  if (isStandalonePage) return children;
  if (isPortalEditor) return <main id="workspace-content" tabIndex={-1} className="h-dvh min-h-0 w-full overflow-hidden text-foreground outline-none">{children}</main>;

  const navigate = (href: string) => {
    setCommandOpen(false);
    router.push(href);
  };
  const changeAiOpen = (next: boolean) => {
    if (next) setAiLoaded(true);
    setAiOpen(next);
    if (!next && isHome) requestAnimationFrame(() => document.getElementById("home-ai-question")?.focus({ preventScroll: true }));
  };
  const AiContainer = isHome ? "main" : "aside";
  const pageHeader = !isSettings && !isAiLeads ? <WorkspacePageHeader pathname={pathname} /> : null;

  return (
    <div data-workspace-shell data-email-workspace={pathname === "/email" || undefined} data-settings={isSettings || undefined} className="h-dvh overflow-hidden text-foreground">
      <a href={pageAiOpen ? "#workspace-ai-content" : "#workspace-content"} className="sr-only fixed left-4 top-2 z-[100] rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only">Skip to content</a>
      {pageAiOpen ? null : <Button ref={navigationTriggerRef} aria-label="Open navigation" aria-expanded={mobileOpen} variant="outline" size="icon" className={`fixed bottom-4 left-4 rounded-full bg-background shadow-md lg:hidden ${isHome ? "z-30" : "z-50"}`} onClick={() => setMobileOpen(true)}><Menu /></Button>}

      <WorkspaceSidebar pathname={pathname} expanded={effectiveSidebarExpanded} onToggle={toggleVisibleSidebar} onSearch={() => setCommandOpen(true)} userMenu={userMenu} activity={isDesktop ? <FlowActivityBell sidebar expanded={effectiveSidebarExpanded} /> : null} />

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" finalFocus={navigationTriggerRef} className="!z-[70] !w-[min(22rem,calc(100%-1rem))] gap-0 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
          <SheetHeader className="border-b pr-14">
            <SheetTitle><span className="sr-only">NewAI workspace</span><BrandMark className="h-auto w-[174px] max-w-full" /></SheetTitle>
            <SheetDescription>Accounts, conversations, and sales tools</SheetDescription>
          </SheetHeader>
          <Button variant="outline" className="mx-4 mt-4 justify-start" onClick={() => { setMobileOpen(false); setCommandOpen(true); }}><Search />Search workspace</Button>
          <nav aria-label="Workspace navigation" className="space-y-5 p-4">
            {navigation.map((group) => group.direct || group.nested ? <div key={group.label}>
              <Link href={group.items[0].href} onClick={() => setMobileOpen(false)} aria-current={itemIsActive(pathname, group.items[0]) ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${itemIsActive(pathname, group.items[0]) ? "bg-brand-soft font-semibold text-primary" : "hover:bg-muted"}`}><group.icon className={`${group.label === "Workflow" ? "size-5" : "size-4"} shrink-0`} />{group.label}</Link>
              {group.nested ? <ul className="ml-7 mt-1 space-y-1">{group.items.slice(1).map(item => <li key={item.href}><Link href={item.href} onClick={() => setMobileOpen(false)} aria-current={itemIsActive(pathname, item) ? "page" : undefined} className={`flex min-h-10 items-center rounded-lg px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${itemIsActive(pathname, item) ? "bg-brand-soft font-semibold text-primary" : "text-muted-foreground hover:bg-muted"}`}>{item.label}</Link></li>)}</ul> : null}
            </div> : <div key={group.label}>
              <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</p>
              <ul className="space-y-1">{group.items.map((item) => <li key={item.href}>
                <Link href={item.href} onClick={() => setMobileOpen(false)} aria-current={itemIsActive(pathname, item) ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${itemIsActive(pathname, item) ? "bg-brand-soft font-semibold text-primary" : "hover:bg-muted"}`}>
                  <item.icon className="size-4 shrink-0" />{item.label}
                </Link>
              </li>)}</ul>
            </div>)}
          </nav>
          <Link href="/settings/credits" onClick={() => setMobileOpen(false)} className="mx-4 mb-4 flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><Gauge aria-hidden="true" className="size-4" />AI usage</Link>
          <div className="mt-auto flex items-center justify-between gap-3 border-t p-4"><div className="flex items-center gap-2">{userMenu}<span className="text-sm">Your account</span></div>{!isDesktop ? <FlowActivityBell /> : null}</div>
        </SheetContent>
      </Sheet>

      <PageHeaderProvider key={isSettings ? "settings" : "workspace"}>
        <div data-home={isHome || undefined} inert={pageAiOpen || undefined} className={`workspace-page flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background transition-transform duration-300 ease-out lg:ml-[var(--workspace-sidebar-width)] ${sidebarAiOpen ? "max-lg:-translate-x-full lg:mr-[calc(var(--workspace-ai-width)+4px)]" : "translate-x-0 lg:mr-0"}`}>
          {!isWebsiteOverview && pageHeader}
          <main id="workspace-content" data-website-overview={isWebsiteOverview || undefined} tabIndex={-1} className={`${isHome ? "scrollbar-hidden " : ""}${isEmails || isDocuments || isSettings ? "" : "crm-workspace-content"} min-h-0 w-full flex-1 outline-none ${workspaceContentLayout}`}>
            {isWebsiteOverview && pageHeader}
            <WorkspaceTableHeaders /><CompanyProfileReturnContext value={companyListBackground ? "/companies" : undefined}>
            <HomeAiComposerContext.Provider value={isHome ? { mode: homeAiMode, partnerState: homePartnerState, partnerMotionEnabled: !pageAiOpen, register: setHomeComposerTarget } : null}>{children}</HomeAiComposerContext.Provider>
          </CompanyProfileReturnContext></main>
        </div>
      </PageHeaderProvider>

      {commandOpen ? (
        <WorkspaceCommandMenu navigation={navigation} open={commandOpen} onOpenChange={setCommandOpen} onNavigate={navigate} />
      ) : null}
      {!aiOpen && !isHome ? <AiLauncher key={pathname} pathname={pathname} onSelect={(mode, prompt) => { setAiLaunchRequest(current => ({ id: current.id + 1, mode, ...(prompt ? { prompt } : {}) })); setAiLoaded(true); setAiOpen(true); }} /> : null}
      {/* The overview and expanded inbox share drafts and running work. */}
      {aiLoaded || (isHome && homeComposerTarget) ? (
        <Suspense fallback={aiOpen ? (
          <AiContainer
            data-ai-workspace={isHome ? undefined : true}
            data-ai-presentation={isHome ? undefined : "sidebar"}
            id={isHome ? "workspace-ai-content" : undefined}
            tabIndex={isHome ? -1 : undefined}
            aria-label="NewAI workspace"
            className={isHome
              ? "fixed inset-x-6 top-8 z-40 mx-auto w-fit max-w-full rounded-xl border bg-background shadow-md lg:left-[var(--workspace-sidebar-width)]"
              : "fixed inset-y-0 right-0 z-[60] flex w-full flex-col border-l bg-background lg:w-[var(--workspace-ai-width)]"}
          >
            <div className={`flex items-center justify-between gap-3 p-4 ${isHome ? "" : "border-b"}`}>
              <span role="status" className="text-sm text-muted-foreground">Loading…</span>
              <Button variant="ghost" size="sm" onClick={() => changeAiOpen(false)}>{isHome ? "Back to overview" : "Close"}</Button>
            </div>
          </AiContainer>
        ) : null}>
          <WorkspaceAiAssistant open={aiOpen} onOpenChange={changeAiOpen} launchRequest={aiLaunchRequest} presentation={isHome ? "page" : "sidebar"}
            homeComposerTarget={isHome ? homeComposerTarget : null} onHomeModeChange={setHomeAiMode} onHomePartnerStateChange={setHomePartnerState} />
        </Suspense>
      ) : null}
    </div>
  );
}
