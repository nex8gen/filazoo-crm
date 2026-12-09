"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, Copy, ExternalLink, Eye, LayoutTemplate, Pencil, Plus, Trash2 } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { WebsitePageContentEditor } from "@/components/website-page-content-editor";
import { websitePageMetafieldKeyPattern, websitePageMetafieldLimit, type PortalWebsitePage } from "@/lib/portal-design";
import { websitePageContentText } from "@/lib/website-page-content";

type PageEditorProps = {
  page: PortalWebsitePage;
  handle: string;
  previewHandle: string;
  onHandleChange: (handle: string) => void;
  onChange: (page: PortalWebsitePage) => void;
  definitions: string[];
  onDefinitionsChange: (definitions: string[]) => void;
  canWrite: boolean;
  busy: boolean;
  isNew: boolean;
  listHref: string;
  previousHref?: string;
  nextHref?: string;
  liveHref?: string;
  layoutHref?: string;
  previewHref?: string;
  templatePreviewHref?: string;
  siteName: string;
  fallbackDescription: string;
  urlPrefix: string;
  onNavigate: (href: string) => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  templates: readonly { id: string; title: string }[];
  customTemplates: readonly { id: string; title: string; published: boolean }[];
  selectedTemplateIsDraft: boolean;
};

const compactInput = "min-h-9 h-9";
const panel = "min-w-0 rounded-xl border border-border bg-card";
const fieldLabel = "block text-sm font-medium";
const description = "text-xs leading-5 text-muted-foreground";
const publishTimezone = "Asia/Shanghai";
const pinnedMetafieldCount = 7;

function publishInputValue(value?: string) {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: publishTimezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(new Date(value)).replace(" ", "T");
}

function PublishSettings({ page, onChange, readOnly, templates, customTemplates, selectedTemplateIsDraft, templatePreviewHref }: Pick<PageEditorProps, "page" | "onChange" | "templates" | "customTemplates" | "selectedTemplateIsDraft" | "templatePreviewHref"> & { readOnly: boolean }) {
  const { language, t } = useLanguage();
  const [editingDate, setEditingDate] = useState(false);
  const id = useId();
  const isHome = page.id === "home";
  const publishAt = page.publishAt;
  const template = page.templateId ?? "default";
  const templateUnavailable = !templates.some(item => item.id === template) && !customTemplates.some(item => item.id === template);
  const formattedDate = publishAt ? new Intl.DateTimeFormat(language, { timeZone: publishTimezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(publishAt)) : "";

  return <aside className={`${panel} divide-y lg:col-start-2 lg:row-span-3 lg:row-start-1`}>
    <fieldset className="space-y-3 p-4">
      <legend className="sr-only">{t("Visibility")}</legend>
      <h3 aria-hidden="true" className={fieldLabel}>{t("Visibility")}</h3>
      <div className="space-y-2.5 text-sm">
        <label className="flex items-center gap-2.5">
          <input type="radio" name={`${id}-visibility`} className="size-4 accent-primary" checked={page.enabled} disabled={readOnly || isHome} onChange={() => onChange({ ...page, enabled: true })} />
          {t("Visible")}
        </label>
        {page.enabled && !isHome && <div className="ml-[1.625rem] space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={description}>{publishAt ? `${formattedDate} (${publishTimezone})` : t("When the website is published")}</span>
            {!readOnly && <Button type="button" size="icon-xs" variant="ghost" aria-label={t("Set publication date")} title={t("Set publication date")} aria-expanded={editingDate} onClick={() => setEditingDate(!editingDate)}><Pencil /></Button>}
          </div>
          {editingDate && <div className="space-y-2">
            <label htmlFor={`${id}-publish-at`} className="text-xs font-medium">{t("Publication date and time")} ({publishTimezone})</label>
            <Input id={`${id}-publish-at`} className={`${compactInput} min-w-0`} type="datetime-local" value={publishInputValue(publishAt)} disabled={readOnly} onChange={event => {
              const value = event.target.value;
              const date = new Date(`${value}:00+08:00`);
              if (!value || !Number.isNaN(date.getTime())) onChange({ ...page, publishAt: value ? date.toISOString() : undefined });
            }} />
            {publishAt && <Button type="button" size="xs" variant="outline" disabled={readOnly} onClick={() => onChange({ ...page, publishAt: undefined })}>{t("Clear date")}</Button>}
          </div>}
        </div>}
        <label className="flex items-center gap-2.5">
          <input type="radio" name={`${id}-visibility`} className="size-4 accent-primary" checked={!page.enabled} disabled={readOnly || isHome} onChange={() => onChange({ ...page, enabled: false, publishAt: undefined })} />
          {t("Hidden")}
        </label>
      </div>
    </fieldset>
    <div className="space-y-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-template`} className={fieldLabel}>{t("Template")}</label>
        {templatePreviewHref && <Button size="icon-xs" variant="ghost" nativeButton={false} render={<a href={templatePreviewHref} target="_blank" rel="noopener noreferrer" />} aria-label={t("Preview template")} title={t("Preview template")}><Eye /></Button>}
      </div>
      <select id={`${id}-template`} value={template} disabled={readOnly} aria-describedby={selectedTemplateIsDraft ? `${id}-template-status` : undefined} onChange={event => onChange({ ...page, templateId: event.target.value === "default" ? undefined : event.target.value })} className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-70">
        {templateUnavailable && <option value={template} disabled>{t("Unavailable template")}</option>}
        {templates.map(item => <option key={item.id} value={item.id}>{t(item.title)}</option>)}
        {customTemplates.length > 0 && <optgroup label={t("Theme templates")}>
          {customTemplates.map(item => <option key={item.id} value={item.id} data-no-translate>{item.published ? item.title : `${item.title} (${t("Draft")})`}</option>)}
        </optgroup>}
      </select>
      {selectedTemplateIsDraft && <p id={`${id}-template-status`} className={description}>{t("Publish the theme before publishing a page with this template.")}</p>}
    </div>
  </aside>;
}

function PageMetafields({ page, definitions, onChange, onDefinitionsChange, readOnly }: Pick<PageEditorProps, "page" | "definitions" | "onChange" | "onDefinitionsChange"> & { readOnly: boolean }) {
  const { t } = useLanguage();
  const [showAll, setShowAll] = useState(false);
  const [definitionOpen, setDefinitionOpen] = useState(false);
  const [definition, setDefinition] = useState("");
  const [definitionError, setDefinitionError] = useState("");
  const [activeField, setActiveField] = useState<string>();
  const activeInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const fields = [...new Set([...definitions, ...Object.keys(page.metafields ?? {})])];
  const visibleFields = showAll ? fields : fields.slice(0, pinnedMetafieldCount);

  useEffect(() => {
    if (activeField && !definitionOpen) activeInput.current?.focus();
  }, [activeField, definitionOpen]);

  function setField(key: string, value: string) {
    const metafields = { ...page.metafields };
    if (value) metafields[key] = value;
    else delete metafields[key];
    onChange({ ...page, metafields: Object.keys(metafields).length ? metafields : undefined });
  }

  function addDefinition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = definition.trim();
    if (!websitePageMetafieldKeyPattern.test(key)) { setDefinitionError(t("Use lowercase letters, numbers, underscores, or hyphens in a namespace.key format.")); return; }
    if (fields.includes(key)) { setDefinitionError(t("This metafield definition already exists.")); return; }
    if (readOnly || definitions.length >= websitePageMetafieldLimit) return;
    onDefinitionsChange([...definitions, key]);
    setActiveField(key);
    setShowAll(true);
    setDefinitionOpen(false);
  }

  return <section aria-labelledby={`${id}-heading`} className="space-y-2.5 lg:col-start-1 lg:row-start-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={`${id}-heading`} className="text-base font-semibold">{t("Metafields")}</h3>
      <div className="flex items-center gap-1.5">
        {fields.length > pinnedMetafieldCount && <Button type="button" size="xs" variant="ghost" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{t(showAll ? "Show fewer" : "View all")}</Button>}
        {!readOnly && <Button type="button" variant="outline" size="xs" disabled={definitions.length >= websitePageMetafieldLimit} onClick={() => { setDefinition(""); setDefinitionError(""); setDefinitionOpen(true); }}><Plus />{t("Add definition")}</Button>}
      </div>
    </div>
    <div className={`${panel} divide-y`}>
      {!visibleFields.length && <p className="px-4 py-5 text-sm text-muted-foreground">{t("No metafield definitions yet.")}</p>}
      {visibleFields.map((key, index) => {
        const inputId = `${id}-field-${index}`;
        const value = page.metafields?.[key] ?? "";
        const labelClass = "break-all text-sm font-medium";
        return <div key={key} className="grid items-start gap-2 px-4 py-2.5 sm:grid-cols-[minmax(10rem,1fr)_minmax(0,2fr)] sm:items-center">
          {readOnly && !value ? <span className={labelClass} data-no-translate>{key}</span> : <label htmlFor={inputId} className={labelClass} data-no-translate>{key}</label>}
          {value || activeField === key ? <Input id={inputId} ref={activeField === key ? activeInput : undefined} className={compactInput} readOnly={readOnly} maxLength={2000} value={value} onBlur={() => setActiveField(undefined)} onFocus={() => setActiveField(key)} onChange={event => setField(key, event.target.value)} />
            : readOnly ? <span className={description}>{t("Empty")}</span>
              : <Button id={inputId} type="button" size="xs" variant="outline" className="justify-self-start" aria-label={`${t("Add value for")} ${key}`} onClick={() => setActiveField(key)}><Plus />{t("Add")}</Button>}
        </div>;
      })}
    </div>
    <Dialog open={definitionOpen} onOpenChange={setDefinitionOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Add metafield definition")}</DialogTitle>
          <DialogDescription>{t("Create a custom field that can be filled in on any website page.")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={addDefinition} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor={`${id}-definition`} className={fieldLabel}>{t("Namespace and key")}</label>
            <Input id={`${id}-definition`} value={definition} spellCheck={false} placeholder="custom.featured_product" maxLength={105} required aria-invalid={Boolean(definitionError)} aria-describedby={definitionError ? `${id}-definition-error` : undefined} onChange={event => { setDefinition(event.target.value); setDefinitionError(""); }} />
            {definitionError && <p id={`${id}-definition-error`} className="text-xs text-destructive" role="alert">{definitionError}</p>}
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setDefinitionOpen(false)}>{t("Cancel")}</Button><Button type="submit" disabled={readOnly}>{t("Add definition")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}

function SearchListing({ page, handle, previewHandle, onHandleChange, onChange, siteName, fallbackDescription, urlPrefix, readOnly }: Pick<PageEditorProps, "page" | "handle" | "previewHandle" | "onHandleChange" | "onChange" | "siteName" | "fallbackDescription" | "urlPrefix"> & { readOnly: boolean }) {
  const { t } = useLanguage();
  const id = useId();
  const seoTitle = page.seoTitle ?? "";
  const seoDescription = page.seoDescription ?? "";
  const isHome = page.id === "home";
  const lockedHandle = isHome || page.id === "product" || page.id === "category";
  const previewTitle = seoTitle.trim() || (isHome ? siteName : `${page.title.trim() || t("Untitled page")} · ${siteName}`);
  const previewDescription = seoDescription.trim() || websitePageContentText(page.bodyHtml ?? "").slice(0, 160) || fallbackDescription;
  const pageUrl = `${urlPrefix.replace(/\/$/, "")}${isHome ? "/" : `/pages/${previewHandle}`}`;

  return <section aria-labelledby={`${id}-heading`} className="space-y-2.5 lg:col-start-1 lg:row-start-3">
    <h3 id={`${id}-heading`} className="text-base font-semibold">{t("Search engine listing")}</h3>
    <div className={`${panel} divide-y`}>
      <div className="space-y-1 p-4" data-no-translate>
        <p className="text-sm font-medium">{siteName}</p>
        <p className={`${description} break-all`}>{pageUrl}</p>
        <p className="break-words text-lg leading-snug font-medium text-primary">{previewTitle}</p>
        {previewDescription && <p className="break-words text-sm text-muted-foreground">{previewDescription}</p>}
      </div>
      <div className="grid gap-4 p-4">
        <div className="space-y-1.5">
          <label htmlFor={`${id}-title`} className={fieldLabel}>{t("Page title")}</label>
          <Input id={`${id}-title`} className={compactInput} value={seoTitle} placeholder={page.title} readOnly={readOnly} maxLength={70} aria-describedby={`${id}-title-count`} onChange={event => onChange({ ...page, seoTitle: event.target.value || undefined })} />
          <p id={`${id}-title-count`} className={description}>{seoTitle.length} / 70 {t("characters used")}</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${id}-description`} className={fieldLabel}>{t("Meta description")}</label>
          <Textarea id={`${id}-description`} rows={3} value={seoDescription} readOnly={readOnly} maxLength={160} aria-describedby={`${id}-description-count`} onChange={event => onChange({ ...page, seoDescription: event.target.value || undefined })} />
          <p id={`${id}-description-count`} className={description}>{seoDescription.length} / 160 {t("characters used")}</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${id}-handle`} className={fieldLabel}>{t("URL handle")}</label>
          <div className="flex h-9 items-center overflow-hidden rounded-lg border border-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
            <span className="flex h-full shrink-0 items-center border-r bg-muted px-2.5 text-sm text-muted-foreground" aria-hidden="true">{isHome ? "/" : "pages/"}</span>
            <input id={`${id}-handle`} className="h-full w-full min-w-0 bg-transparent px-2.5 text-sm outline-none" value={isHome ? "" : handle} readOnly={readOnly || lockedHandle} maxLength={64} spellCheck={false} aria-describedby={`${id}-url`} onChange={event => onHandleChange(event.target.value)} />
          </div>
          <p id={`${id}-url`} className={`${description} break-all`} data-no-translate>{pageUrl}</p>
        </div>
      </div>
    </div>
  </section>;
}

export function WebsitePageEditor(props: PageEditorProps) {
  const { page, onChange, canWrite, busy, isNew, listHref, previousHref, nextHref, liveHref, layoutHref, previewHref, onNavigate, onDuplicate, onDelete } = props;
  const { t } = useLanguage();
  const id = useId();
  const readOnly = !canWrite || busy;
  const viewHref = liveHref ?? previewHref;

  return <div className="grid gap-5">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
      <Button type="button" variant="ghost" size="sm" className="-ml-2" disabled={busy} onClick={() => onNavigate(listHref)}><ArrowLeft />{t("Pages")}</Button>
      {!isNew && <div className="flex flex-wrap items-center gap-2">
        {onDuplicate && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onDuplicate}><Copy />{t("Duplicate")}</Button>}
        {viewHref && <Button size="sm" variant="outline" nativeButton={false} render={<a href={viewHref} target="_blank" rel="noopener noreferrer" />}><ExternalLink />{t("View")}</Button>}
        {(layoutHref || onDelete) && <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="outline" disabled={busy} />}>{t("More actions")}<ChevronDown /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {layoutHref && <DropdownMenuItem onClick={() => onNavigate(layoutHref)}><LayoutTemplate />{t(canWrite ? "Edit layout" : "View layout")}</DropdownMenuItem>}
            {onDelete && <DropdownMenuItem variant="destructive" onClick={onDelete}><Trash2 />{t("Delete page")}</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>}
        <div className="flex gap-0.5" role="group" aria-label={t("Browse pages")}>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Previous page")} disabled={!previousHref || busy} onClick={() => previousHref && onNavigate(previousHref)}><ChevronUp /></Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("Next page")} disabled={!nextHref || busy} onClick={() => nextHref && onNavigate(nextHref)}><ChevronDown /></Button>
        </div>
      </div>}
    </div>
    <h2 className="break-words text-2xl font-semibold tracking-tight" data-no-translate={page.title && !isNew ? true : undefined}>{isNew ? t("Add page") : page.title || t("Untitled page")}</h2>
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,17rem)]">
      <section aria-label={t("Page content")} className={`${panel} space-y-4 p-4 lg:col-start-1 lg:row-start-1`}>
        <div className="space-y-1.5">
          <label htmlFor={`${id}-title`} className={fieldLabel}>{t("Title")}</label>
          <Input id={`${id}-title`} className={compactInput} value={page.title} placeholder={t("Page title")} readOnly={readOnly} maxLength={80} onChange={event => onChange({ ...page, title: event.target.value })} />
        </div>
        <div className="space-y-1.5">
          <p className={fieldLabel}>{t("Content")}</p>
          <WebsitePageContentEditor value={page.bodyHtml ?? ""} onChange={bodyHtml => onChange({ ...page, bodyHtml })} readOnly={readOnly} />
        </div>
      </section>
      <PublishSettings {...props} readOnly={readOnly} />
      <PageMetafields page={page} onChange={onChange} definitions={props.definitions} onDefinitionsChange={props.onDefinitionsChange} readOnly={readOnly} />
      <SearchListing {...props} readOnly={readOnly} />
    </div>
  </div>;
}
