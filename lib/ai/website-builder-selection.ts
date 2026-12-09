import { z } from "zod";
import {
  portalDesignSchema, portalWebsiteBlockSchema, portalWebsiteSchema, portalWebsiteSectionSchema,
  type PortalDesign, type PortalWebsite, type PortalWebsiteSection,
} from "../portal-design.ts";
import { portalThemeIdSchema } from "../portal-themes.ts";
import { changeWebsiteBlock, updateWebsiteSectionContent, websiteBlockAt, websiteBlockPath, websiteSectionBlocks } from "../portal-website-blocks.ts";
import { portalWebsiteDesign } from "../portal-website-design.ts";
import { websitePageTemplate } from "../website-page-templates.ts";

const header = portalWebsiteSchema.shape.header.unwrap();
const footer = portalWebsiteSchema.shape.footer.unwrap();
const globalPatches = {
  announcement: z.strictObject({ text: z.string().trim().max(300).optional() }),
  header,
  "header/brand": header.pick({ brandName: true, logoUrl: true, logoWidth: true, showBrand: true, showLogo: true }),
  "header/navigation": header.pick({ navigation: true, showNavigation: true }),
  "header/account": header.pick({ accountLabel: true, showAccount: true, showSignIn: true, showSignUp: true }),
  footer,
  "footer/content": footer.pick({ brandName: true, text: true, showBrand: true }),
  "footer/contact": footer.pick({ supportEmail: true, showEmail: true }),
  "footer/navigation": footer.pick({ navigation: true, showNavigation: true }),
};

const locatedSection = { pageId: portalThemeIdSchema, sectionId: portalThemeIdSchema };
export const websiteAiSelectionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("section"), ...locatedSection }),
  z.strictObject({ kind: z.literal("block"), ...locatedSection, blockId: portalThemeIdSchema }),
  z.strictObject({ kind: z.literal("global"), id: z.enum(Object.keys(globalPatches) as (keyof typeof globalPatches)[]) }),
]);
export type WebsiteAiSelection = z.infer<typeof websiteAiSelectionSchema>;

const sectionPatch = z.strictObject(portalWebsiteSectionSchema.shape).omit({ id: true }).partial()
  .extend({ remove: z.literal(true).optional() });
const blockPatch = portalWebsiteBlockSchema.omit({ id: true, binding: true, sourcePageId: true, contentOverride: true }).partial()
  .extend({ remove: z.literal(true).optional() });

function patchSchema(selection: WebsiteAiSelection) {
  if (selection.kind === "section") return sectionPatch;
  if (selection.kind === "block") return blockPatch;
  return globalPatches[selection.id];
}

export function selectedWebsitePatchGuide(selection: WebsiteAiSelection) {
  return JSON.stringify(z.toJSONSchema(patchSchema(selection), { target: "draft-7", reused: "ref" }));
}

export function websiteAiEditablePage(website: PortalWebsite, pageId: string) {
  const page = website.pages.find(item => item.id === pageId);
  return page && !websitePageTemplate(website, page.templateId) ? page : undefined;
}

function locateSelection(design: PortalDesign, selection: Exclude<WebsiteAiSelection, { kind: "global" }>) {
  const website = portalWebsiteDesign(design);
  const page = websiteAiEditablePage(website, selection.pageId);
  const section = page?.sections.find(item => item.id === selection.sectionId);
  if (!page || !section) return;
  const displayedBlocks = websiteSectionBlocks(section, {
    brandName: design.brandName, supportEmail: design.supportEmail, pages: website.pages, pageId: page.id,
  });
  if (selection.kind === "section") return { website, page, section, displayedBlocks };
  const blocks = section.blocks ?? displayedBlocks;
  const path = websiteBlockPath(blocks, selection.blockId);
  const block = path && websiteBlockAt(displayedBlocks, path);
  if (path && block) return { website, page, section, displayedBlocks, blocks, path, block };
}

export function websiteAiSelectionExists(design: PortalDesign, selection: WebsiteAiSelection) {
  return selection.kind === "global" || Boolean(locateSelection(design, selection));
}

function globalSelectionContext(design: PortalDesign, website: PortalWebsite, selection: Extract<WebsiteAiSelection, { kind: "global" }>) {
  if (selection.id === "announcement") return { text: website.announcement ?? design.announcement };
  const navigation = website.navigation ?? website.pages.filter(page => page.enabled).map(page => ({
    id: page.id, label: page.id === "home" ? "Home" : page.title,
    link: page.id === "home" ? "home" : `pages/${page.id}`, enabled: true,
  }));
  const headerSelected = selection.id === "header" || selection.id.startsWith("header/");
  const current: Record<string, unknown> = headerSelected ? {
    brandName: design.brandName, logoUrl: design.logoUrl, navigation, ...website.header,
  } : { brandName: design.brandName, text: design.footer, supportEmail: design.supportEmail, navigation, ...website.footer };
  return Object.fromEntries(Object.keys(globalPatches[selection.id].shape).map(key => [key, current[key]]));
}

export function websiteAiSelectionContext(design: PortalDesign, selection: WebsiteAiSelection) {
  const website = portalWebsiteDesign(design);
  const destinations = website.pages.filter(page => page.enabled).map(({ id, title }) => ({ id, title }));
  if (selection.kind === "global") return { ...selection, destinations, current: globalSelectionContext(design, website, selection) };
  const target = locateSelection(design, selection);
  if (!target) throw new Error("The selected website item is no longer available.");
  return {
    ...selection, destinations,
    current: selection.kind === "section" ? { ...target.section, blocks: target.displayedBlocks } : target.block,
  };
}

function sectionChange(target: NonNullable<ReturnType<typeof locateSelection>>, apply: (section: PortalWebsiteSection) => PortalWebsiteSection | null) {
  return {
    ...target.website,
    pages: target.website.pages.map(page => page.id === target.page.id ? {
      ...page,
      sections: page.sections.flatMap(section => {
        if (section.id !== target.section.id) return [section];
        const next = apply(section);
        return next ? [next] : [];
      }),
    } : page),
  };
}

function applyGlobalPatch(design: PortalDesign, selection: Extract<WebsiteAiSelection, { kind: "global" }>, input: unknown) {
  const website = portalWebsiteDesign(design);
  if (selection.id === "announcement") {
    const { text } = globalPatches.announcement.parse(input);
    if (text !== undefined && text !== (website.announcement ?? design.announcement)) return { ...website, announcement: text };
    return;
  }
  const patch = globalPatches[selection.id].parse(input);
  if (!Object.keys(patch).length) return;
  if (selection.id === "header" || selection.id.startsWith("header/")) return { ...website, header: { ...website.header, ...patch } };
  return { ...website, footer: { ...website.footer, ...patch } };
}

export function applySelectedWebsitePatch(design: PortalDesign, selection: WebsiteAiSelection, input: unknown): PortalDesign {
  const website = updateSelection();
  if (!website) return design;
  return portalDesignSchema.parse({ ...design, website });

  function updateSelection(): PortalWebsite | undefined {
    if (selection.kind === "global") return applyGlobalPatch(design, selection, input);

    const target = locateSelection(design, selection);
    if (!target) throw new Error("The selected website item is no longer available.");
    if (selection.kind === "section") {
      const { remove, ...patch } = sectionPatch.parse(input);
      if (!remove && !Object.keys(patch).length) return;
      return sectionChange(target, section => remove ? null : updateWebsiteSectionContent(section, {
        ...patch, ...(patch.style && { style: { ...section.style, ...patch.style } }),
      }));
    }

    const { path, block, blocks } = target;
    if (!path || !block || !blocks) throw new Error("The selected website component is no longer available.");
    const { remove, ...patch } = blockPatch.parse(input);
    if (!remove && !Object.keys(patch).length) return;
    const override = ["eyebrow", "email", "page-title", "page-link"].includes(block.binding ?? "")
      && (patch.text !== undefined || patch.link !== undefined);
    return sectionChange(target, section => ({
      ...section,
      blocks: changeWebsiteBlock(blocks, path, original => remove ? null : ({
        ...original,
        ...patch,
        ...(patch.style && { style: { ...original.style, ...patch.style } }),
        ...(override && { contentOverride: true, text: patch.text ?? block.text, link: patch.link ?? block.link }),
      })),
    }));
  }
}
