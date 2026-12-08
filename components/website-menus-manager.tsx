"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, Copy, CornerUpRight, Plus, Search, Trash2 } from "lucide-react";
import { updateWebsiteContent } from "@/app/customer-portal/actions";
import { useLanguage } from "@/components/language-provider";
import { PageActions } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { WebsiteMenuItems } from "@/components/website-menu-items";
import { portalWebsiteSchema, websiteMenuLimit, type PortalDesignView, type PortalWebsite, type WebsiteMenu, type WebsiteMenuItem } from "@/lib/portal-design";
import { portalWebsiteDesign } from "@/lib/portal-website-design";
import { assignWebsiteMenu, newWebsiteMenuHandle, saveWebsiteMenus, websiteMenuAssignment, websiteMenus } from "@/lib/website-menus";
import { websiteContentChanged, workspaceWebsiteTheme } from "@/lib/website-shared-content";

const menuPath = "/customer-portal/menu";
const locations = [{ area: "header", name: "Header" }, { area: "footer", name: "Footer" }] as const;
const selectClass = "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";
const newMenu: WebsiteMenu = { id: "new", name: "", handle: "", items: [] };

function menuHref(id: string) {
  return `${menuPath}?menu=${encodeURIComponent(id)}`;
}

function itemMatches(items: WebsiteMenuItem[], query: string): boolean {
  return items.some(item => item.label.toLocaleLowerCase().includes(query) || itemMatches(item.children ?? [], query));
}

function MenuList({ website, menus, confirmLeave }: {
  website: PortalWebsite; menus: WebsiteMenu[]; confirmLeave: () => boolean;
}) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [ascending, setAscending] = useState(true);
  const query = search.trim().toLocaleLowerCase();
  const results = menus.filter(menu => !query || menu.name.toLocaleLowerCase().includes(query) || menu.handle.includes(query) || itemMatches(menu.items, query))
    .sort((a, b) => (ascending ? 1 : -1) * a.name.localeCompare(b.name));
  const Arrow = ascending ? ArrowUp : ArrowDown;

  return <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
    <div className="border-b p-3 sm:px-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label={t("Search menus")} placeholder={t("Search menus")} value={search} onChange={event => setSearch(event.target.value)} className="pl-9" />
      </div>
    </div>
    <table className="w-full table-fixed text-left text-sm">
      <thead className="border-b bg-muted/50 text-muted-foreground">
        <tr>
          <th scope="col" className="w-2/5 px-4 py-1.5 font-medium" aria-sort={ascending ? "ascending" : "descending"}>
            <Button type="button" variant="ghost" size="xs" className="-ml-2" onClick={() => setAscending(!ascending)}>{t("Menu")}<Arrow /></Button>
          </th>
          <th scope="col" className="px-4 py-2 font-medium">{t("Menu items")}</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {results.map(menu => <tr key={menu.id} className="focus-within:bg-muted/60 hover:bg-muted/40">
          <th scope="row" className="px-4 py-2.5 font-medium">
            <Link className="block wrap-break-word hover:underline focus-visible:underline" href={menuHref(menu.id)} onNavigate={event => { if (!confirmLeave()) event.preventDefault(); }} data-no-translate>{menu.name}</Link>
            <div className="flex flex-wrap gap-x-2 text-xs font-normal text-muted-foreground">
              {locations.filter(({ area }) => websiteMenuAssignment(website, area) === menu.id).map(({ area, name }) => <span key={area}>{t(name)}</span>)}
            </div>
          </th>
          <td className="px-4 py-2.5 wrap-break-word text-muted-foreground">
            {menu.items.length ? <span data-no-translate>{menu.items.map(item => item.label).join(", ")}</span> : t("No menu items")}
          </td>
        </tr>)}
        {!results.length && <tr><td colSpan={2} className="px-4 py-10 text-center text-muted-foreground">{t(query ? "No matching menus." : "No menus yet.")}</td></tr>}
      </tbody>
    </table>
  </div>;
}

function MenuLocations({ website, menus, canWrite, onChange }: { website: PortalWebsite; menus: WebsiteMenu[]; canWrite: boolean; onChange: (website: PortalWebsite) => void }) {
  const { t } = useLanguage();
  return <section className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5">
    <h2 className="text-sm font-semibold">{t("Menu locations")}</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      {locations.map(({ area, name }) => <div key={area} className="min-w-0 space-y-2">
        <label className="grid gap-1.5 text-sm font-medium">
          {t(name)}
          <select className={selectClass} value={websiteMenuAssignment(website, area) ?? ""} disabled={!canWrite} onChange={event => onChange(assignWebsiteMenu(website, area, event.target.value || undefined))}>
            <option value="">{t("Use theme links")}</option>
            {menus.map(menu => <option key={menu.id} value={menu.id} data-no-translate>{menu.name}</option>)}
          </select>
        </label>
        <label className="flex w-fit items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={website[area]?.showNavigation ?? (area === "header")} disabled={!canWrite} onChange={event => onChange({ ...website, [area]: { ...website[area], showNavigation: event.target.checked } })} />{t("Show navigation")}</label>
      </div>)}
    </div>
  </section>;
}

export function WebsiteMenusManager({ initial, menuId, canWrite }: {
  initial: PortalDesignView; menuId?: string; canWrite: boolean;
}) {
  const { t } = useLanguage();
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [locationDraft, setLocationDraft] = useState<PortalWebsite>();
  const [menuDraft, setMenuDraft] = useState<WebsiteMenu>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const dirty = Boolean(menuDraft || locationDraft);
  const view = !dirty && initial.revision > saved.revision ? initial : saved;
  const original = portalWebsiteDesign(workspaceWebsiteTheme(view).design);
  const website = locationDraft ?? original;
  const menus = websiteMenus(website);
  const creating = menuId === "new";
  const menu = menuDraft ?? (creating && canWrite ? newMenu : menus.find(item => item.id === menuId));
  const publishedWebsite = view.published ? portalWebsiteDesign(view.published) : null;
  const unpublished = websiteContentChanged(original, publishedWebsite, "menu");
  const assigned = menu && locations.some(({ area }) => websiteMenuAssignment(website, area) === menu.id);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function confirmLeave() {
    return !busy && (!dirty || window.confirm(t("Leave the editor and discard unsaved changes?")));
  }

  async function persist(next: PortalWebsite, publish: boolean, goTo?: string, replace = false) {
    if (!canWrite || busy) return;
    const parsed = portalWebsiteSchema.safeParse(next);
    if (!parsed.success) {
      setFeedback({ text: parsed.error.issues[0]?.message ?? "Check your website settings.", error: true });
      return;
    }
    if (publish && !window.confirm(t("Publish these changes to your website?"))) return;
    setFeedback(undefined);
    setBusy(true);
    try {
      const result = await updateWebsiteContent({ website: parsed.data, revision: view.revision, publish, section: "menu" });
      if (result.error) setFeedback({ text: result.error, error: true });
      else if (result.saved) {
        setSaved(result.saved);
        setLocationDraft(undefined);
        setMenuDraft(undefined);
        setFeedback({ text: publish ? "Website changes published." : "Draft saved." });
        if (goTo) {
          if (replace) router.replace(goTo);
          else router.push(goTo);
        }
      }
    } catch {
      setFeedback({ text: "Unable to save your website. Please try again.", error: true });
    } finally {
      setBusy(false);
    }
  }

  function save(publish: boolean) {
    if (!menuDraft) { void persist(website, publish); return; }
    const id = creating ? crypto.randomUUID() : menuDraft.id;
    const nextMenu = { ...menuDraft, id };
    const nextMenus = creating ? [...menus, nextMenu] : menus.map(item => item.id === id ? nextMenu : item);
    void persist(saveWebsiteMenus(original, nextMenus), publish, creating ? menuHref(id) : undefined, creating);
  }

  function duplicate(menu: WebsiteMenu) {
    const id = crypto.randomUUID();
    const suffix = ` ${t("copy")}`;
    const name = menu.name.slice(0, 80 - suffix.length).trimEnd() + suffix;
    const copy = { ...menu, id, name, handle: newWebsiteMenuHandle(menus, name) };
    void persist(saveWebsiteMenus(original, [...menus, copy]), false, menuHref(id));
  }

  function changeMenu(patch: Partial<WebsiteMenu>) {
    if (!menu || !canWrite || busy) return;
    setSaved(view);
    setFeedback(undefined);
    setMenuDraft({ ...menu, ...patch, ...(creating && patch.name !== undefined && { handle: newWebsiteMenuHandle(menus, patch.name) }) });
  }

  return <div className="grid gap-5" aria-busy={busy || undefined}>
    <PageActions>
      {!menuId && <>
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`${menuPath}/redirects`} onNavigate={event => { if (!confirmLeave()) event.preventDefault(); }} />}><CornerUpRight />{t("URL redirects")}</Button>
        {canWrite && (menus.length < websiteMenuLimit ? <Button size="sm" nativeButton={false} render={<Link href={menuHref("new")} onNavigate={event => { if (!confirmLeave()) event.preventDefault(); }} />}><Plus />{t("Create menu")}</Button> : <Button size="sm" disabled>{t("Create menu")}</Button>)}
      </>}
      {canWrite && menu && !creating && <>
        <Button variant="outline" type="button" size="sm" disabled={dirty || busy || menus.length >= websiteMenuLimit} onClick={() => duplicate(menu)}><Copy />{t("Duplicate")}</Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" type="button" size="sm" disabled={busy} />}>{t("More actions")}<ChevronDown /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onClick={() => {
              const message = assigned ? "Delete this menu and hide its assigned navigation in the draft?" : "Delete this menu from the draft?";
              if (window.confirm(t(message))) void persist(saveWebsiteMenus(original, menus.filter(item => item.id !== menu.id)), false, menuPath, true);
            }}><Trash2 />{t("Delete menu")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>}
      {canWrite && (dirty || menu) && <Button type="button" variant="outline" size="sm" disabled={busy || !dirty} onClick={() => save(false)}>{t("Save draft")}</Button>}
      {canWrite && (!menuId || menu) && (!creating || dirty) && (dirty || unpublished) && <Button type="button" size="sm" disabled={busy} onClick={() => save(true)}>{t("Publish website")}</Button>}
    </PageActions>
    {menuId ? <div className="mx-auto grid w-full max-w-4xl gap-5">
      <div className="grid gap-2">
        <Button variant="ghost" size="sm" className="-ml-2 justify-self-start" nativeButton={false} render={<Link href={menuPath} onNavigate={event => { if (!confirmLeave()) event.preventDefault(); }} />}><ArrowLeft />{t("Back to menus")}</Button>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="min-w-0 wrap-break-word text-2xl font-semibold tracking-tight" data-no-translate={!!menu?.name || undefined}>{menu?.name || t(creating && canWrite ? "Create menu" : "Menu unavailable")}</h2>
          {menu && <Badge variant="outline">{t(dirty ? "Unsaved changes" : unpublished || creating ? "Draft" : "Live")}</Badge>}
        </div>
      </div>
      {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-destructive" : "text-muted-foreground"}`}>{t(feedback.text)}</p>}
      {menu && <fieldset disabled={busy} className="grid min-w-0 gap-5">
        <section className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5">
          <label className="grid gap-1.5 text-sm font-medium">{t("Name")}<Input value={menu.name} maxLength={80} readOnly={!canWrite} onChange={event => changeMenu({ name: event.target.value })} /></label>
          {menu.handle && <p className="flex flex-wrap gap-2 text-xs text-muted-foreground">{t("Handle")} <code data-no-translate>{menu.handle}</code></p>}
        </section>
        <section className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5">
          <h3 className="text-sm font-semibold">{t("Menu items")}</h3>
          <WebsiteMenuItems key={menu.id} items={menu.items} website={website} onChange={items => changeMenu({ items })} canWrite={canWrite} busy={busy} />
        </section>
      </fieldset>}
    </div> : <>
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="outline">{t(dirty ? "Unsaved changes" : unpublished ? "Draft" : "Live")}</Badge>
        {!canWrite && <p className="text-sm text-muted-foreground">{t("A workspace admin can edit and publish this website.")}</p>}
        {feedback && <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-destructive" : "text-muted-foreground"}`}>{t(feedback.text)}</p>}
      </div>
      <MenuList website={website} menus={menus} confirmLeave={confirmLeave} />
      <fieldset className="min-w-0" disabled={busy}>
        <MenuLocations website={website} menus={menus} canWrite={canWrite} onChange={next => {
          setSaved(view);
          setLocationDraft(websiteContentChanged(next, original, "menu") ? next : undefined);
          setFeedback(undefined);
        }} />
      </fieldset>
    </>}
  </div>;
}
