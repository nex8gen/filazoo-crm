"use client";

import { useId, useRef, useState } from "react";
import { BookOpen, Boxes, Check, ChevronDown, CirclePlus, FileText, House, Layers, LayoutTemplate, LogIn, MessagesSquare, Package, Search, UserRound } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PortalEditorPageSection } from "@/lib/portal-editor-pages";

type PageOption = Extract<PortalEditorPageSection, { enabled: boolean }>;

const pageIcons: Record<string, typeof FileText> = {
  "website/home": House,
  "website/pages/product": LayoutTemplate,
  "website/pages/category": Layers,
  "website/products": Boxes,
  "website/chat": MessagesSquare,
  pages: FileText,
  products: Package,
  blog: BookOpen,
  account: UserRound,
  auth: LogIn,
};

function PageLabel({ page }: { page: PageOption }) {
  return <><span className="min-w-0 truncate" data-no-translate={page.customName || undefined}>{page.label}</span>{!page.enabled && <span className="shrink-0 text-xs text-muted-foreground">(hidden)</span>}</>;
}

export function PortalPagePicker({ label, value, sections, onChange, onCreateTemplate, onCreateProductTemplate }: {
  label: string;
  value: string;
  sections: PortalEditorPageSection[];
  onChange: (page: string) => void;
  onCreateTemplate?: () => void;
  onCreateProductTemplate?: () => void;
}) {
  const { t } = useLanguage();
  const descriptionId = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const selectedGroup = sections.find(section => "pages" in section && section.pages.some(page => page.id === value));
  const selected = selectedGroup && "pages" in selectedGroup
    ? selectedGroup.pages.find(page => page.id === value)
    : sections.find((section): section is PageOption => !("pages" in section) && section.id === value);
  const SelectedIcon = selected?.assignedPages !== undefined || selected?.productTemplate ? LayoutTemplate : pageIcons[value] ?? FileText;
  const matches = (title: string, customName = false) => title.toLocaleLowerCase().includes(term) || (!customName && t(title).toLocaleLowerCase().includes(term));
  const results = term ? sections.flatMap(section => "pages" in section
    ? section.pages.filter(page => matches(section.label) || matches(page.label, page.customName))
    : matches(section.label, section.customName) ? [section] : []) : [];

  function pageItem(page: PageOption) {
    const current = page.id === value;
    const count = page.assignedPages;
    const Icon = count !== undefined || page.productTemplate ? LayoutTemplate : pageIcons[page.id] ?? FileText;
    return <DropdownMenuItem key={page.id} label={page.label} className="min-w-0 cursor-pointer" aria-current={current ? "page" : undefined} onClick={() => onChange(page.id)}>
      <Icon className="text-muted-foreground" aria-hidden="true" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5"><PageLabel page={page} /></span>
        {count !== undefined && <span className="text-xs text-muted-foreground">{`Assigned to ${count} ${count === 1 ? "page" : "pages"}`}</span>}
      </span>
      {current && <Check className="text-primary" aria-hidden="true" />}
    </DropdownMenuItem>;
  }

  return <DropdownMenu modal={false} onOpenChange={open => { if (!open) setQuery(""); }}
    onOpenChangeComplete={open => { if (open && search.current?.closest("[role=menu]") === document.activeElement) search.current?.focus(); }}>
    <DropdownMenuTrigger data-slot="portal-page-picker-trigger" aria-label={label} aria-describedby={descriptionId} className="group flex min-h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background py-1.5 pr-2.5 pl-3 text-left text-sm outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50">
      <span id={descriptionId} className="flex min-w-0 items-center gap-1.5">
        <SelectedIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {selectedGroup && <><span className="shrink-0">{selectedGroup.label}</span><span aria-hidden="true">·</span></>}
        {selected ? <PageLabel page={selected} /> : label}
      </span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-[min(18rem,var(--available-width))]" onKeyDown={event => {
      if (!event.currentTarget.contains(event.target as Node) || event.target === search.current || event.ctrlKey || event.metaKey || event.altKey || event.key === " " || event.key.length !== 1) return;
      event.preventDefault();
      search.current?.focus();
      setQuery(previous => previous + event.key);
    }}>
      <div className="relative mb-1.5">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input ref={search} type="search" aria-label="Search website pages" placeholder="Search website pages" autoComplete="off"
          className="h-8 w-full rounded-md border border-input bg-background pr-2.5 pl-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.key === "Escape" || event.key === "Tab") return;
            event.stopPropagation();
            if (event.key !== "ArrowDown" && event.key !== "Enter") return;
            event.preventDefault();
            const firstResult = event.currentTarget.closest("[role=menu]")?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])");
            if (event.key === "Enter" && term) firstResult?.click();
            else firstResult?.focus();
          }} />
      </div>
      {term ? (results.length ? results.map(pageItem) : <p className="px-2.5 py-2 text-sm text-muted-foreground">No matching pages</p>) : sections.map(section => {
        if (!("pages" in section)) return pageItem(section);
        const Icon = pageIcons[section.id] ?? FileText;
        const templates = section.pages.filter(page => page.assignedPages !== undefined || page.productTemplate);
        const pages = section.pages.filter(page => page.assignedPages === undefined && !page.productTemplate);
        const createTemplate = section.id === "products" ? onCreateProductTemplate : onCreateTemplate;
        return <DropdownMenuSub key={section.id}>
          <DropdownMenuSubTrigger className="cursor-pointer" disabled={section.pages.length === 0}><Icon className="text-muted-foreground" aria-hidden="true" />{section.label}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-[min(17rem,var(--available-width))]">
            {templates.length > 0 && <DropdownMenuGroup>
              <DropdownMenuLabel>{section.id === "products" ? "Product templates" : "Page templates"}</DropdownMenuLabel>
              {templates.map(pageItem)}
              {createTemplate && <DropdownMenuItem className="min-w-0 cursor-pointer text-primary" onClick={createTemplate}>
                <CirclePlus aria-hidden="true" />Create template
              </DropdownMenuItem>}
            </DropdownMenuGroup>}
            {templates.length > 0 && pages.length > 0 && <DropdownMenuSeparator />}
            {pages.length > 0 && <DropdownMenuGroup>
              {templates.length > 0 && <DropdownMenuLabel>Website pages</DropdownMenuLabel>}
              {pages.map(pageItem)}
            </DropdownMenuGroup>}
          </DropdownMenuSubContent>
        </DropdownMenuSub>;
      })}
    </DropdownMenuContent>
  </DropdownMenu>;
}
