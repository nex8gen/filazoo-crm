"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Eye, Plus, Search } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { PageActions } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { portalWebsiteTemplates, type PortalWebsite } from "@/lib/portal-design";
import { websitePageContentText } from "@/lib/website-page-content";

type Page = PortalWebsite["pages"][number];
type BulkAction = "show" | "hide" | "delete";
type Visibility = "all" | "visible" | "hidden" | "scheduled";
type SortBy = "title" | "updated";
const optionalColumns = [
  { id: "visibility", label: "Visibility" },
  { id: "content", label: "Content" },
  { id: "updated", label: "Updated" },
] as const;

const visibilityLabels = {
  all: "All",
  visible: "Visible",
  hidden: "Hidden",
  scheduled: "Scheduled",
} as const;
const visibilityStyles = {
  visible: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200",
  hidden: "bg-muted text-muted-foreground",
  scheduled: "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200",
} as const;

function visibleStatus(page: Page, now: number): Exclude<Visibility, "all"> {
  if (!page.enabled) return "hidden";
  return page.publishAt && Date.parse(page.publishAt) > now ? "scheduled" : "visible";
}

function pageSnippet(page: Page) {
  if (page.bodyHtml !== undefined) return websitePageContentText(page.bodyHtml);
  const sections = page.sections.filter(section => section.enabled);
  return sections.find(section => section.body.trim())?.body.trim()
    ?? sections.flatMap(section => section.blocks ?? []).find(block => block.enabled && block.text.trim())?.text.trim()
    ?? "";
}

export function WebsitePagesList({ pages, canWrite, canAdd, addHref, pageHref, publicHref, onBulkChange, busy, fallbackUpdatedAt }: {
  pages: PortalWebsite["pages"];
  canWrite: boolean;
  canAdd: boolean;
  addHref: string;
  pageHref: (id: string) => string;
  publicHref: (id: string) => string | undefined;
  onBulkChange: (ids: string[], action: BulkAction) => void;
  busy: boolean;
  fallbackUpdatedAt?: string | null;
}) {
  const { t, language } = useLanguage();
  const [search, setSearch] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("all");
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const [sort, setSort] = useState<{ by: SortBy; ascending: boolean }>({ by: "updated", ascending: false });
  const [checked, setChecked] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now);
  const query = search.trim().toLocaleLowerCase(language);
  const formatter = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Shanghai" });
  const upcoming = Math.min(...pages.filter(page => page.enabled && page.publishAt)
    .map(page => Date.parse(page.publishAt!)).filter(time => time > now));

  useEffect(() => {
    if (!Number.isFinite(upcoming)) return;
    const timeout = window.setTimeout(() => setNow(Date.now()), Math.min(upcoming - Date.now() + 20, 2_147_483_647));
    return () => window.clearTimeout(timeout);
  }, [now, upcoming]);

  const results = pages.map(page => ({
    page,
    snippet: pageSnippet(page),
    status: visibleStatus(page, now),
    updated: page.updatedAt ?? fallbackUpdatedAt,
  })).filter(({ page, snippet, status }) => (visibility === "all" || visibility === status) &&
    (!query || [page.title, page.id, snippet].some(value => value.toLocaleLowerCase(language).includes(query))))
    .sort((a, b) => (sort.ascending ? 1 : -1) * (sort.by === "title"
      ? a.page.title.localeCompare(b.page.title, language)
      : (Date.parse(a.updated ?? "") || 0) - (Date.parse(b.updated ?? "") || 0)));
  const availableIds = results.flatMap(({ page }) => page.id === "home" ? [] : [page.id]);
  const selectedIds = availableIds.filter(id => checked.includes(id));
  const deletableIds = selectedIds.filter(id => !portalWebsiteTemplates.some(template => template.id === id));
  const allChecked = availableIds.length > 0 && availableIds.length === selectedIds.length;
  const showVisibility = !hiddenColumns.includes("visibility");
  const showContent = !hiddenColumns.includes("content");
  const showUpdated = !hiddenColumns.includes("updated");
  const columnCount = 2 + Number(canWrite) + Number(showVisibility) + Number(showContent) + Number(showUpdated);

  function sortHeader(by: SortBy, label: string) {
    const Arrow = sort.by === by ? (sort.ascending ? ArrowUp : ArrowDown) : ArrowUpDown;
    return <Button type="button" variant="ghost" size="xs" className="h-7 gap-1 px-1.5"
      onClick={() => setSort({ by, ascending: sort.by === by ? !sort.ascending : by === "title" })}>
      {t(label)}<Arrow aria-hidden="true" className="size-3" />
    </Button>;
  }

  return <section aria-label={t("Website pages")} aria-busy={busy || undefined} className="min-w-0">
    {canWrite && <PageActions>
      {canAdd && !busy
        ? <Button size="sm" nativeButton={false} render={<Link href={addHref} />}><Plus />{t("Add page")}</Button>
        : <Button size="sm" disabled><Plus />{t("Add page")}</Button>}
    </PageActions>}
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b p-2 sm:px-3">
        <select aria-label={t("Filter by visibility")} className="h-8 max-w-28 rounded-lg border border-input bg-background pl-2 pr-1 text-sm focus-visible:outline-2 focus-visible:outline-ring"
          value={visibility} onChange={event => { setVisibility(event.target.value as Visibility); setChecked([]); }}>
          {Object.entries(visibilityLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" className="h-8 pl-8" value={search} onChange={event => { setSearch(event.target.value); setChecked([]); }}
            aria-label={t("Search pages")} placeholder={t("Search and filter")} />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon-sm" className="size-8" aria-label={t("Choose columns")} title={t("Choose columns")}><Columns3 /></Button>} />
          <DropdownMenuContent align="end">
            {optionalColumns.map(column => <DropdownMenuCheckboxItem key={column.id} checked={!hiddenColumns.includes(column.id)}
              onCheckedChange={visible => setHiddenColumns(current => visible ? current.filter(id => id !== column.id) : [...current, column.id])}>
              {t(column.label)}
            </DropdownMenuCheckboxItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {canWrite && selectedIds.length > 0 && <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/40 px-3 py-1.5" role="group" aria-label={t("Selected page actions")}>
        <span className="mr-2 text-sm text-muted-foreground" role="status">{selectedIds.length} {t("selected")}</span>
        <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => onBulkChange(selectedIds, "show")}>{t("Make visible")}</Button>
        <Button type="button" variant="outline" size="xs" disabled={busy} onClick={() => onBulkChange(selectedIds, "hide")}>{t("Hide")}</Button>
        <Button type="button" variant="destructive" size="xs" disabled={busy || !deletableIds.length}
          onClick={() => onBulkChange(deletableIds, "delete")}>{t("Delete")}</Button>
      </div>}
      <div className="overflow-x-auto">
        <table className={`w-full table-fixed text-left text-sm ${showContent && showUpdated ? "min-w-[42rem]" : "min-w-80"}`}>
          <thead className="border-b bg-muted/45 text-xs text-muted-foreground">
            <tr>
              {canWrite && <th scope="col" className="w-10 pl-3">
                <Checkbox aria-label={t("Select all pages")} checked={allChecked} indeterminate={selectedIds.length > 0 && !allChecked} disabled={busy || !availableIds.length}
                  onCheckedChange={value => setChecked(value ? availableIds : [])} />
              </th>}
              <th scope="col" className="px-2 py-1 font-medium" aria-sort={sort.by === "title" ? (sort.ascending ? "ascending" : "descending") : undefined}>{sortHeader("title", "Title")}</th>
              {showVisibility && <th scope="col" className="w-28 px-2 py-1 font-medium">{t("Visibility")}</th>}
              {showContent && <th scope="col" className="w-[37%] px-2 py-1 font-medium">{t("Content")}</th>}
              {showUpdated && <th scope="col" className="w-40 py-1 text-right font-medium" aria-sort={sort.by === "updated" ? (sort.ascending ? "ascending" : "descending") : undefined}>{sortHeader("updated", "Updated")}</th>}
              <th scope="col" className="w-11"><span className="sr-only">{t("View page")}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {results.map(({ page, snippet, status, updated }) => {
              const href = publicHref(page.id);
              const selected = selectedIds.includes(page.id);
              return <tr key={page.id} className={selected ? "bg-muted/55" : "hover:bg-muted/35 focus-within:bg-muted/35"}>
                {canWrite && <td className="pl-3">
                  {page.id !== "home" && <Checkbox aria-label={`${t("Select")} ${page.title}`} checked={selected} disabled={busy}
                    onCheckedChange={value => setChecked(current => value ? [...current, page.id] : current.filter(id => id !== page.id))} />}
                </td>}
                <th scope="row" className="px-2 py-1.5 font-medium">
                  <Link href={pageHref(page.id)} className="block truncate rounded-sm hover:underline focus-visible:underline" data-no-translate title={page.title}>{page.title}</Link>
                </th>
                {showVisibility && <td className="px-2 py-1.5"><span className={`rounded-md px-2 py-0.5 text-xs font-medium ${visibilityStyles[status]}`}>{t(visibilityLabels[status])}</span></td>}
                {showContent && <td className="px-2 py-1.5 text-muted-foreground">
                  {snippet && <span className="block truncate" title={snippet} data-no-translate>{snippet}</span>}
                </td>}
                {showUpdated && <td className="py-1.5 pr-1.5 text-right text-xs whitespace-nowrap tabular-nums text-muted-foreground">
                  {updated && Number.isFinite(Date.parse(updated)) ? <time dateTime={updated} suppressHydrationWarning>{formatter.format(new Date(updated))}</time> : "—"}
                </td>}
                <td className="pr-2 text-right">
                  {href && <Button type="button" variant="ghost" size="icon-xs" nativeButton={false}
                    aria-label={`${t("View")} ${page.title}`} title={t("View live")} render={<a href={href} target="_blank" rel="noopener noreferrer" />}><Eye /></Button>}
                </td>
              </tr>;
            })}
            {results.length === 0 && <tr><td colSpan={columnCount} className="p-10 text-center text-muted-foreground">
              {t(query || visibility !== "all" ? "No matching pages." : "No pages yet.")}
            </td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  </section>;
}
