import { z } from "zod";
import type { AppLanguage } from "../app-language.ts";
import { type PortalDesign, websiteImageUrlSchema } from "../portal-design.ts";
import { createWebsiteBlock, websiteBinding, websiteBlockAt, websiteBlockPath, websiteSectionBlocks } from "../portal-website-blocks.ts";
import { portalWebsiteDesign } from "../portal-website-design.ts";
import { applySelectedWebsitePatch, websiteAiEditablePage, websiteAiSelectionSchema, type WebsiteAiSelection } from "./website-builder-selection.ts";

export const websiteAiImagePlacementSchema = z.enum(["background", "image"]);
export type WebsiteAiImagePlacement = z.infer<typeof websiteAiImagePlacementSchema>;
export const websiteAiImageQuestionSchema = z.strictObject({
  selection: websiteAiSelectionSchema,
  placement: websiteAiImagePlacementSchema,
  label: z.string().max(120).optional(),
});
export type WebsiteAiImageQuestion = z.infer<typeof websiteAiImageQuestionSchema>;

const backgroundSections = new Set(["hero", "banner"]);
const imageBlocks = new Set(["image", "slide", "testimonial"]);

export function explicitWebsiteImageRequest(prompt: string): WebsiteAiImagePlacement | undefined {
  const command = prompt.trim().toLowerCase()
    .replace(/^(?:(?:and|also|please|(?:can|could|would) you)\s+)+/, "")
    .replace(/[.!?]+$/, "");
  const image = "(?:an? |the |this )?(?:image|picture|photo)";
  const background = "(?:the |this )?(?:bg|background)";
  const section = "(?:this|the selected|the) section";
  const isBackground = new RegExp(
    `^(?:add|put|set|use|change|replace) (?:${image} (?:as|at|in|on|to|for) ${background}(?: of ${section})?|${background} (?:image|picture|photo)(?: (?:to|on|for) ${section})?)$`,
  ).test(command);
  if (isBackground) return "background";
  if (new RegExp(`^(?:add|insert|replace|change|upload) ${image}(?: (?:here|(?:in|to|for) ${section}))?$`).test(command)) return "image";
}

function sectionForImage(design: PortalDesign, selection: WebsiteAiSelection) {
  if (selection.kind === "global") return;
  const website = portalWebsiteDesign(design);
  const page = websiteAiEditablePage(website, selection.pageId);
  const section = page?.sections.find(item => item.id === selection.sectionId);
  if (!section || !page) return;
  const blocks = websiteSectionBlocks(section, {
    brandName: design.brandName, supportEmail: design.supportEmail, pages: website.pages, pageId: page.id,
  });
  const path = selection.kind === "block" ? websiteBlockPath(blocks, selection.blockId) : undefined;
  return { section, blocks, block: path ? websiteBlockAt(blocks, path) : undefined };
}

export function resolveWebsiteImageQuestion(
  design: PortalDesign, placement: WebsiteAiImagePlacement, selection?: WebsiteAiSelection, pageId = "home",
): WebsiteAiImageQuestion | undefined {
  if (!selection && placement === "background") {
    const candidates = websiteAiEditablePage(portalWebsiteDesign(design), pageId)?.sections
      .filter(section => section.enabled && backgroundSections.has(section.type));
    if (candidates?.length === 1) selection = { kind: "section", pageId, sectionId: candidates[0].id };
  }
  if (!selection) return;

  const target = sectionForImage(design, selection);
  if (!target) return;
  if (selection.kind === "block") {
    if (!target.block || !imageBlocks.has(target.block.type)) return;
    if (placement === "background" && target.block.type !== "slide") return;
    return { selection, placement: target.block.type === "slide" ? "background" : "image", label: target.block.title || target.block.type };
  }

  const { section } = target;
  return {
    selection,
    placement: backgroundSections.has(section.type) ? "background" : placement,
    label: section.name || section.title || section.type,
  };
}

export function websiteImageQuestionReply(design: PortalDesign, placement: WebsiteAiImagePlacement,
  selection: WebsiteAiSelection | undefined, pageId: string | undefined, language: AppLanguage) {
  const imageQuestion = resolveWebsiteImageQuestion(design, placement, selection, pageId);
  const zh = language === "zh-CN";
  if (imageQuestion) {
    const message = imageQuestion.placement === "background"
      ? (zh ? "您想用哪种方式添加背景图片？" : "How would you like to add the background image?")
      : (zh ? "您想用哪种方式添加图片？" : "How would you like to add the image?");
    return { design, message, imageQuestion };
  }
  const message = placement === "background"
    ? (zh ? "请选择要添加背景图片的区块或幻灯片。" : "Select the section or slide you want to add a background to.")
    : (zh ? "请选择要添加或更换图片的区块或图片元素。" : "Select the section or image element you want to change.");
  return { design, message };
}

export function applyWebsiteImage(design: PortalDesign, selection: WebsiteAiSelection,
  placement: WebsiteAiImagePlacement, url: string, newBlockId: () => string): PortalDesign {
  const question = resolveWebsiteImageQuestion(design, placement, selection);
  const target = sectionForImage(design, selection);
  if (!question || !target) throw new Error("Select an available website section or image element.");
  const imageUrl = websiteImageUrlSchema.parse(url);
  const { section, blocks } = target;
  if (selection.kind === "block" || backgroundSections.has(section.type)) {
    return applySelectedWebsitePatch(design, selection, { imageUrl });
  }
  if (question.placement === "background") {
    return applySelectedWebsitePatch(design, selection, { style: { backgroundImageUrl: imageUrl } });
  }
  if (section.type === "image" && websiteBinding(blocks, "image")) {
    return applySelectedWebsitePatch(design, selection, { imageUrl });
  }
  return applySelectedWebsitePatch(design, selection, {
    blocks: [...(section.blocks ?? blocks), { ...createWebsiteBlock("image", newBlockId()), imageUrl }],
  });
}
