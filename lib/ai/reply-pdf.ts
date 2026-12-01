import path from "node:path";
import { createElement, type ReactNode } from "react";
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { cleanReplyPdfText, replyBlocks, replyPdfBody, replyPdfDocumentTitle, type ReplyPdfBlock, type ReplyPdfDocument, type ReplyPdfInline } from "./reply-pdf-document.ts";

export { replyPdfBody } from "./reply-pdf-document.ts";

const font = (filename: string) => path.join(process.cwd(), "public", "fonts", filename);
Font.register({ family: "NewAI Reply Inter", fonts: [
  { src: font("inter-regular.woff"), fontWeight: 400 },
  { src: font("inter-semibold.woff"), fontWeight: 600 },
  { src: font("inter-bold.woff"), fontWeight: 700 },
] });
Font.register({ family: "NewAI Reply CJK", src: font("noto-sans-sc-regular.otf") });

const styles = StyleSheet.create({
  page: { padding: "73 48 58", fontFamily: "NewAI Reply Inter", fontSize: 11, color: "#17232d" },
  header: { position: "absolute", top: 34, left: 48, right: 48, borderBottomWidth: 1, borderBottomColor: "#e1e5e8", paddingBottom: 9 },
  wordmark: { fontSize: 10, fontWeight: 600, color: "#a53d2f" },
  title: { fontSize: 24, fontWeight: 600, marginBottom: 18 },
  heading: { fontSize: 13, fontWeight: 600, marginTop: 7, marginBottom: 5 },
  paragraph: { marginBottom: 9 },
  list: { marginLeft: 11, marginBottom: 4 },
  table: { fontSize: 10, marginBottom: 3, paddingHorizontal: 7, paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: "#e1e5e8" },
  code: { fontSize: 10, color: "#425467", backgroundColor: "#f4f6f8", paddingHorizontal: 7, paddingVertical: 3 },
  quote: { borderLeftWidth: 2, borderLeftColor: "#e1e5e8", paddingLeft: 9, marginBottom: 9 },
  footer: { position: "absolute", left: 48, right: 48, bottom: 28, height: 20, borderTopWidth: 1, borderTopColor: "#e1e5e8", paddingTop: 7 },
  pageNumber: { fontSize: 8, color: "#53636e", textAlign: "right" },
  cjk: { fontFamily: "NewAI Reply CJK", fontWeight: 400 },
});

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const noHyphenation = (word: string) => [word];
const pageContentWidth = 499;

// The renderer breaks at spaces. Give long identifiers and CJK text break
// points without adding hyphens or dropping the original characters.
function breakLongTokens(value: string, limit: number) {
  return value.replace(/\S{18,}/gu, token => {
    const lines: string[] = [];
    let line = "";
    let width = 0;
    for (const character of token) {
      const size = cjk.test(character) || /[MWmw@#%]/.test(character) ? 1 : 0.7;
      if (width + size > limit) {
        lines.push(line);
        line = "";
        width = 0;
      }
      line += character;
      width += size;
    }
    return [...lines, line].join("\n");
  });
}

function renderReplyPage(title: string, body: ReactNode): Promise<Buffer> {
  const document = createElement(Document, { title, author: "NewAI" },
    createElement(Page, { size: "A4", style: styles.page, wrap: true },
      createElement(View, { fixed: true, style: styles.header }, createElement(Text, { style: styles.wordmark }, "NewAI")),
      body,
      createElement(View, { fixed: true, style: styles.footer },
        createElement(Text, { style: styles.pageNumber, render: ({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}` }),
      ),
    ),
  );
  return renderToBuffer(document);
}

export function renderReplyPdf({ title, text }: { title: string; text: string }): Promise<Buffer> {
  const heading = cleanReplyPdfText(title).trim() || "NewAI report";
  const blocks = replyBlocks(replyPdfBody({ title: heading, text }));
  return renderReplyPage(heading, [
      createElement(Text, {
        key: "title",
        style: [styles.title, ...(cjk.test(heading) ? [styles.cjk] : [])],
        minPresenceAhead: 24,
        hyphenationCallback: noHyphenation,
      }, breakLongTokens(heading, 19)),
      ...blocks.map(({ kind, value }, index) => createElement(Text, {
        key: index,
        style: [styles[kind], ...(cjk.test(value) ? [styles.cjk] : [])],
        minPresenceAhead: kind === "heading" ? 24 : undefined,
        hyphenationCallback: noHyphenation,
      }, breakLongTokens(value, 36))),
  ]);
}

const richFonts = {
  Inter: "NewAI Reply Inter",
  Arial: "Helvetica",
  Helvetica: "Helvetica",
  "sans-serif": "Helvetica",
  serif: "Times-Roman",
  "Times New Roman": "Times-Roman",
  Times: "Times-Roman",
  monospace: "Courier",
  "Courier New": "Courier",
  Courier: "Courier",
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function breakWideWords(text: string, width: number, measure: (text: string) => number) {
  const available = width - 2;
  const widths = new Map<string, number>();
  const measureWidth = (value: string) => {
    let measured = widths.get(value);
    if (measured === undefined) {
      measured = measure(value);
      widths.set(value, measured);
    }
    return measured;
  };
  function splitWord(word: string): string {
    if (measureWidth(word) <= available) return word;
    const units = Array.from(graphemes.segment(word), item => item.segment);
    if (units.length === 1) return word;
    const lines: string[] = [];
    let line = "";
    let advance = 0;
    const flush = () => {
      if (!line) return;
      // Contextual shaping can make the whole run wider than its individual glyph estimates.
      if (line === word) {
        const middle = Math.floor(units.length / 2);
        lines.push(splitWord(units.slice(0, middle).join("")), splitWord(units.slice(middle).join("")));
      } else lines.push(splitWord(line));
      line = "";
      advance = 0;
    };
    for (const unit of units) {
      const unitWidth = measureWidth(unit);
      if (line && advance + unitWidth > available) flush();
      line += unit;
      advance += unitWidth;
    }
    flush();
    return lines.join("\n");
  }
  return text.replace(/\S+/gu, splitWord);
}

async function inlineContent(nodes: ReplyPdfInline[] | undefined, width: number, base: { size: number; weight: number }, prefix = "") {
  return [prefix, ...await Promise.all((nodes ?? []).map(async (node, key) => {
    if (node.type === "hardBreak") return "\n";
    const text = cleanReplyPdfText(node.text);
    const style = node.marks?.find(mark => mark.type === "textStyle")?.attrs;
    const bold = node.marks?.some(mark => mark.type === "bold");
    const italic = node.marks?.some(mark => mark.type === "italic");
    const fontSize = style?.fontSize ? Number.parseFloat(style.fontSize) * (style.fontSize.endsWith("px") ? .75 : 1) : base.size;
    const family = style?.fontFamily ? richFonts[style.fontFamily] : undefined;
    const useCjk = cjk.test(text);
    const fontFamily = useCjk ? styles.cjk.fontFamily : italic && (!family || family === "NewAI Reply Inter") ? "Helvetica" : family ?? "NewAI Reply Inter";
    const fontWeight = useCjk ? 400 : bold ? 700 : base.weight;
    const fontStyle = !useCjk && italic ? "italic" : "normal";
    const descriptor = { fontFamily, fontWeight, fontStyle } as const;
    await Font.load(descriptor);
    const font = Font.getFont(descriptor).data!;
    const wrap = (value: string) => font.layout(value).advanceWidth * fontSize / font.unitsPerEm;
    return createElement(Text, { key, style: {
      fontSize, fontFamily, fontWeight, fontStyle,
      ...(style?.color ? { color: style.color } : {}),
    } }, breakWideWords(text, width, wrap));
  }))];
}

type ReplyImage = { data: Buffer; format: "png" | "jpg"; width: number; height: number };
type ImageBlock = Extract<ReplyPdfBlock, { type: "image" }>;
export class InvalidReplyPdfImage extends Error {
  constructor() { super("Use a valid PNG or JPEG image with no more than 16 megapixels."); }
}

async function readReplyImage({ attrs }: ImageBlock): Promise<ReplyImage> {
  const [, encoded] = attrs.src.split(",", 2);
  const format = attrs.src.startsWith("data:image/png") ? "png" : "jpg";
  const data = Buffer.from(encoded, "base64");
  const sharp = (await import("sharp")).default;
  const metadata = await sharp(data, { limitInputPixels: 16_000_000 }).metadata().catch(() => undefined);
  if (!metadata?.width || !metadata.height || metadata.width * metadata.height > 16_000_000
    || metadata.format !== (format === "jpg" ? "jpeg" : format)) throw new InvalidReplyPdfImage();
  const scale = Math.min(1, pageContentWidth / metadata.width, 680 / metadata.height,
    attrs.width ? attrs.width * .75 / metadata.width : Infinity, attrs.height ? attrs.height * .75 / metadata.height : Infinity);
  return { data, format, width: metadata.width * scale, height: metadata.height * scale };
}

function* documentImages(blocks: ReplyPdfBlock[]): Generator<ImageBlock> {
  for (const block of blocks) {
    if (block.type === "image") yield block;
    else if (block.type === "blockquote") yield* documentImages(block.content);
    else if (block.type === "orderedList" || block.type === "bulletList") {
      for (const item of block.content) yield* documentImages(item.content);
    }
  }
}

export async function renderReplyPdfDocument(document: ReplyPdfDocument, originalTitle: string): Promise<Buffer> {
  const images = new Map(await Promise.all(Array.from(documentImages(document.content), async node => [node, await readReplyImage(node)] as const)));
  async function renderBlock(block: ReplyPdfBlock, key: number, width: number, title = false, prefix = ""): Promise<ReactNode> {
    switch (block.type) {
      case "image": {
        const image = images.get(block)!;
        const scale = Math.min(1, width / image.width);
        return createElement(Image, { key, src: { data: image.data, format: image.format },
          style: { width: image.width * scale, height: image.height * scale, marginBottom: 9 }, cache: false });
      }
      case "blockquote":
        return createElement(View, { key, style: styles.quote }, await Promise.all(block.content.map((child, index) => renderBlock(child, index, width - 11))));
      case "bulletList":
      case "orderedList": {
        const start = block.type === "orderedList" ? block.attrs?.start ?? 1 : 1;
        const items = await Promise.all(block.content.map(async (item, index) => {
          const marker = block.type === "orderedList" ? `${start + index}. ` : "• ";
          const children = await Promise.all(item.content.map((child, childIndex) => renderBlock(child, childIndex, width - 11, false, childIndex === 0 ? marker : "")));
          return createElement(View, { key: index }, children);
        }));
        return createElement(View, { key, style: { marginLeft: 11 } }, items);
      }
      case "heading":
        return createElement(Text, { key, style: title ? styles.title : styles.heading, minPresenceAhead: 24, hyphenationCallback: noHyphenation },
          await inlineContent(block.content, width, { size: title ? 24 : 13, weight: 600 }, prefix));
      case "codeBlock":
        return createElement(Text, { key, style: styles.code, hyphenationCallback: noHyphenation },
          await inlineContent(block.content, width - 14, { size: 10, weight: 400 }, prefix));
      case "paragraph":
        return createElement(Text, { key, style: prefix ? styles.list : styles.paragraph, hyphenationCallback: noHyphenation },
          block.content?.length ? await inlineContent(block.content, width - (prefix ? 11 : 0), { size: 11, weight: 400 }, prefix) : prefix || " ");
    }
  }
  return renderReplyPage(replyPdfDocumentTitle(document, originalTitle),
    await Promise.all(document.content.map((node, index) => renderBlock(node, index, pageContentWidth, index === 0 && node.type === "heading" && node.attrs.level === 1))));
}
