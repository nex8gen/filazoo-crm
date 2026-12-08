"use client";

import { useId, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, GripVertical, IndentDecrease, IndentIncrease, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { WebsiteMenuLinkPicker } from "@/components/website-menu-link-picker";
import { websiteMenuItemLimit, websiteMenuMaxDepth, type PortalWebsite, type WebsiteMenuItem } from "@/lib/portal-design";
import { websiteMenuHref } from "@/lib/website-menus";

type EditorProps = {
  website: PortalWebsite;
  items: WebsiteMenuItem[];
  onChange: (items: WebsiteMenuItem[]) => void;
  canWrite: boolean;
  busy: boolean;
};

function countItems(items: WebsiteMenuItem[]): number {
  return items.reduce((count, item) => count + 1 + countItems(item.children ?? []), 0);
}

function itemDepth(item: WebsiteMenuItem): number {
  return 1 + Math.max(0, ...(item.children ?? []).map(itemDepth));
}

type ItemsProps = EditorProps & {
  depth: number;
  remaining: number;
  parentLabel?: string;
  editing: string | undefined;
  setEditing: (id?: string) => void;
  lift?: (item: WebsiteMenuItem) => void;
};

function ItemRow({ item, editor, index, nest, lift }: {
  item: WebsiteMenuItem; editor: ItemsProps; index: number; nest?: () => void; lift?: () => void;
}) {
  const { t } = useLanguage();
  const { items, website, onChange, busy, canWrite, editing, setEditing, remaining, depth } = editor;
  const [expanded, setExpanded] = useState(false);
  const childrenId = useId();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: item.id, disabled: busy || !canWrite });
  const children = item.children ?? [];
  const title = item.label || t("New menu item");
  const edit = editing === item.id;
  const showChildren = expanded && depth < websiteMenuMaxDepth;
  const validLink = !item.link.trim() || Boolean(websiteMenuHref(item.link.trim()));
  const update = (changes: Partial<WebsiteMenuItem>) => onChange(items.map(link => link.id === item.id ? { ...link, ...changes } : link));
  function liftChild(child: WebsiteMenuItem) {
    onChange([...items.slice(0, index), { ...item, children: children.filter(link => link.id !== child.id) }, child, ...items.slice(index + 1)]);
  }
  function remove() {
    if (children.length && !window.confirm(t("Remove this item and its nested items?"))) return;
    onChange(items.filter(link => link.id !== item.id));
    if (edit) setEditing();
  }

  return <li ref={setNodeRef} className="min-w-0" style={{ transform: CSS.Translate.toString(transform), transition, position: isDragging ? "relative" : undefined, zIndex: isDragging ? 1 : undefined }}>
    <div className="flex min-w-0 items-start gap-1.5 rounded-lg border bg-card px-2 py-1.5">
      {canWrite && <Button ref={setActivatorNodeRef} variant="ghost" type="button" size="icon-xs" className="mt-0.5 touch-none cursor-grab active:cursor-grabbing" {...attributes} {...listeners} aria-label={`${t("Reorder")} ${title}`} disabled={busy}><GripVertical /></Button>}
      <Button type="button" variant="ghost" size="icon-xs" className={`mt-0.5 ${children.length || showChildren ? "" : "invisible"}`} aria-label={`${t(expanded ? "Collapse" : "Expand")} ${title}`} aria-expanded={showChildren} aria-controls={showChildren ? childrenId : undefined} onClick={() => setExpanded(!expanded)}>
        {showChildren ? <ChevronDown /> : <ChevronRight />}
      </Button>
      <div className="min-w-0 flex-1">
        {edit ? <div className="grid gap-2 pb-1 pt-0.5 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">{t("Label")}<Input autoFocus value={item.label} maxLength={60} onChange={event => update({ label: event.target.value })} /></label>
          <WebsiteMenuLinkPicker website={website} value={item.link} onChange={link => update({ link })} onPick={entry => update({ link: entry.link, label: item.label.trim() ? item.label : entry.label.slice(0, 60) })} />
          {!validLink && <p className="text-sm text-destructive sm:col-span-2" role="alert">{t("Enter a website path or a valid HTTPS, email, or phone link.")}</p>}
          <label className="inline-flex w-fit items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={item.enabled} onChange={event => update({ enabled: event.target.checked })} />{t("Visible")}</label>
        </div> : <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1">
          <span className="min-w-0 wrap-break-word text-sm font-medium" data-no-translate={!!item.label || undefined}>{title}</span>
          {item.link && <span className="max-w-full truncate text-xs text-muted-foreground" title={item.link} data-no-translate>{item.link}</span>}
          {!item.enabled && <Badge variant="outline">{t("Hidden")}</Badge>}
        </div>}
      </div>
      {canWrite && <div className="flex shrink-0 gap-0.5">
        <Button type="button" variant="ghost" size="icon-xs" className="mt-0.5" aria-label={`${t(edit ? "Done editing" : "Edit")} ${title}`} disabled={busy || (edit && (!item.label.trim() || !validLink))} onClick={() => setEditing(edit ? undefined : item.id)}>{edit ? <Check /> : <Pencil />}</Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs" className="mt-0.5" disabled={busy} aria-label={`${t("Actions for")} ${title}`} />}><MoreHorizontal /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {depth < websiteMenuMaxDepth && <DropdownMenuItem disabled={!remaining} onClick={() => {
              const id = crypto.randomUUID();
              update({ children: [...children, { id, label: "", link: "", enabled: true }] });
              setExpanded(true);
              setEditing(id);
            }}><Plus />{t("Add nested item")}</DropdownMenuItem>}
            <DropdownMenuItem disabled={index === 0} onClick={() => onChange(arrayMove(items, index, index - 1))}><ArrowUp />{t("Move up")}</DropdownMenuItem>
            <DropdownMenuItem disabled={index === items.length - 1} onClick={() => onChange(arrayMove(items, index, index + 1))}><ArrowDown />{t("Move down")}</DropdownMenuItem>
            {nest && <DropdownMenuItem onClick={nest}><IndentIncrease />{t("Nest under previous item")}</DropdownMenuItem>}
            {lift && <DropdownMenuItem onClick={lift}><IndentDecrease />{t("Move out one level")}</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={remove}><Trash2 />{t("Remove item")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>}
    </div>
    {showChildren && <div id={childrenId} className="ml-2 mt-1.5 border-l pl-2 sm:ml-7 sm:pl-4">
      <Items {...editor} items={children} depth={depth + 1} parentLabel={title} onChange={next => update({ children: next })} lift={liftChild} />
    </div>}
  </li>;
}

function Items(props: ItemsProps) {
  const { t } = useLanguage();
  const { items, onChange, canWrite, busy, depth, remaining, setEditing, lift, parentLabel } = props;
  const sortableId = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function nest(index: number, item: WebsiteMenuItem) {
    const previous = items[index - 1];
    onChange([...items.slice(0, index - 1), { ...previous, children: [...(previous.children ?? []), item] }, ...items.slice(index + 1)]);
  }
  return <div className="grid gap-2">
    {items.length > 0 && <DndContext id={sortableId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
      if (busy || !canWrite || !over || active.id === over.id) return;
      const from = items.findIndex(item => item.id === active.id);
      const to = items.findIndex(item => item.id === over.id);
      if (from >= 0 && to >= 0) onChange(arrayMove(items, from, to));
    }}>
      <SortableContext items={items} strategy={verticalListSortingStrategy}>
        <ul className="grid gap-1.5" aria-label={parentLabel ? `${t("Items under")} ${parentLabel}` : t("Menu items")}>
          {items.map((item, index) => <ItemRow key={item.id} item={item} index={index} editor={props}
            nest={index > 0 && depth + itemDepth(item) <= websiteMenuMaxDepth ? () => nest(index, item) : undefined}
            lift={lift ? () => lift(item) : undefined} />)}
        </ul>
      </SortableContext>
    </DndContext>}
    {!items.length && depth === 1 && <p className="px-1 py-2 text-sm text-muted-foreground">{t("No menu items yet.")}</p>}
    {canWrite && <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={busy || !remaining} onClick={() => {
      const id = crypto.randomUUID();
      onChange([...items, { id, label: "", link: "", enabled: true }]);
      setEditing(id);
    }}><Plus />{t(parentLabel ? "Add nested item" : "Add menu item")}</Button>}
  </div>;
}

export function WebsiteMenuItems(props: EditorProps) {
  const [editing, setEditing] = useState<string>();
  return <Items {...props} depth={1} remaining={Math.max(0, websiteMenuItemLimit - countItems(props.items))} editing={editing} setEditing={setEditing} />;
}
