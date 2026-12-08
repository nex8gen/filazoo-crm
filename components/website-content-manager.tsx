"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { updateWebsiteContent } from "@/app/customer-portal/actions";
import { useLanguage } from "@/components/language-provider";
import { PageActions } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { portalWebsiteSchema, portalWebsiteBlogPostLimit, type PortalDesignView, type PortalWebsite, type PortalWebsiteBlogPost } from "@/lib/portal-design";
import { portalWebsiteDesign, visibleWebsiteRoute } from "@/lib/portal-website-design";
import { websiteContentSlug, type WebsiteContentSection } from "@/lib/website-content";
import { websiteContentChanged, workspaceWebsiteTheme } from "@/lib/website-shared-content";

type ChangeWebsite = (website: PortalWebsite) => void;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5 text-sm font-medium"><span>{label}</span>{children}</label>;
}

function CheckField({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className="inline-flex w-fit items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />{label}</label>;
}

function BlogEditor({ website, original, onChange, publicHref, canWrite }: { website: PortalWebsite; original: PortalWebsite; onChange: ChangeWebsite; publicHref: (route: string) => string | undefined; canWrite: boolean }) {
  const { t } = useLanguage();
  const [selectedId, setSelectedId] = useState<string>();
  const posts = website.blogPosts ?? [];
  const post = posts.find(item => item.id === selectedId);
  const indexHref = publicHref("blog");
  const postHref = post ? publicHref(`blog/${post.slug}`) : undefined;

  function add() {
    const id = crypto.randomUUID();
    onChange({ ...website, blogPosts: [...posts, { id, title: "", slug: `post-${id.slice(0, 8)}`, excerpt: "", body: "", enabled: false }] });
    setSelectedId(id);
  }
  function change(patch: Partial<PortalWebsiteBlogPost>) {
    if (!post) return;
    onChange({ ...website, blogPosts: posts.map(item => item.id === post.id ? { ...post, ...patch } : item) });
  }

  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(13rem,1fr)_minmax(0,2.5fr)]">
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {canWrite && <Button type="button" variant="outline" size="sm" disabled={posts.length >= portalWebsiteBlogPostLimit} onClick={add}><Plus />{t("Add post")}</Button>}
        {indexHref && <LiveLink href={indexHref} label={t("View blog")} />}
      </div>
      {posts.length ? <ul className="grid gap-1 rounded-xl border bg-card p-2">
        {posts.map(item => <li key={item.id}><Button type="button" variant={item.id === selectedId ? "secondary" : "ghost"} className="w-full justify-between" aria-pressed={item.id === selectedId} onClick={() => setSelectedId(item.id)}>
          <span className="min-w-0 truncate" data-no-translate={item.title ? true : undefined}>{item.title || t("Untitled post")}</span>{!item.enabled && <Badge variant="outline">{t("Hidden")}</Badge>}
        </Button></li>)}
      </ul> : <p className="text-sm text-muted-foreground">{t("No blog posts yet.")}</p>}
    </div>
    {post && <div className="grid gap-4 rounded-xl border bg-card p-4" key={post.id}>
      <Field label={t("Post title")}><Input value={post.title} maxLength={120} readOnly={!canWrite} onChange={event => {
        const title = event.target.value;
        const titleSlug = websiteContentSlug(title);
        const followsTitle = !original.blogPosts?.some(item => item.id === post.id) && (post.slug === `post-${post.id.slice(0, 8)}` || post.slug === websiteContentSlug(post.title));
        change({ title, ...(followsTitle && titleSlug && !posts.some(item => item.id !== post.id && item.slug === titleSlug) ? { slug: titleSlug } : {}) });
      }} /></Field>
      <Field label={t("Post URL slug")}><Input value={post.slug} maxLength={64} spellCheck={false} readOnly={!canWrite} onChange={event => change({ slug: event.target.value })} /></Field>
      <Field label={t("Excerpt")}><Textarea value={post.excerpt} maxLength={300} rows={2} readOnly={!canWrite} onChange={event => change({ excerpt: event.target.value })} /></Field>
      <Field label={t("Post body")}><Textarea value={post.body} maxLength={12000} rows={9} readOnly={!canWrite} onChange={event => change({ body: event.target.value })} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <CheckField label={t("Visible after publishing")} checked={post.enabled} disabled={!canWrite} onChange={enabled => change({ enabled })} />
        {postHref && <LiveLink href={postHref} />}
        {canWrite && <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => {
          if (!window.confirm(t("Remove this blog post from the draft?"))) return;
          onChange({ ...website, blogPosts: posts.filter(item => item.id !== post.id) });
          setSelectedId(undefined);
        }}><Trash2 />{t("Remove post")}</Button>}
      </div>
    </div>}
  </div>;
}

function LiveLink({ href, label = "View live" }: { href: string; label?: string }) {
  const { t } = useLanguage();
  return <Button variant="ghost" size="sm" nativeButton={false} render={<a href={href} target="_blank" rel="noopener noreferrer" />}><ExternalLink />{t(label)}</Button>;
}

export function WebsiteContentManager({ section, initial, canWrite, publicWebsitePath }: {
  section: Extract<WebsiteContentSection, { id: "blog-posts" }>; initial: PortalDesignView; canWrite: boolean; publicWebsitePath?: string;
}) {
  const { t } = useLanguage();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<PortalWebsite | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [busy, startTransition] = useTransition();
  const view = !draft && initial.revision > saved.revision ? initial : saved;
  const original = portalWebsiteDesign(workspaceWebsiteTheme(view).design);
  const website = draft ?? original;
  const dirty = Boolean(draft && websiteContentChanged(draft, original, section.id));
  const publishedWebsite = view.published ? portalWebsiteDesign(view.published) : null;
  const unpublished = websiteContentChanged(website, publishedWebsite, section.id);

  function publicHref(route: string) {
    if (!publicWebsitePath || !publishedWebsite || !visibleWebsiteRoute(publishedWebsite, route)) return undefined;
    return route === "home" ? publicWebsitePath : `${publicWebsitePath}/${route}`;
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function change(next: PortalWebsite) {
    if (!canWrite || busy) return;
    setSaved(view);
    setDraft(websiteContentChanged(next, original, section.id) ? next : null);
    setFeedback(undefined);
  }

  function save(publish: boolean) {
    if (!canWrite || busy) return;
    const parsed = portalWebsiteSchema.safeParse(website);
    if (!parsed.success) {
      setFeedback({ text: parsed.error.issues[0]?.message ?? "Check your website settings.", error: true });
      return;
    }
    if (publish && !window.confirm(t("Publish these changes to your website?"))) return;
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const result = await updateWebsiteContent({ website: parsed.data, revision: view.revision, publish, section: section.id });
        if (result.error) setFeedback({ text: result.error, error: true });
        else if (result.saved) {
          setSaved(result.saved);
          setDraft(null);
          setFeedback({ text: publish ? "Website changes published." : "Draft saved." });
        }
      } catch { setFeedback({ text: "Unable to save your website. Please try again.", error: true }); }
    });
  }

  return <div className="mx-auto grid max-w-6xl gap-5" aria-busy={busy || undefined}>
    {canWrite && <PageActions>
      <Button type="button" variant="outline" size="sm" disabled={busy || !dirty} onClick={() => save(false)}>{t("Save draft")}</Button>
      <Button type="button" size="sm" disabled={busy || !unpublished} onClick={() => save(true)}>{t("Publish website")}</Button>
    </PageActions>}
    <div className="flex flex-wrap items-end justify-between gap-3">
      <Badge variant="outline">{t(dirty ? "Unsaved changes" : unpublished ? "Draft" : "Live")}</Badge>
      {!canWrite && <p className="text-sm text-muted-foreground">{t("A workspace admin can edit and publish this website.")}</p>}
      {feedback && <p className={feedback.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"} role={feedback.error ? "alert" : "status"}>{t(feedback.text)}</p>}
    </div>
    <fieldset className="min-w-0" disabled={busy}>
      <BlogEditor website={website} original={original} onChange={change} publicHref={publicHref} canWrite={canWrite} />
    </fieldset>
  </div>;
}
