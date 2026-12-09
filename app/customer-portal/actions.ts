"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireWorkspaceMember } from "@/lib/auth";
import { requireWorkspaceFeature } from "@/lib/billing/feature-access";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { portalDesignSchema, portalWebsiteBlogSlugSchema, portalWebsiteSchema, websiteProductTemplateIdSchema } from "@/lib/portal-design";
import { addPortalTheme, getPortalDesign, managePortalTheme, savePortalDesign, saveWorkspaceWebsiteContent, saveWorkspaceWebsiteProductTemplate } from "@/lib/data/portal-design";
import { hasWebsiteCatalogProduct, readWebsiteCatalog, websiteProductSegment } from "@/lib/data/website-catalog";
import { portalLibraryThemes, portalThemeIdSchema, portalThemeNameSchema } from "@/lib/portal-themes";
import { websiteCatalogSearchLimit } from "@/lib/website-catalog";
import { websiteSharedSections } from "@/lib/website-shared-content";

async function requireWebsiteAdmin() {
  const viewer = await requireWorkspaceMember(["admin"]);
  await requireWorkspaceFeature(viewer.workspaceId, "website");
  return viewer;
}

export async function previewWebsiteCatalog(page: number, query?: string, skuOnly?: boolean) {
  const viewer = await requireWorkspaceMember();
  await requireWorkspaceFeature(viewer.workspaceId, "website");
  const request = z.object({ page: z.number().int().min(1).max(100_000), query: z.string().max(websiteCatalogSearchLimit).optional(), skuOnly: z.boolean().optional() })
    .safeParse({ page, query, ...(skuOnly !== undefined ? { skuOnly } : {}) });
  if (!request.success) return { error: "Choose a valid catalog page." };
  try {
    const catalog = await withWorkspaceViewer(viewer, () => readWebsiteCatalog(viewer.workspaceId, { preview: true, ...request.data }));
    return { catalog };
  } catch {
    return { error: "Unable to load website products. Try again." };
  }
}

export async function updatePortalDesign(input: unknown) {
  const viewer = await requireWebsiteAdmin();
  const parsed = z.object({ design: portalDesignSchema, revision: z.number().int().min(0), publish: z.boolean(), themeId: portalThemeIdSchema.default("current"), themeName: portalThemeNameSchema.optional() }).strict().safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your portal settings." };
  try {
    const saved = await withWorkspaceViewer(viewer, () => savePortalDesign(parsed.data.design, parsed.data.revision, parsed.data.publish, viewer.id, parsed.data.themeId, parsed.data.themeName));
    revalidatePath("/customer-portal", "layout");
    return { saved };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to save your portal." }; }
}

export async function updateWebsiteContent(input: unknown) {
  const viewer = await requireWebsiteAdmin();
  const parsed = z.object({
    website: portalWebsiteSchema,
    revision: z.number().int().min(0),
    publish: z.boolean(),
    section: z.enum(websiteSharedSections),
    pageRename: z.object({ from: portalThemeIdSchema, to: portalWebsiteBlogSlugSchema }).strict().optional(),
  }).strict().refine(value => !value.pageRename || value.section === "pages", "Only pages can change address.").safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your website content." };
  const { website, revision, publish, section, pageRename } = parsed.data;
  try {
    const saved = await withWorkspaceViewer(viewer, () => saveWorkspaceWebsiteContent(website, revision, publish, viewer.id, section, viewer.workspaceName, pageRename));
    revalidatePath("/customer-portal", "layout");
    return { saved };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to save your website content." }; }
}

export async function updateWebsiteProductTemplate(input: unknown) {
  const viewer = await requireWebsiteAdmin();
  const request = z.object({ sku: z.string().min(1).max(200), templateId: websiteProductTemplateIdSchema.nullable(), revision: z.number().int().min(0) }).strict().safeParse(input);
  if (!request.success) return { error: "Choose a valid product and template." };
  const { sku, templateId, revision } = request.data;
  const segment = websiteProductSegment(sku);
  if (!segment) return { error: "Choose a valid product and template." };
  try {
    const saved = await withWorkspaceViewer(viewer, async () => {
      if (!await hasWebsiteCatalogProduct(viewer.workspaceId, sku)) throw new Error("This product is unavailable on the website.");
      return saveWorkspaceWebsiteProductTemplate(segment, templateId, revision, viewer.id, viewer.workspaceName);
    });
    revalidatePath("/products/[sku]", "page");
    revalidatePath("/customer-portal", "layout");
    return { saved };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to save the product template." }; }
}

export async function createPortalTheme(input: unknown) {
  const viewer = await requireWebsiteAdmin();
  const parsed = z.object({ revision: z.number().int().min(0), templateId: z.string().max(40).optional(), sourceId: portalThemeIdSchema.optional() }).strict()
    .refine(value => Boolean(value.templateId) !== Boolean(value.sourceId), "Choose a template or an existing theme.").safeParse(input);
  if (!parsed.success) return { error: "Choose a template or an existing theme." };
  try {
    const result = await withWorkspaceViewer(viewer, () => addPortalTheme(parsed.data.revision, viewer.id, parsed.data, viewer.workspaceName));
    revalidatePath("/customer-portal", "layout");
    return result;
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to add this theme." }; }
}

export async function publishPortalTheme(input: unknown) {
  const viewer = await requireWebsiteAdmin();
  const parsed = z.object({ themeId: portalThemeIdSchema, revision: z.number().int().min(0) }).strict().safeParse(input);
  if (!parsed.success) return { error: "Choose a theme from your library." };
  try {
    const saved = await withWorkspaceViewer(viewer, async () => {
      const view = await getPortalDesign();
      const theme = portalLibraryThemes(view).find(item => item.id === parsed.data.themeId);
      if (!theme) throw new Error("This theme is no longer in your library.");
      return savePortalDesign(theme.design, parsed.data.revision, true, viewer.id, theme.id, theme.name);
    });
    revalidatePath("/customer-portal", "layout");
    return { saved };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to publish this theme." }; }
}

export async function changePortalTheme(input: unknown) {
  const viewer = await requireWebsiteAdmin();
  const common = { themeId: portalThemeIdSchema, revision: z.number().int().min(0) };
  const parsed = z.discriminatedUnion("action", [
    z.object({ ...common, action: z.literal("rename"), name: portalThemeNameSchema }).strict(),
    z.object({ ...common, action: z.literal("remove") }).strict(),
    z.object({ ...common, action: z.literal("restore") }).strict(),
  ]).safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your theme settings." };
  try {
    const saved = await withWorkspaceViewer(viewer, () => managePortalTheme(parsed.data.revision, viewer.id, parsed.data));
    revalidatePath("/customer-portal", "layout");
    return { saved };
  } catch (error) { return { error: error instanceof Error ? error.message : "Unable to update this theme." }; }
}
