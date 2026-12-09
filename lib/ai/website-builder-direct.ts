import type { AppLanguage } from "../i18n.ts";
import { portalAccentForeground, portalWebsiteSectionSchema, websiteSectionStyleSchema, type PortalDesign, type PortalWebsiteSection } from "../portal-design.ts";
import { portalWebsiteDesign } from "../portal-website-design.ts";
import { websiteBlockAt, websiteBlockPath, websiteSectionBlocks } from "../portal-website-blocks.ts";
import { applySelectedWebsitePatch, websiteAiEditablePage, type WebsiteAiSelection } from "./website-builder-selection.ts";

type DirectEdit = { patch?: unknown; message: string };
type Localize = (english: string, chinese: string) => string;

const adjustableHeightSections = new Set<PortalWebsiteSection["type"]>(["hero", "image", "banner", "slideshow"]);
const heightStep = 80;
const heightSchema = portalWebsiteSectionSchema.shape.height;
const minimumHeight = heightSchema.minValue!;
const maximumHeight = heightSchema.maxValue!;
const pixelAmount = String.raw`(\d{1,6})(?:\s*(?:px|pixels?))?`;
const selectedSection = "(?:this|the selected|the) section";
const sectionHeight = `(?:the )?(?:(?:${selectedSection}|section)(?:['’]s)? )?height(?: of ${selectedSection})?`;
const setHeight = new RegExp(`^(?:set|change|adjust) ${sectionHeight} to ${pixelAmount}$`);
const moveHeight = new RegExp(`^(increase|decrease|reduce|raise|lower) ${sectionHeight}(?: (by|to) ${pixelAmount})?$`);
const resizeSection = new RegExp(`^make (?:it|${selectedSection}) (?:${pixelAmount} )?(taller|shorter)$`);
const sectionPadding = new RegExp(`^(?:set|change) (?:the )?(top|bottom) padding(?: of ${selectedSection})? to ${pixelAmount}$`);
const sectionAlignment = new RegExp(`^(center|left[- ]align) ${selectedSection}$`);
const sectionVisibility = new RegExp(`^(hide|show) ${selectedSection}$`);
const buttonColor = /^(?:set|change) (?:the )?(?:(?:this|the) )?button(?:['’]s)? (?:background(?: color)?|color) to (#[0-9a-f]{6}|black|white|blue|green|red|yellow|orange|purple)$/i;
const buttonLabel = /^(?:set|change|replace) (?:the )?(?:(?:this|the) )?button(?:['’]s)? (?:text|label) (?:to|with) (?:"([^"\r\n]{1,60})"|“([^”\r\n]{1,60})”)$/i;
const namedColors: Record<string, string> = {
  black: "#000000", white: "#ffffff", blue: "#0000ff", green: "#008000", red: "#ff0000",
  yellow: "#ffff00", orange: "#ffa500", purple: "#800080",
};

function directHeightEdit(section: PortalWebsiteSection, command: string, t: Localize): DirectEdit | undefined {
  const mobile = / on mobile$|\bmobile height\b/.test(command);
  if (!mobile && !adjustableHeightSections.has(section.type)) return;
  const heightCommand = command.replace(/ on mobile$/, "").replace(/\bmobile height\b/, "height");
  const absolute = setHeight.exec(heightCommand);
  const relative = moveHeight.exec(heightCommand);
  const resize = resizeSection.exec(heightCommand);
  if (!absolute && !relative && !resize) return;

  const movement = relative?.[1] ?? resize?.[2] ?? "";
  const direction = /^(decrease|reduce|lower|shorter)$/.test(movement) ? -1 : 1;
  const explicitAmount = absolute?.[1] ?? relative?.[3] ?? resize?.[1];
  const pixels = Number(explicitAmount ?? heightStep);
  const currentHeight = mobile ? section.style?.mobileHeight ?? section.height : section.height;
  const nextHeight = absolute || relative?.[2] === "to" ? pixels : currentHeight + direction * pixels;
  if (relative?.[2] === "to" && (nextHeight - currentHeight) * direction < 0) return;

  const heightLabel = mobile ? "mobile minimum height" : "minimum height";
  const heightLabelZh = mobile ? "移动端最小高度" : "最小高度";
  if (explicitAmount !== undefined && !heightSchema.safeParse(nextHeight).success) {
    return { message: t(
      `For this section, choose a ${heightLabel} between ${minimumHeight} and ${maximumHeight} px.`,
      `请选择 ${minimumHeight} 到 ${maximumHeight} 像素之间的区块${heightLabelZh}。`,
    ) };
  }
  const height = Math.max(minimumHeight, Math.min(maximumHeight, nextHeight));
  if (height === currentHeight) return { message: t(`This section already has a ${heightLabel} of ${height} px.`, `该区块的${heightLabelZh}已为 ${height} 像素。`) };

  return {
    patch: mobile ? { style: { mobileHeight: height } } : { height },
    message: t(`Changed this section’s ${heightLabel} from ${currentHeight} to ${height} px.`, `已将此区块的${heightLabelZh}从 ${currentHeight} 像素改为 ${height} 像素。`),
  };
}

function directSectionEdit(section: PortalWebsiteSection, command: string, t: Localize): DirectEdit | undefined {
  const height = directHeightEdit(section, command, t);
  if (height) return height;

  const padding = sectionPadding.exec(command);
  if (padding) {
    const side = padding[1] === "top" ? "top" : "bottom";
    const pixels = Number(padding[2]);
    if (!websiteSectionStyleSchema.shape.paddingTop.safeParse(pixels).success) return;
    const key = side === "top" ? "paddingTop" : "paddingBottom";
    return { patch: { style: { [key]: pixels } }, message: t(
      `Set this section’s ${side} padding to ${pixels} px.`, `已将此区块的${side === "top" ? "上" : "下"}内边距设为 ${pixels} 像素。`,
    ) };
  }

  const alignment = sectionAlignment.exec(command);
  if (alignment) return alignment[1] === "center"
    ? { patch: { alignment: "center" }, message: t("Centered the selected section.", "已将选中的区块居中对齐。") }
    : { patch: { alignment: "left" }, message: t("Left-aligned the selected section.", "已将选中的区块向左对齐。") };

  const visibility = sectionVisibility.exec(command);
  if (visibility) return visibility[1] === "hide"
    ? { patch: { enabled: false }, message: t("Hid the selected section in the draft.", "已在草稿中隐藏选中的区块。") }
    : { patch: { enabled: true }, message: t("Enabled the selected section in the draft.", "已在草稿中显示选中的区块。") };
}

export function applyDirectWebsiteEdit({ design, selection, prompt, language }: {
  design: PortalDesign;
  selection?: WebsiteAiSelection;
  prompt: string;
  language: AppLanguage;
}): { design: PortalDesign; message: string } | undefined {
  if (!selection || selection.kind === "global") return;
  const website = portalWebsiteDesign(design);
  const section = websiteAiEditablePage(website, selection.pageId)?.sections.find(item => item.id === selection.sectionId);
  if (!section) return;
  const command = prompt.trim()
    .replace(/^(?:(?:please|(?:can|could|would) you)\s+)+/i, "")
    .replace(/[.!?]+$/, "")
    .replace(/,?\s+please$/i, "");
  const t: Localize = (english, chinese) => language === "zh-CN" ? chinese : english;
  let edit: DirectEdit | undefined;
  if (selection.kind === "section") {
    edit = directSectionEdit(section, command.toLowerCase().replace(/\b(?:increace|increse)\b/g, "increase").replace(/\b(?:seciton|setion)\b/g, "section"), t);
  } else {
    const color = buttonColor.exec(command)?.[1].toLowerCase();
    const label = buttonLabel.exec(command);
    if (!color && !label) return;
    const blocks = websiteSectionBlocks(section, {
      brandName: design.brandName, supportEmail: design.supportEmail, pages: website.pages, pageId: selection.pageId,
    });
    const path = websiteBlockPath(blocks, selection.blockId);
    const block = path && websiteBlockAt(blocks, path);
    if (block?.type !== "button") return;
    const buttonText = (label?.[1] ?? label?.[2])?.trim();
    if (buttonText) {
      edit = { patch: { text: buttonText }, message: t(`Changed the button label to “${buttonText}”.`, `已将按钮文字改为“${buttonText}”。`) };
    } else if (color && (!block.style?.buttonStyle || block.style.buttonStyle === "solid")) {
      const background = namedColors[color] ?? color;
      edit = { patch: { style: { background, color: portalAccentForeground(background) } }, message: t(
        `Changed the selected button’s background to ${background}.`, `已将选中按钮的背景改为 ${background}。`,
      ) };
    }
  }
  if (!edit) return;
  return { design: edit.patch ? applySelectedWebsitePatch(design, selection, edit.patch) : design, message: edit.message };
}
