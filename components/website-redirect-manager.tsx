"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { updateWebsiteContent } from "@/app/customer-portal/actions";
import { useLanguage } from "@/components/language-provider";
import { PageActions } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PortalDesignView } from "@/lib/portal-design";
import { portalWebsiteDesign } from "@/lib/portal-website-design";
import { websiteRedirectDestinationLimit, websiteRedirectLimit, websiteRedirectSourceLimit, websiteRedirectsSchema, type WebsiteRedirect } from "@/lib/website-redirects";
import { websiteContentChanged, workspaceWebsiteTheme } from "@/lib/website-shared-content";

export function WebsiteRedirectManager({ initial, canWrite }: { initial: PortalDesignView; canWrite: boolean }) {
  const { t } = useLanguage();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<WebsiteRedirect[] | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const [busy, startTransition] = useTransition();
  const view = !draft && initial.revision > saved.revision ? initial : saved;
  const website = portalWebsiteDesign(workspaceWebsiteTheme(view).design);
  const rules = draft ?? website.redirects ?? [];
  const dirty = Boolean(draft && websiteContentChanged({ ...website, redirects: rules }, website, "redirects"));
  const publishedWebsite = view.published ? portalWebsiteDesign(view.published) : null;
  const unpublished = dirty || websiteContentChanged(website, publishedWebsite, "redirects");

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function change(next: WebsiteRedirect[]) {
    if (!canWrite || busy) return;
    setSaved(view);
    setDraft(websiteContentChanged({ ...website, redirects: next }, website, "redirects") ? next : null);
    setFeedback(undefined);
  }

  function save(publish: boolean) {
    if (!canWrite || busy) return;
    const parsed = websiteRedirectsSchema.safeParse(rules);
    if (!parsed.success) {
      setFeedback({ message: parsed.error.issues[0].message, error: true });
      return;
    }
    if (publish && !window.confirm(t("Publish these changes to your website?"))) return;
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const result = await updateWebsiteContent({ website: { ...website, redirects: parsed.data }, revision: view.revision, publish, section: "redirects" });
        if (result.error) setFeedback({ message: result.error, error: true });
        if (result.saved) {
          setSaved(result.saved);
          setDraft(null);
          setFeedback({ message: publish ? "Website changes published." : "Draft saved." });
        }
      } catch {
        setFeedback({ message: "Unable to save URL redirects. Please try again.", error: true });
      }
    });
  }

  return <section className="mx-auto grid max-w-4xl gap-5" aria-busy={busy || undefined}>
    {canWrite && <PageActions>
      <Button type="button" variant="outline" size="sm" disabled={busy || !dirty} onClick={() => save(false)}>{t("Save draft")}</Button>
      <Button type="button" size="sm" disabled={busy || !unpublished} onClick={() => save(true)}>{t("Publish website")}</Button>
    </PageActions>}
    <div>
      <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/customer-portal/menu" onNavigate={event => {
        if (dirty && !window.confirm(t("Leave the editor and discard unsaved changes?"))) event.preventDefault();
      }} />}><ArrowLeft />{t("Menus")}</Button>
      <h2 className="mt-3 text-2xl font-semibold tracking-tight">{t("URL redirects")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("Send visitors from an old address to a new one. Existing website pages take priority.")}</p>
    </div>
    {feedback && <p className={feedback.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"} role={feedback.error ? "alert" : "status"}>{t(feedback.message)}</p>}
    <fieldset className="min-w-0 space-y-3" disabled={busy}>
      <legend className="sr-only">{t("Redirect rules")}</legend>
      {rules.length ? <ul className="divide-y rounded-xl border bg-card">
        {rules.map((rule, index) => {
          const changeRule = (patch: Partial<WebsiteRedirect>) => change(rules.map(item => item.id === rule.id ? { ...item, ...patch } : item));
          return <li key={rule.id} className="grid items-end gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">
              <span>{t("Redirect from")}</span>
              <Input value={rule.source} placeholder="/pages/old-about" readOnly={!canWrite} maxLength={websiteRedirectSourceLimit} onChange={event => changeRule({ source: event.target.value })} />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">
              <span>{t("Redirect to")}</span>
              <Input value={rule.destination} placeholder="/pages/about" readOnly={!canWrite} maxLength={websiteRedirectDestinationLimit} onChange={event => changeRule({ destination: event.target.value })} />
            </label>
            {canWrite && <Button type="button" variant="ghost" size="icon" aria-label={`${t("Remove redirect")} ${index + 1}`} onClick={() => change(rules.filter(item => item.id !== rule.id))}><Trash2 /></Button>}
          </li>;
        })}
      </ul> : <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">{t("No URL redirects yet.")}</p>}
      {canWrite && <Button type="button" variant="outline" size="sm" disabled={rules.length >= websiteRedirectLimit} onClick={() => change([...rules, { id: crypto.randomUUID(), source: "", destination: "" }])}><Plus />{t("Add redirect")}</Button>}
    </fieldset>
  </section>;
}
