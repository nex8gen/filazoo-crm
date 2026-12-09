"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language-provider";
import { PageActions } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { WebsitePageEditor } from "@/components/website-page-editor";
import { WebsitePagesList } from "@/components/website-pages-list";
import { updateWebsiteContent } from "@/app/customer-portal/actions";
import { portalWebsiteSchema, portalWebsiteRegularPageLimit, portalWebsiteTemplates, websiteContentPageTemplates, type PortalDesignView, type PortalWebsite, type PortalWebsitePage } from "@/lib/portal-design";
import { portalWebsiteDesign, publicWebsiteHeaderBranding, visibleWebsiteRoute } from "@/lib/portal-website-design";
import { newWebsitePageId } from "@/lib/website-content";
import { isSharedWebsitePage, websiteContentChanged, workspaceWebsiteTheme } from "@/lib/website-shared-content";
import { websiteBlogSlugPattern } from "@/lib/portal-website-routes";

const emptyPage: PortalWebsitePage = { id: "", title: "", enabled: false, sections: [] };
const lockedHandles = new Set(["home", "account", ...portalWebsiteTemplates.map(template => template.id)]);
const noDefinitions: string[] = [];
const listHref = "/customer-portal/pages";
const pageHref = (id: string) => `${listHref}?page=${encodeURIComponent(id)}`;

type PageDraft = { page: PortalWebsitePage; handle: string; definitions: string[]; base: PortalDesignView };

export function WebsitePagesManager({ initial, canWrite, publicWebsitePath, websiteUrl, pageId, create }: {
  initial: PortalDesignView;
  canWrite: boolean;
  publicWebsitePath?: string;
  websiteUrl?: string;
  pageId?: string;
  create?: boolean;
}) {
  const { t } = useLanguage();
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<PageDraft | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [busy, startTransition] = useTransition();
  const view = draft?.base ?? (initial.revision > saved.revision ? initial : saved);
  const theme = workspaceWebsiteTheme(view);
  const website = portalWebsiteDesign(theme.design);
  const pages = website.pages.filter(isSharedWebsitePage);
  const publishedWebsite = view.published ? portalWebsiteDesign(view.published) : null;
  const listingDesign = view.published ?? theme.design;
  const unpublished = websiteContentChanged(website, publishedWebsite, "pages");
  const canAdd = pages.length < portalWebsiteRegularPageLimit;
  const priorPage = pages.find(page => page.id === pageId);
  const original = create ? emptyPage : priorPage;
  const definitions = website.pageMetafieldDefinitions ?? noDefinitions;
  const editor = draft ?? (original && { page: original, handle: original.id, definitions, base: view });
  const liveTemplateIds = new Set(publishedWebsite?.pageTemplates?.map(template => template.id));
  const customTemplates = editor && editor.page.id !== "home" ? (website.pageTemplates ?? []).map(template => ({
    id: template.id,
    title: template.name,
    published: liveTemplateIds.has(template.id),
  })) : [];
  const selectedTemplateIsDraft = Boolean(publishedWebsite && customTemplates.some(template => template.id === editor?.page.templateId && !template.published));
  const title = editor?.page.title.trim() ?? "";
  const suggestedHandle = create && title && !editor?.handle.trim() ? newWebsitePageId(website.pages, title) : "";
  const pageHandle = editor?.handle.trim() || suggestedHandle;
  const dirty = Boolean(draft && (draft.handle !== original?.id || JSON.stringify(draft.page) !== JSON.stringify(original)
    || JSON.stringify(draft.definitions) !== JSON.stringify(definitions)));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function navigate(href: string) {
    if (!busy && (!dirty || window.confirm(t("Leave the editor and discard unsaved changes?")))) router.push(href);
  }

  function publicHref(id: string) {
    const route = id === "home" ? "home" : `pages/${id}`;
    if (!publicWebsitePath || !publishedWebsite || !visibleWebsiteRoute(publishedWebsite, route)) return undefined;
    return route === "home" ? publicWebsitePath : `${publicWebsitePath}/${route}`;
  }

  function change(patch: Partial<PageDraft>) {
    if (!editor || !canWrite || busy) return;
    setDraft({ ...editor, ...patch });
    setFeedback(undefined);
  }

  function persist(next: PortalWebsite, publish: boolean, destination?: string, pageRename?: { from: string; to: string }) {
    if (!canWrite || busy) return;
    const parsed = portalWebsiteSchema.safeParse(next);
    if (!parsed.success) {
      setFeedback({ text: parsed.error.issues[0]?.message ?? "Check your website settings.", error: true });
      return;
    }
    if (publish && !window.confirm(t("Publish these changes to your website?"))) return;
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const result = await updateWebsiteContent({ website: parsed.data, revision: view.revision, publish, section: "pages", ...(pageRename && { pageRename }) });
        if (result.error) setFeedback({ text: result.error, error: true });
        else if (result.saved) {
          setSaved(result.saved);
          setDraft(null);
          setFeedback({ text: publish ? "Website changes published." : "Draft saved." });
          if (destination) router.replace(destination);
        }
      } catch { setFeedback({ text: "Unable to save your website. Please try again.", error: true }); }
    });
  }

  function save(publish: boolean) {
    if (!editor || (!dirty && !create)) { persist(website, publish); return; }
    if (!title) { setFeedback({ text: "Enter a page title.", error: true }); return; }
    if (create && !canAdd) return;
    const id = pageHandle;
    if (id !== priorPage?.id && (!websiteBlogSlugPattern.test(id) || lockedHandles.has(id) || website.pages.some(page => page.id.toLowerCase() === id))) {
      setFeedback({ text: "Choose an unused URL handle with lowercase letters, numbers, and hyphens.", error: true });
      return;
    }
    const page = { ...editor.page, id, title, updatedAt: new Date().toISOString() };
    if (priorPage?.id === "home") { page.enabled = true; delete page.publishAt; }
    const pages = create ? [...website.pages, page] : website.pages.map(item => item.id === pageId ? page : item);
    const next: PortalWebsite = { ...website, pages, ...(editor.definitions.length || website.pageMetafieldDefinitions ? { pageMetafieldDefinitions: editor.definitions } : {}) };
    const pageRename = priorPage && priorPage.id !== id ? { from: priorPage.id, to: id } : undefined;
    persist(next, publish, create || pageRename ? pageHref(id) : undefined, pageRename);
  }

  function duplicate() {
    if (!priorPage || !canAdd || !canWrite || busy) return;
    if (dirty && !window.confirm(t("Discard unsaved changes and duplicate the saved page?"))) return;
    const title = `${priorPage.title.slice(0, 73)} ${t("copy")}`.slice(0, 80);
    const id = newWebsitePageId(website.pages, title);
    const copy = { ...priorPage, id, title, enabled: false, updatedAt: new Date().toISOString() };
    delete copy.publishAt;
    persist({ ...website, pages: [...website.pages, copy] }, false, pageHref(id));
  }

  function bulkChange(ids: string[], action: "show" | "hide" | "delete") {
    if (!canWrite || busy) return;
    const selected = new Set(ids.filter(id => !lockedHandles.has(id)));
    if (!selected.size) return;
    if (action === "delete") {
      if (!window.confirm(t("Remove the selected pages from the draft?"))) return;
      persist({ ...website, pages: website.pages.filter(page => !selected.has(page.id)) }, false, pageId ? listHref : undefined);
      return;
    }
    const enabled = action === "show";
    const updatedAt = new Date().toISOString();
    const pages = website.pages.map(page => {
      if (!selected.has(page.id) || (page.enabled === enabled && !page.publishAt)) return page;
      const changed = { ...page, enabled, updatedAt };
      delete changed.publishAt;
      return changed;
    });
    if (pages.some((page, index) => page !== website.pages[index])) persist({ ...website, pages }, false);
  }

  const neighboringPages = [...pages].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const position = neighboringPages.findIndex(page => page.id === pageId);
  const previous = position > 0 ? neighboringPages[position - 1] : undefined;
  const next = position >= 0 ? neighboringPages[position + 1] : undefined;
  const layoutHref = priorPage ? `/customer-portal/themes/${encodeURIComponent(theme.id)}?page=${encodeURIComponent(priorPage.id)}` : undefined;
  const previewHref = priorPage ? `${pageHref(priorPage.id)}&mode=preview` : undefined;
  const savedTemplateIsSelected = (priorPage?.templateId ?? "default") === (editor?.page.templateId ?? "default");

  return <div className="mx-auto grid w-full max-w-[100rem] gap-4" aria-busy={busy || undefined}>
    {canWrite && <PageActions>
      {editor && <Button type="button" size="sm" variant="outline" disabled={busy || !dirty} onClick={() => save(false)}>{t("Save draft")}</Button>}
      <Button type="button" size="sm" disabled={busy || (!dirty && !unpublished)} onClick={() => save(true)}>{t("Publish website")}</Button>
    </PageActions>}
    {feedback && <p className={feedback.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"} role={feedback.error ? "alert" : "status"}>{t(feedback.text)}</p>}
    {editor ? <WebsitePageEditor
      page={editor.page} handle={editor.handle || suggestedHandle} previewHandle={pageHandle}
      onHandleChange={handle => { if (!priorPage || !lockedHandles.has(priorPage.id)) change({ handle }); }}
      onChange={page => change({ page })} definitions={editor.definitions} onDefinitionsChange={definitions => change({ definitions })}
      canWrite={canWrite} busy={busy} isNew={Boolean(create)} listHref={listHref}
      previousHref={previous ? pageHref(previous.id) : undefined} nextHref={next ? pageHref(next.id) : undefined}
      liveHref={priorPage ? publicHref(priorPage.id) : undefined} layoutHref={layoutHref}
      previewHref={previewHref} templatePreviewHref={savedTemplateIsSelected ? previewHref : undefined}
      siteName={publicWebsiteHeaderBranding(listingDesign).brandName || listingDesign.brandName}
      fallbackDescription={(listingDesign.website?.announcement ?? listingDesign.announcement).trim()}
      urlPrefix={websiteUrl ?? ""} onNavigate={navigate} templates={websiteContentPageTemplates}
      customTemplates={customTemplates} selectedTemplateIsDraft={selectedTemplateIsDraft}
      onDuplicate={priorPage && canAdd && canWrite ? duplicate : undefined}
      onDelete={priorPage && !lockedHandles.has(priorPage.id) && canWrite ? () => bulkChange([priorPage.id], "delete") : undefined}
    /> : <WebsitePagesList pages={pages} canWrite={canWrite} canAdd={canAdd} addHref={`${listHref}?mode=create`}
      pageHref={pageHref} publicHref={publicHref} onBulkChange={bulkChange} busy={busy} fallbackUpdatedAt={theme.updatedAt} />}
  </div>;
}
