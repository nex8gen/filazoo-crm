import "server-only";
import { createSupabaseAdmin } from "../supabase/admin";
import { createSupabaseControl } from "../supabase/control";
import { defaultPortalDesign, portalDesignSchema, type PortalDesign, type PortalDesignView, type PortalWebsite } from "../portal-design";
import { isPlatformHost, portalRequestHost } from "../portal-domains";
import { requireProductionWebsiteSupport } from "../website-publication";
import { createPortalTemplate, portalLibraryThemes, portalThemeListSchema, portalThemeNameSchema, livePortalThemeId, portalTemplates, websiteAiTheme, websiteAiThemeId } from "../portal-themes";
import { portalWebsiteDesign } from "../portal-website-design";
import { identifyWebsitePages, withWebsiteContent, workspaceWebsiteTheme, type WebsitePageRename, type WebsiteSharedSection } from "../website-shared-content";
import { validateWebsitePageTemplateAssignments } from "../website-page-templates";
import { websiteProductTemplateDefinition } from "../website-product-templates";

const fields = "draft,published,revision,updated_at,published_at,themes,live_theme_id";
type SavedRow = { draft: unknown; published: unknown; revision: number; updated_at: string; published_at: string | null; themes: unknown; live_theme_id: string | null };
function viewOf(data: SavedRow | null, brandName?: string): PortalDesignView {
  const view = {
    draft: data ? portalDesignSchema.parse(data.draft) : defaultPortalDesign(brandName),
    published: data?.published ? portalDesignSchema.parse(data.published) : null,
    revision: data?.revision ?? 0, updatedAt: data?.updated_at ?? null, publishedAt: data?.published_at ?? null,
    themes: data?.themes ? portalThemeListSchema.parse(data.themes) : [], liveThemeId: data?.live_theme_id ?? null,
  };
  if (view.themes.length < 2) return view;
  const source = workspaceWebsiteTheme(view);
  const website = portalWebsiteDesign(source.design);
  return {
    ...view,
    draft: withWebsiteContent(view.draft, website),
    themes: view.themes.map(theme => theme.id === source.id ? theme : { ...theme, design: withWebsiteContent(theme.design, website) }),
  };
}
export async function getPortalDesign(brandName?: string): Promise<PortalDesignView> {
  const { data, error } = await createSupabaseAdmin().from("workspace_portal_designs").select(fields).eq("singleton", true).maybeSingle();
  if (error) throw new Error("Unable to load your theme library. Check that the portal theme library migration is installed.");
  return viewOf(data, brandName);
}
export async function findPublishedPortalDesign() {
  const { data, error } = await createSupabaseAdmin().from("workspace_portal_designs").select("published").eq("singleton", true).maybeSingle();
  if (error) throw new Error("Unable to verify the published customer portal.");
  return data?.published ? portalDesignSchema.parse(data.published) : null;
}
export async function getPublishedPortalDesign() {
  return (await findPublishedPortalDesign()) ?? defaultPortalDesign();
}
async function persistPortal(view: PortalDesignView, revision: number, userId: string) {
  const db = createSupabaseAdmin();
  const row = { draft: portalDesignSchema.parse(view.draft), published: view.published, revision: revision + 1, updated_at: new Date().toISOString(), updated_by: userId,
    themes: portalThemeListSchema.parse(view.themes), live_theme_id: view.liveThemeId ?? null, published_at: view.publishedAt };
  const query = revision === 0
    ? db.from("workspace_portal_designs").insert({ singleton: true, ...row })
    : db.from("workspace_portal_designs").update(row).eq("singleton", true).eq("revision", revision);
  const { data, error } = await query.select(fields).maybeSingle();
  if (error?.code === "23505" || (!error && !data)) throw new Error("Someone else updated this theme library. Reload before saving again.");
  if (error || !data) throw new Error("Unable to save this theme. Your changes have not been applied.");
  return viewOf(data);
}

async function validateExternalWebsiteRedirects(design: PortalDesign) {
  const hosts = new Set<string>();
  for (const { destination } of design.website?.redirects ?? []) {
    if (!destination.startsWith("/")) hosts.add(portalRequestHost(new URL(destination).host));
  }
  if (!hosts.size) return;
  const message = "Use a website path for redirects within the website. Choose an external HTTPS URL for other websites.";
  if ([...hosts].some(host => isPlatformHost(host))) throw new Error(message);
  const { data, error } = await createSupabaseControl().from("workspace_portal_domains").select("hostname").in("hostname", [...hosts]).limit(1);
  if (error) throw new Error("Unable to verify redirect destinations. Please try again.");
  if (data.length) throw new Error(message);
}
export async function savePortalDesign(design: PortalDesign, revision: number, publish: boolean, userId: string, themeId = "current", themeName?: string): Promise<PortalDesignView> {
  const view = await getPortalDesign();
  if (view.revision !== revision) throw new Error("Someone else updated this theme library. Reload before saving again.");
  const themes = portalLibraryThemes(view);
  const selected = themes.find(theme => theme.id === themeId);
  const liveId = livePortalThemeId(view);
  const newAiTheme = !selected && themeId === websiteAiThemeId && !liveId ? websiteAiTheme(view) : undefined;
  if (!selected && !newAiTheme) throw new Error("This theme is no longer in your library.");
  if (newAiTheme && themes.length >= 20) throw new Error("Your library supports up to 20 themes.");
  const website = portalWebsiteDesign(workspaceWebsiteTheme(view).design);
  const submittedWebsite = design.website || website.productTemplateAssignments ? { ...portalWebsiteDesign(design) } : undefined;
  if (submittedWebsite) {
    if (website.productTemplateAssignments) submittedWebsite.productTemplateAssignments = website.productTemplateAssignments;
    else delete submittedWebsite.productTemplateAssignments;
  }
  const parsed = portalDesignSchema.parse(submittedWebsite ? { ...design, website: identifyWebsitePages(submittedWebsite, website) } : design);
  const content = portalWebsiteDesign(parsed);
  validateWebsitePageTemplateAssignments(content.pages, content, "Choose a page template from this theme.", website.pages);
  if (publish || JSON.stringify(parsed.website?.redirects) !== JSON.stringify(selected?.design.website?.redirects)) await validateExternalWebsiteRedirects(parsed);
  if (publish) await requireProductionWebsiteSupport(parsed);
  const now = new Date().toISOString();
  const updatedTheme = { id: themeId, name: portalThemeNameSchema.parse(themeName ?? selected?.name ?? newAiTheme?.name), design: parsed, updatedAt: now };
  const existing = newAiTheme && view.revision === 0 ? [] : themes;
  const nextThemes = existing.map(theme => theme.id === themeId ? updatedTheme : { ...theme, design: withWebsiteContent(theme.design, content) });
  if (newAiTheme) nextThemes.push(updatedTheme);
  const saved = await persistPortal({ ...view, draft: parsed, themes: nextThemes,
    published: publish ? parsed : view.published, publishedAt: publish ? now : view.publishedAt, liveThemeId: publish ? themeId : liveId }, revision, userId);
  return { ...saved, draft: parsed };
}

export async function saveWorkspaceWebsiteProductTemplate(
  segment: string, templateId: string | null, revision: number, userId: string, brandName?: string,
): Promise<PortalDesignView> {
  const view = await getPortalDesign(brandName);
  if (view.revision !== revision) throw new Error("The website was updated. Reload before saving again.");
  const theme = workspaceWebsiteTheme(view);
  const site = portalWebsiteDesign(theme.design);
  const assignableSite = view.published ? portalWebsiteDesign(view.published) : site;
  if (templateId && !websiteProductTemplateDefinition(assignableSite, templateId)) throw new Error("Choose an available product template.");
  if ((assignableSite.productTemplateAssignments?.[segment] ?? null) === templateId) return view;

  function assignmentContent(website: PortalWebsite): PortalWebsite {
    const assignments = { ...website.productTemplateAssignments };
    if (templateId) assignments[segment] = templateId;
    else delete assignments[segment];
    return { ...website, productTemplateAssignments: Object.keys(assignments).length ? assignments : undefined };
  }
  const content = assignmentContent(site);
  const applyAssignment = (design: PortalDesign) => withWebsiteContent(design, content, ["product-template-assignments"]);
  const now = new Date().toISOString();
  const draft = applyAssignment(view.draft);
  const published = view.published && portalDesignSchema.parse(withWebsiteContent(view.published, assignmentContent(assignableSite), ["product-template-assignments"]));
  if (published) await requireProductionWebsiteSupport(published);
  const themes = portalLibraryThemes(view).map(item => {
    const design = applyAssignment(item.design);
    return design === item.design ? item : { ...item, design, updatedAt: now };
  });
  return persistPortal({ ...view, draft, themes, published, publishedAt: published ? now : view.publishedAt }, revision, userId);
}

export async function saveWorkspaceWebsiteContent(
  website: PortalWebsite, revision: number, publish: boolean, userId: string,
  section: WebsiteSharedSection, brandName?: string, pageRename?: WebsitePageRename,
): Promise<PortalDesignView> {
  const view = await getPortalDesign(brandName);
  if (view.revision !== revision) throw new Error("The website was updated. Reload before saving again.");
  const theme = workspaceWebsiteTheme(view);
  const themeWebsite = portalWebsiteDesign(theme.design);
  const content = section === "pages" ? identifyWebsitePages(website, themeWebsite, pageRename) : website;
  if (section === "pages") {
    validateWebsitePageTemplateAssignments(content.pages, themeWebsite, "Choose a page template from the active theme.");
    if (publish && view.published) {
      validateWebsitePageTemplateAssignments(content.pages, portalWebsiteDesign(view.published), "Publish the theme before publishing a page with this template.");
    }
  }
  const sections = [section];
  const draft = withWebsiteContent(theme.design, content, sections);
  if (section === "redirects") await validateExternalWebsiteRedirects(draft);
  const now = new Date().toISOString();
  const published = publish ? portalDesignSchema.parse(withWebsiteContent(view.published ?? theme.design, content, sections)) : view.published;
  if (publish && published) {
    if (section !== "redirects") await validateExternalWebsiteRedirects(published);
    await requireProductionWebsiteSupport(published);
  }
  const themes = portalLibraryThemes(view).map(item => {
    const design = item.id === theme.id ? draft : withWebsiteContent(item.design, content, sections);
    return { ...item, design, updatedAt: design === item.design ? item.updatedAt : now };
  });
  return persistPortal({ ...view, draft, themes, published,
    liveThemeId: publish ? livePortalThemeId(view) ?? theme.id : livePortalThemeId(view),
    publishedAt: publish ? now : view.publishedAt,
  }, revision, userId);
}

export async function addPortalTheme(revision: number, userId: string, input: { templateId?: string; sourceId?: string }, brandName?: string) {
  const view = await getPortalDesign(brandName);
  if (view.revision !== revision) throw new Error("Someone else updated this theme library. Reload before adding a theme.");
  const themes = portalLibraryThemes(view);
  if (themes.length >= 20) throw new Error("Your library supports up to 20 themes.");
  const source = input.sourceId ? themes.find(theme => theme.id === input.sourceId) : null;
  if (input.sourceId && !source) throw new Error("The original theme could not be found.");
  const template = portalTemplates.find(item => item.id === input.templateId);
  const design = source?.design ?? withWebsiteContent(createPortalTemplate(input.templateId ?? "", view.draft.brandName),
    portalWebsiteDesign(workspaceWebsiteTheme(view).design));
  const id = crypto.randomUUID();
  const theme = { id, name: source ? `${source.name.slice(0, 70)} copy` : template!.name, design, updatedAt: new Date().toISOString() };
  const saved = await persistPortal({ ...view, themes: [...themes, theme], liveThemeId: livePortalThemeId(view) }, revision, userId);
  return { saved, themeId: id };
}

/** Library operations share the same revision check and atomic compare-and-swap as the editor. */
export async function managePortalTheme(revision: number, userId: string, input: { themeId: string; action: "rename"; name: string } | { themeId: string; action: "remove" | "restore" }) {
  const view = await getPortalDesign();
  if (view.revision !== revision) throw new Error("Someone else updated this theme library. Reload before saving again.");
  const themes = portalLibraryThemes(view);
  const selected = themes.find(theme => theme.id === input.themeId);
  if (!selected) throw new Error("This theme is no longer in your library.");
  const liveId = livePortalThemeId(view);
  if (input.action === "remove") {
    if (liveId === selected.id) throw new Error("Publish another theme before removing your live theme.");
    if (themes.length === 1) throw new Error("Keep at least one theme in your library.");
    const remaining = themes.filter(theme => theme.id !== selected.id);
    // The legacy draft must not retain the content of a removed theme.
    const draft = JSON.stringify(view.draft) === JSON.stringify(selected.design) ? remaining[0].design : view.draft;
    return persistPortal({ ...view, draft, themes: remaining, liveThemeId: liveId }, revision, userId);
  }
  if (input.action === "restore" && (selected.id !== liveId || !view.published)) throw new Error("Only the live theme can be restored to its published version.");
  const changed = input.action === "rename"
    ? { ...selected, name: portalThemeNameSchema.parse(input.name) }
    : { ...selected, design: withWebsiteContent(view.published!, portalWebsiteDesign(selected.design)) };
  return persistPortal({ ...view, draft: input.action === "restore" ? changed.design : view.draft,
    themes: themes.map(theme => theme.id === selected.id ? { ...changed, updatedAt: new Date().toISOString() } : theme), liveThemeId: liveId }, revision, userId);
}
