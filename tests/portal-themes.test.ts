import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import * as designTools from "../lib/portal-design.ts";
import * as themeTools from "../lib/portal-themes.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";
import { createWebsiteBlock, websiteSectionBlocks } from "../lib/portal-website-blocks.ts";
import { websiteFaviconImageIdSuffix, websiteImagePath } from "../lib/website-image.ts";
import * as sharedContent from "../lib/website-shared-content.ts";
import * as pageTemplates from "../lib/website-page-templates.ts";
import * as productTemplates from "../lib/website-product-templates.ts";

test("every library template is valid and older saved portals retain their draft and live theme", () => {
  assert.equal(themeTools.portalTemplates.length, 6);
  for (const template of themeTools.portalTemplates) assert.equal(designTools.portalDesignSchema.safeParse(themeTools.createPortalTemplate(template.id)).success, true);
  const old: designTools.PortalDesignView = { draft: designTools.defaultPortalDesign("Existing brand"), published: designTools.defaultPortalDesign("Live brand"), revision: 8, updatedAt: null, publishedAt: null };
  assert.equal(themeTools.portalLibraryThemes(old)[0].design.brandName, "Existing brand");
  assert.equal(themeTools.livePortalThemeId(old), "current");
  assert.throws(() => themeTools.createPortalTemplate("not-a-template"));
  assert.equal(themeTools.livePortalThemeId({ ...old, published: null, liveThemeId: "current" }), null);
  assert.equal(new Set(themeTools.portalTemplates.map(item => JSON.stringify(themeTools.createPortalTemplate(item.id).website))).size, 6);
});

test("library rename and restore preserve published content and reject stale or invalid operations", async () => {
  const { api } = dataModule();
  const first = await api.addPortalTheme(0, "admin", { templateId: "studio" });
  const theme = first.saved.themes!.find(item => item.id === first.themeId)!;
  const live = await api.savePortalDesign(theme.design, first.saved.revision, true, "admin", theme.id);
  const changed = await api.savePortalDesign({ ...theme.design, heading: "Private draft" }, live.revision, false, "admin", theme.id);
  assert.equal(themeTools.portalThemeHasChanges(changed, theme.id), true);
  const renamed = await api.managePortalTheme(changed.revision, "admin", { themeId: theme.id, action: "rename", name: "  Autumn  " });
  assert.equal(renamed.themes!.find(item => item.id === theme.id)?.name, "Autumn");
  assert.equal(renamed.published?.heading, theme.design.heading);
  assert.equal(renamed.publishedAt, live.publishedAt);
  await assert.rejects(api.managePortalTheme(changed.revision, "admin", { themeId: theme.id, action: "restore" }), /Someone else updated/);
  await assert.rejects(api.managePortalTheme(renamed.revision, "admin", { themeId: "current", action: "restore" }), /Only the live theme/);
  await assert.rejects(api.managePortalTheme(renamed.revision, "admin", { themeId: theme.id, action: "rename", name: " " }));
  const restored = await api.managePortalTheme(renamed.revision, "admin", { themeId: theme.id, action: "restore" });
  assert.equal(restored.themes!.find(item => item.id === theme.id)?.design.heading, theme.design.heading);
  assert.equal(restored.draft.heading, theme.design.heading);
  assert.equal(restored.publishedAt, live.publishedAt);
  assert.equal(themeTools.portalThemeHasChanges(restored, theme.id), false);
});

test("theme favicons stay in their own drafts until published, including removal", async () => {
  const { api } = dataModule();
  const editor = await api.addPortalTheme(0, "admin", { templateId: "studio" });
  const theme = editor.saved.themes!.find(item => item.id === editor.themeId)!;
  const faviconUrl = websiteImagePath("29ff5b92-60b9-46c6-918c-8d05daa4299f", `843265ed-1c73-4be0-9f87-a47554e087ef${websiteFaviconImageIdSuffix}`);
  const live = await api.savePortalDesign(theme.design, editor.saved.revision, true, "admin", theme.id);
  const saved = await api.savePortalDesign({ ...theme.design, faviconUrl }, live.revision, false, "admin", theme.id);
  const reloaded = await api.getPortalDesign();
  assert.equal(reloaded.themes!.find(item => item.id === theme.id)?.design.faviconUrl, faviconUrl);
  assert.equal(reloaded.themes!.find(item => item.id === "current")?.design.faviconUrl, undefined);
  assert.equal(reloaded.published?.faviconUrl, undefined);

  const published = await api.savePortalDesign(saved.draft, saved.revision, true, "admin", theme.id);
  assert.equal(published.published?.faviconUrl, faviconUrl);
  const removed = await api.savePortalDesign({ ...published.draft, faviconUrl: undefined }, published.revision, false, "admin", theme.id);
  assert.equal(removed.draft.faviconUrl, undefined);
  assert.equal(removed.published?.faviconUrl, faviconUrl);
  const republished = await api.savePortalDesign(removed.draft, removed.revision, true, "admin", theme.id);
  assert.equal(republished.published?.faviconUrl, undefined);
});

test("removing drafts cannot remove the live or last theme and simultaneous library changes cannot overwrite each other", async () => {
  const { api } = dataModule();
  await assert.rejects(api.managePortalTheme(0, "admin", { themeId: "current", action: "remove" }), /at least one/);
  const added = await api.addPortalTheme(0, "admin", { templateId: "forma" });
  const theme = added.saved.themes!.find(item => item.id === added.themeId)!;
  const live = await api.savePortalDesign(theme.design, added.saved.revision, true, "admin", theme.id);
  await assert.rejects(api.managePortalTheme(live.revision, "admin", { themeId: theme.id, action: "remove" }), /live theme/);
  const results = await Promise.allSettled([
    api.managePortalTheme(live.revision, "admin", { themeId: "current", action: "rename", name: "Renamed draft" }),
    api.managePortalTheme(live.revision, "admin", { themeId: "current", action: "remove" }),
  ]);
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  const current = await api.getPortalDesign();
  const removed = await api.managePortalTheme(current.revision, "admin", { themeId: "current", action: "remove" });
  assert.equal(removed.themes!.length, 1);
  assert.equal(removed.liveThemeId, theme.id);
  assert.equal(removed.published?.theme, theme.design.theme);
  await assert.rejects(api.managePortalTheme(removed.revision, "admin", { themeId: "missing", action: "remove" }), /no longer/);
});

test("removing the most recently saved draft also removes its legacy draft content", async () => {
  const { api } = dataModule();
  const added = await api.addPortalTheme(0, "admin", { templateId: "bloom" });
  const design = added.saved.themes!.find(item => item.id === added.themeId)!.design;
  const edited = await api.savePortalDesign({ ...design, heading: "Removed draft content" }, added.saved.revision, false, "admin", added.themeId);
  const removed = await api.managePortalTheme(edited.revision, "admin", { themeId: added.themeId, action: "remove" });
  assert.equal(JSON.stringify(removed).includes("Removed draft content"), false);
  assert.equal(removed.published, null);
});

test("a new workspace uses its own brand in the default theme and in added templates", async () => {
  const { api } = dataModule();
  assert.equal((await api.getPortalDesign("Another business")).draft.brandName, "Another business");
  const added = await api.addPortalTheme(0, "admin", { templateId: "studio" }, "Another business");
  assert.equal(added.saved.themes!.find(item => item.id === added.themeId)?.design.brandName, "Another business");
  assert.equal(added.saved.themes!.find(item => item.id === "current")?.design.brandName, "Another business");
});

test("the AI editor starts and resumes a separate draft when unpublished and edits the live theme after publication", async () => {
  const { api } = dataModule();
  const first = await api.addPortalTheme(0, "admin", { templateId: "bloom" }, "Another business");
  const manual = first.saved.themes!.find(theme => theme.id === first.themeId)!;
  const ai = themeTools.websiteAiTheme(first.saved, "Another business")!;
  assert.equal(ai.id, themeTools.websiteAiThemeId);
  assert.equal(ai.design.brandName, "Another business");
  assert.equal(ai.design.website, undefined);
  const generated = { ...ai.design, website: portalWebsiteDesign(ai.design) };
  const saved = await api.savePortalDesign(generated, first.saved.revision, false, "admin", ai.id);
  assert.deepEqual(saved.themes!.find(theme => theme.id === manual.id), manual);
  assert.equal(saved.published, null);
  assert.deepEqual(themeTools.websiteAiTheme(saved)?.design, generated);

  const live = await api.savePortalDesign(manual.design, saved.revision, true, "admin", manual.id);
  assert.equal(themeTools.websiteAiTheme(live)?.id, manual.id);
  await assert.rejects(api.savePortalDesign(generated, saved.revision, false, "admin", ai.id), /Someone else updated/);
});

test("the first AI draft replaces only the virtual starter theme and needs an available library slot", async () => {
  const empty = dataModule().api;
  const initial = await empty.getPortalDesign("Another business");
  const ai = themeTools.websiteAiTheme(initial, "Another business")!;
  const generated = { ...ai.design, website: portalWebsiteDesign(ai.design) };
  generated.website.pages.push({ id: "services", title: "Services", enabled: true, bodyHtml: "<p>Printing services</p>", sections: [] });
  const live = await empty.savePortalDesign(generated, initial.revision, true, "admin", ai.id);
  assert.deepEqual(live.themes?.map(theme => theme.id), [ai.id]);
  assert.equal(live.liveThemeId, ai.id);
  assert.equal(live.published?.website?.pages.find(page => page.id === "services")?.bodyHtml, "<p>Printing services</p>");

  const full = dataModule().api;
  let revision = 0;
  for (let i = 0; i < 19; i++) {
    const result = await full.addPortalTheme(revision, "admin", { templateId: "studio" });
    revision = result.saved.revision;
  }
  await assert.rejects(full.savePortalDesign(generated, revision, false, "admin", ai.id), /up to 20 themes/);
});

test("customer pages retain order, remove hidden destinations and generate scoped route URLs", () => {
  const design = designTools.defaultPortalDesign();
  design.sections.find(s => s.type === "invoice")!.enabled = false;
  design.sections.push({ id: "care", type: "content", title: "Product care", body: "Care information", enabled: true });
  const pages = themeTools.portalPages(design);
  assert.equal(pages[0].id, "home");
  assert.equal(pages.some(page => page.id === "billing"), false);
  assert.equal(pages.at(-1)?.id, "pages/care");
  assert.equal(themeTools.portalPages(design, true).find(page => page.id === "billing")?.enabled, false);
  assert.equal(themeTools.portalPageHref("invoice-id", "home"), "/customer/invoices/invoice-id");
  assert.equal(themeTools.portalPageHref("invoice-id", "pages/care"), "/customer/invoices/invoice-id/pages/care");
});

type Row = { draft: designTools.PortalDesign; published: designTools.PortalDesign | null; revision: number; updated_at: string; published_at: string | null; themes: designTools.PortalSavedTheme[]; live_theme_id: string | null };
function dataModule(requireProductionWebsiteSupport: (design: designTools.PortalDesign) => Promise<void> = async () => {}) {
  let row: Row | null = null;
  const db = { from: () => {
    let mutation: Partial<Row> | null = null;
    let revision: number | undefined;
    const chain = {
      select: () => chain,
      insert: (input: Row) => { mutation = input; return chain; },
      update: (input: Row) => { mutation = input; return chain; },
      eq: (key: string, value: unknown) => { if (key === "revision") revision = value as number; return chain; },
      maybeSingle: async () => {
        if (mutation) {
          if (revision !== undefined && revision !== row?.revision) return { data: null, error: null };
          row = structuredClone({ ...row, ...mutation }) as Row;
        }
        return { data: row ? structuredClone(row) : null, error: null };
      },
    };
    return chain;
  } };
  const deps: Record<string, unknown> = { "server-only": {}, "../supabase/admin": { createSupabaseAdmin: () => db },
    "../supabase/control": { createSupabaseControl: () => { throw new Error("Unexpected external redirect lookup"); } },
    "../portal-domains": {}, "../portal-design": designTools, "../portal-themes": themeTools, "../website-publication": { requireProductionWebsiteSupport },
    "../portal-website-design": { portalWebsiteDesign }, "../website-shared-content": sharedContent, "../website-page-templates": pageTemplates,
    "../website-product-templates": productTemplates };
  const require = createRequire(import.meta.url);
  const exports = {} as typeof import("../lib/data/portal-design.ts");
  const code = ts.transpileModule(readFileSync("lib/data/portal-design.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, crypto, console, require: (name: string) => deps[name] ?? require(name) });
  return { api: exports, row: () => row };
}

test("product layout assignments are independent of theme drafts and stored across theme changes", async () => {
  const { api } = dataModule();
  const view = await api.getPortalDesign("Test website");
  const website = portalWebsiteDesign(view.draft);
  const template = { id: "product-template-detail", name: "Technical product", sections: [] };
  const segment = "~UExB";
  website.productTemplates = [template];
  const draft = await api.savePortalDesign({ ...view.draft, website }, view.revision, false, "admin");
  const assignment = await api.saveWorkspaceWebsiteProductTemplate(segment, template.id, draft.revision, "admin");
  assert.equal(assignment.published, null);
  assert.deepEqual(sharedContent.getWebsiteProductTemplateAssignment(assignment, segment), { templateId: template.id, templates: [{ id: template.id, name: template.name }] });
  const live = await api.savePortalDesign(draft.draft, assignment.revision, true, "admin");
  assert.equal(live.published?.website?.productTemplateAssignments?.[segment], template.id);
  await assert.rejects(api.saveWorkspaceWebsiteProductTemplate(segment, template.id, draft.revision, "admin"), /Reload/);

  const pending = structuredClone(live.draft);
  pending.website!.productTemplates!.push({ id: "product-template-unpublished", name: "Unpublished layout", sections: [] });
  pending.website!.productTemplateAssignments = { [segment]: "product-template-unpublished" };
  const edited = await api.savePortalDesign(pending, live.revision, false, "admin");
  assert.equal(edited.draft.website?.productTemplateAssignments?.[segment], template.id);
  await assert.rejects(api.saveWorkspaceWebsiteProductTemplate(segment, "product-template-unpublished", edited.revision, "admin"), /available product template/);
  const other = await api.addPortalTheme(edited.revision, "admin", { templateId: "studio" });
  const alternate = other.saved.themes!.find(theme => theme.id === other.themeId)!;
  assert.equal(alternate.design.website?.productTemplateAssignments?.[segment], template.id);
  assert.equal(alternate.design.website?.productTemplates, undefined);
  const cleared = await api.saveWorkspaceWebsiteProductTemplate(segment, null, other.saved.revision, "admin");
  assert.equal(cleared.published?.website?.productTemplateAssignments, undefined);
  assert.equal(cleared.themes?.every(theme => !theme.design.website?.productTemplateAssignments), true);
  assert.equal(cleared.draft.website?.productTemplates?.length, 2);
});

test("page assignments use saved theme templates and Pages publication retains the live layout", async () => {
  const { api, row } = dataModule();
  const initial = await api.getPortalDesign("Test website");
  const live = await api.savePortalDesign(initial.draft, initial.revision, true, "admin");
  const website = portalWebsiteDesign(live.draft);
  const template = { id: "page-template-guide", name: "Guide", layout: "wide" as const, sections: [] };
  const editorDraft = await api.savePortalDesign({ ...live.draft, website: { ...website, pageTemplates: [template] } }, live.revision, false, "admin");
  const selection = { ...portalWebsiteDesign(editorDraft.draft), pages: website.pages.map(page => page.id === "about" ? { ...page, templateId: template.id } : page) };
  await assert.rejects(api.saveWorkspaceWebsiteContent(selection, editorDraft.revision, true, "admin", "pages"), /Publish the theme/);
  assert.equal(row()?.revision, editorDraft.revision);
  const assigned = await api.saveWorkspaceWebsiteContent(selection, editorDraft.revision, false, "admin", "pages");
  assert.equal(assigned.draft.website?.pages.find(page => page.id === "about")?.templateId, template.id);
  const templatePublished = await api.savePortalDesign(assigned.draft, assigned.revision, true, "admin");
  const edited = structuredClone(templatePublished.draft);
  edited.website!.pageTemplates![0].layout = "default";
  const newLayoutDraft = await api.savePortalDesign(edited, templatePublished.revision, false, "admin");
  const content = structuredClone(newLayoutDraft.draft.website!);
  content.pages.find(page => page.id === "about")!.bodyHtml = "<p>New content</p>";
  const pagePublished = await api.saveWorkspaceWebsiteContent(content, newLayoutDraft.revision, true, "admin", "pages");
  assert.equal(pagePublished.published?.website?.pageTemplates?.[0].layout, "wide");
  assert.equal(pagePublished.published?.website?.pages.find(page => page.id === "about")?.bodyHtml, "<p>New content</p>");

  content.pages.find(page => page.id === "about")!.templateId = "page-template-unknown";
  await assert.rejects(api.saveWorkspaceWebsiteContent(content, pagePublished.revision, false, "admin", "pages"), /from the active theme/);
  assert.equal(row()?.revision, pagePublished.revision);
});

test("website content saves across themes without publishing layout or other content drafts", async () => {
  const { api } = dataModule();
  const forma = await api.addPortalTheme(0, "admin", { templateId: "forma" });
  const formaDesign = forma.saved.themes!.find(theme => theme.id === forma.themeId)!.design;
  const live = await api.savePortalDesign(formaDesign, forma.saved.revision, true, "admin", forma.themeId);
  const bloom = await api.addPortalTheme(live.revision, "admin", { templateId: "bloom" });
  const appearanceDraft = await api.savePortalDesign({ ...formaDesign, accent: "#002244" }, bloom.saved.revision, false, "admin", forma.themeId);
  const draftWebsite = portalWebsiteDesign(appearanceDraft.draft);
  const blogPosts = [{ id: "announcement", slug: "announcement", title: "Announcement", excerpt: "", body: "Our update.", enabled: true }];
  const blogSaved = await api.saveWorkspaceWebsiteContent({ ...draftWebsite, blogPosts }, appearanceDraft.revision, false, "admin", "blog-posts");
  assert.equal(blogSaved.published?.website?.blogPosts, undefined);
  for (const theme of blogSaved.themes!) assert.deepEqual(theme.design.website?.blogPosts, blogPosts);

  const menus = [{ id: "main", handle: "main", name: "Main menu", items: [{ id: "news", label: "News", link: "blog/announcement", enabled: true }] }];
  const draftWithBlog = portalWebsiteDesign(blogSaved.draft);
  const menuPublished = await api.saveWorkspaceWebsiteContent({ ...draftWithBlog, menus, header: { ...draftWithBlog.header, menuId: "main" } },
    blogSaved.revision, true, "admin", "menu");
  assert.equal(menuPublished.liveThemeId, forma.themeId);
  assert.equal(menuPublished.published?.accent, formaDesign.accent);
  assert.equal(menuPublished.published?.website?.blogPosts, undefined);
  assert.deepEqual(menuPublished.published?.website?.menus, menus);
  for (const theme of menuPublished.themes!) {
    assert.deepEqual(theme.design.website?.menus, menus);
    assert.deepEqual(theme.design.website?.blogPosts, blogPosts);
  }

  const newTheme = await api.addPortalTheme(menuPublished.revision, "admin", { templateId: "ocean" });
  const ocean = newTheme.saved.themes!.find(theme => theme.id === newTheme.themeId)!;
  assert.deepEqual(ocean.design.website?.menus, menus);
  assert.deepEqual(ocean.design.website?.blogPosts, blogPosts);
  assert.notDeepEqual(ocean.design.website?.pages.find(page => page.id === "home")?.sections, menuPublished.published?.website?.pages.find(page => page.id === "home")?.sections);
  await assert.rejects(api.saveWorkspaceWebsiteContent(draftWithBlog, blogSaved.revision, true, "admin", "blog-posts"), /updated/);

  const publishedBlog = await api.saveWorkspaceWebsiteContent(portalWebsiteDesign(newTheme.saved.draft), newTheme.saved.revision, true, "admin", "blog-posts");
  const updatedBlog = await api.saveWorkspaceWebsiteContent({ ...portalWebsiteDesign(publishedBlog.draft), blogPosts: [{ ...blogPosts[0], slug: "our-news" }] },
    publishedBlog.revision, true, "admin", "blog-posts");
  assert.equal(updatedBlog.published?.website?.menus?.[0].items[0].link, "blog/our-news");
  for (const theme of updatedBlog.themes!) assert.equal(theme.design.website?.menus?.[0].items[0].link, "blog/our-news");
  const updatedOcean = updatedBlog.themes!.find(theme => theme.id === ocean.id)!;
  const switched = await api.savePortalDesign(updatedOcean.design, updatedBlog.revision, true, "admin", updatedOcean.id);
  assert.equal(switched.liveThemeId, updatedOcean.id);
  assert.equal(switched.published?.website?.blogPosts?.[0].slug, "our-news");
  assert.equal(switched.published?.website?.menus?.[0].items[0].link, "blog/our-news");
});

test("a page handle change preserves theme layouts and updates links in drafts and the published website", async () => {
  const { api } = dataModule();
  const added = await api.addPortalTheme(0, "admin", { templateId: "forma" });
  const active = added.saved.themes!.find(theme => theme.id === added.themeId)!;
  const initial = structuredClone(active.design);
  initial.website!.pages.find(page => page.id === "home")!.sections[0].buttonPage = "pages/about";
  initial.website!.pages.find(page => page.id === "about")!.sections[0].title = "Published layout";
  const live = await api.savePortalDesign(initial, added.saved.revision, true, "admin", active.id);
  initial.website!.pages.find(page => page.id === "about")!.sections[0].title = "Unpublished layout";
  const withLayoutDraft = await api.savePortalDesign(initial, live.revision, false, "admin", active.id);
  const draftWebsite = structuredClone(portalWebsiteDesign(withLayoutDraft.draft));
  const about = draftWebsite.pages.find(page => page.id === "about")!;
  about.id = "our-company";
  about.title = "Our company";
  const renamed = await api.saveWorkspaceWebsiteContent(draftWebsite, withLayoutDraft.revision, false, "admin", "pages", undefined, { from: "about", to: "our-company" });
  for (const theme of renamed.themes!) {
    assert.equal(theme.design.website?.pages.find(page => page.id === "our-company")?.title, "Our company");
    assert.ok(!theme.design.website?.pages.some(page => page.id === "about"));
  }
  assert.equal(renamed.draft.website?.pages.find(page => page.id === "our-company")?.sections[0].title, "Unpublished layout");
  assert.equal(renamed.draft.website?.pages.find(page => page.id === "home")?.sections[0].buttonPage, "pages/our-company");
  assert.equal(renamed.published?.website?.pages.find(page => page.id === "about")?.sections[0].title, "Published layout");

  const published = await api.saveWorkspaceWebsiteContent(portalWebsiteDesign(renamed.draft), renamed.revision, true, "admin", "pages");
  assert.equal(published.published?.website?.pages.find(page => page.id === "our-company")?.sections[0].title, "Published layout");
  assert.equal(published.published?.website?.pages.find(page => page.id === "home")?.sections[0].buttonPage, "pages/our-company");
});

test("publishing successive page renames only moves each existing link once", () => {
  const published = portalWebsiteDesign(designTools.defaultPortalDesign());
  const home = published.pages[0];
  home.sections[0].buttonPage = "pages/about";
  home.sections[1].buttonPage = "pages/contact";
  const draft = {
    ...published,
    pages: published.pages.map(page => page.id === "about" ? { ...page, id: "contact", contentId: "about" }
      : page.id === "contact" ? { ...page, id: "reach-us", contentId: "contact" } : page),
  };

  const updated = sharedContent.mergeWebsiteContent(published, draft, ["pages"]);
  assert.equal(updated.pages[0].sections[0].buttonPage, "pages/contact");
  assert.equal(updated.pages[0].sections[1].buttonPage, "pages/reach-us");
});

test("an unpublished image saves as a draft while an incompatible live deployment blocks publishing", async () => {
  let productionReady = false;
  const checked: designTools.PortalDesign[] = [];
  const { api, row } = dataModule(async design => {
    checked.push(design);
    if (!productionReady) throw new Error("Production does not support the design yet.");
  });
  const added = await api.addPortalTheme(0, "admin", { templateId: "studio" });
  const theme = added.saved.themes!.find(item => item.id === added.themeId)!;
  const design = { ...theme.design, website: portalWebsiteDesign(theme.design) };
  design.website.pages[0].sections[0].imageUrl = websiteImagePath("29ff5b92-60b9-46c6-918c-8d05daa4299f", "843265ed-1c73-4be0-9f87-a47554e087ef");

  const draft = await api.savePortalDesign(design, added.saved.revision, false, "admin", theme.id);
  assert.deepEqual(checked, []);
  const savedRow = row();
  await assert.rejects(api.savePortalDesign(design, draft.revision, true, "admin", theme.id), /Production does not support/);
  assert.deepEqual(row(), savedRow);
  assert.deepEqual(checked, [design]);

  productionReady = true;
  const live = await api.savePortalDesign(design, draft.revision, true, "admin", theme.id);
  assert.deepEqual(live.published, design);
});

test("themes save independently, publishing selects one snapshot, and draft edits leave live data unchanged", async () => {
  const { api } = dataModule();
  const first = await api.addPortalTheme(0, "admin", { templateId: "studio" });
  assert.equal(first.saved.themes?.length, 2);
  assert.equal(first.saved.published, null);
  const second = await api.addPortalTheme(first.saved.revision, "admin", { templateId: "bloom" });
  const studio = second.saved.themes!.find(theme => theme.id === first.themeId)!;
  const live = await api.savePortalDesign(studio.design, second.saved.revision, true, "admin", studio.id, "Studio live");
  assert.equal(live.liveThemeId, studio.id);
  const edited = { ...studio.design, heading: "An unpublished change" };
  const saved = await api.savePortalDesign(edited, live.revision, false, "admin", studio.id, "Studio live");
  assert.notEqual(saved.published?.heading, "An unpublished change");
  assert.equal((await api.getPublishedPortalDesign()).heading, studio.design.heading);
  const bloom = saved.themes!.find(theme => theme.id === second.themeId)!;
  assert.equal(bloom.design.theme, "soft");
  assert.equal(bloom.design.heading, second.saved.themes!.find(theme => theme.id === second.themeId)!.design.heading);
  const published = await api.savePortalDesign(bloom.design, saved.revision, true, "admin", bloom.id);
  assert.equal(published.liveThemeId, bloom.id); assert.equal(published.published?.theme, "soft");
  await assert.rejects(api.savePortalDesign(edited, live.revision, true, "admin", studio.id), /Someone else updated/);
});

test("duplicating a theme creates an independent draft and missing theme IDs cannot be edited", async () => {
  const { api } = dataModule();
  const first = await api.addPortalTheme(0, "admin", { templateId: "forma" });
  const copy = await api.addPortalTheme(first.saved.revision, "admin", { sourceId: first.themeId });
  assert.notEqual(copy.themeId, first.themeId);
  assert.equal(copy.saved.themes!.find(theme => theme.id === copy.themeId)?.name, "Forma copy");
  const source = copy.saved.themes!.find(theme => theme.id === first.themeId)!;
  const edited = await api.savePortalDesign({ ...source.design, heading: "Changed copy" }, copy.saved.revision, false, "admin", copy.themeId);
  assert.equal(edited.themes!.find(theme => theme.id === first.themeId)?.design.heading, source.design.heading);
  await assert.rejects(api.savePortalDesign(source.design, edited.revision, false, "admin", "missing"), /no longer/);
});

test("website pages, menu links and posts persist in the same draft and published snapshots", async () => {
  const { api } = dataModule();
  const added = await api.addPortalTheme(0, "admin", { templateId: "studio" });
  const theme = added.saved.themes!.find(item => item.id === added.themeId)!;
  const website = portalWebsiteDesign(theme.design);
  website.pages[0].sections[0].title = "Our business homepage";
  website.navigation = [{ id: "news", label: "Our news", link: "blog/our-news", enabled: true }];
  website.blogPosts = [{ id: "our-news", slug: "our-news", title: "Our news", excerpt: "Business updates", body: "Latest news", enabled: true }];
  const draft = await api.savePortalDesign({ ...theme.design, website }, added.saved.revision, false, "admin", theme.id);
  assert.deepEqual(draft.themes!.find(item => item.id === theme.id)?.design.website, website);
  assert.equal((await api.getPublishedPortalDesign()).website, undefined);
  const live = await api.savePortalDesign({ ...theme.design, website }, draft.revision, true, "admin", theme.id);
  assert.deepEqual((await api.getPublishedPortalDesign()).website, website);
  const nextWebsite = structuredClone(website);
  nextWebsite.pages[0].sections[0].title = "Unpublished homepage";
  nextWebsite.navigation![0].label = "Draft menu label";
  nextWebsite.blogPosts![0].body = "Draft news";
  await api.savePortalDesign({ ...theme.design, website: nextWebsite }, live.revision, false, "admin", theme.id);
  assert.deepEqual((await api.getPublishedPortalDesign()).website, website);
});

test("nested element settings survive saving and publication while later drafts stay private", async () => {
  const { api } = dataModule();
  const added = await api.addPortalTheme(0, "admin", { templateId: "studio" });
  const theme = added.saved.themes!.find(item => item.id === added.themeId)!;
  const website = portalWebsiteDesign(theme.design);
  website.pages[0].sections[0].blocks = websiteSectionBlocks(website.pages[0].sections[0], { brandName: theme.design.brandName, supportEmail: "", pages: website.pages, pageId: "home" });
  website.pages[0].sections[0].blocks.push({ ...createWebsiteBlock("group", "group"), style: { columns: 2, padding: 20 }, children: [{ ...createWebsiteBlock("heading", "child"), text: "Published nested heading", style: { fontSize: 42, color: "#123456" } }] });
  const live = await api.savePortalDesign({ ...theme.design, website }, added.saved.revision, true, "admin", theme.id);
  const stored = await api.getPublishedPortalDesign();
  assert.equal(stored.website?.pages[0].sections[0].blocks?.at(-1)?.children?.[0].text, "Published nested heading");
  assert.equal(stored.website?.pages[0].sections[0].blocks?.at(-1)?.children?.[0].style?.fontSize, 42);
  const next = structuredClone(website);
  next.pages[0].sections[0].blocks!.at(-1)!.children![0].text = "Unpublished nested heading";
  await api.savePortalDesign({ ...theme.design, website: next }, live.revision, false, "admin", theme.id);
  assert.equal((await api.getPublishedPortalDesign()).website?.pages[0].sections[0].blocks?.at(-1)?.children?.[0].text, "Published nested heading");
});
