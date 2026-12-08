"use client";

import { useId } from "react";
import { Check, ChevronDown } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PortalEditorPageSection } from "@/lib/portal-editor-pages";

type PageOption = Extract<PortalEditorPageSection, { enabled: boolean }>;

function PageLabel({ page }: { page: PageOption }) {
  return <><span className="min-w-0 truncate">{page.label}</span>{!page.enabled && <span className="shrink-0 text-xs text-muted-foreground">(hidden)</span>}</>;
}

export function PortalPagePicker({ label, value, sections, onChange }: {
  label: string; value: string; sections: PortalEditorPageSection[]; onChange: (page: string) => void;
}) {
  const descriptionId = useId();
  const selectedGroup = sections.find(section => "pages" in section && section.pages.some(page => page.id === value));
  const selected = selectedGroup && "pages" in selectedGroup
    ? selectedGroup.pages.find(page => page.id === value)
    : sections.find((section): section is PageOption => !("pages" in section) && section.id === value);

  function pageItem(page: PageOption) {
    const current = page.id === value;
    return <DropdownMenuItem key={page.id} className="min-w-0" aria-current={current ? "page" : undefined} onClick={() => onChange(page.id)}>
      <PageLabel page={page} />
      {current && <Check className="ml-auto text-primary" aria-hidden="true" />}
    </DropdownMenuItem>;
  }

  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger data-slot="portal-page-picker-trigger" aria-label={label} aria-describedby={descriptionId} className="group flex min-h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background py-1.5 pr-2.5 pl-3 text-left text-sm outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50">
      <span id={descriptionId} className="flex min-w-0 items-center gap-1.5">
        {selectedGroup && <><span className="shrink-0">{selectedGroup.label}</span><span aria-hidden="true">·</span></>}
        {selected ? <PageLabel page={selected} /> : label}
      </span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-180" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent>
      {sections.map(section => "pages" in section ? <DropdownMenuSub key={section.id}>
        <DropdownMenuSubTrigger disabled={section.pages.length === 0}>{section.label}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>{section.pages.map(pageItem)}</DropdownMenuSubContent>
      </DropdownMenuSub> : pageItem(section))}
    </DropdownMenuContent>
  </DropdownMenu>;
}
