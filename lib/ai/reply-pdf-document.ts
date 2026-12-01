import { z } from "zod";
import { splitFollowUpQuestions } from "./follow-up-questions.ts";
import { MAX_REPLY_FILE_CHARS } from "./reply-files.ts";

export const replyPdfDocumentMaxBytes = 4_300_000;
const maxImageCharacters = 4_000_000;
const imageDataUrl = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
const fontFamily = z.enum(["Inter", "Arial", "Helvetica", "serif", "Times New Roman", "Times", "monospace", "Courier New", "Courier", "sans-serif"]);
const fontSize = z.string().max(10).regex(/^\d+(?:\.\d+)?(?:px|pt)$/).refine(value => {
  const points = Number.parseFloat(value) * (value.endsWith("px") ? .75 : 1);
  return points >= 4 && points <= 144;
});
const textStyle = z.strictObject({
  color: z.string().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i).nullish(),
  fontFamily: fontFamily.nullish(),
  fontSize: fontSize.nullish(),
});
const mark = z.union([
  z.strictObject({ type: z.enum(["bold", "italic"]) }),
  z.strictObject({ type: z.literal("textStyle"), attrs: textStyle }),
]);
const textNode = z.strictObject({ type: z.literal("text"), text: z.string().min(1).max(MAX_REPLY_FILE_CHARS), marks: z.array(mark).max(3).optional() });
const inlineNode = z.union([textNode, z.strictObject({ type: z.literal("hardBreak") })]);
const paragraph = z.strictObject({ type: z.literal("paragraph"), content: z.array(inlineNode).optional() });
const heading = z.strictObject({
  type: z.literal("heading"),
  attrs: z.strictObject({ level: z.number().int().min(1).max(6) }),
  content: z.array(inlineNode).optional(),
});
const codeBlock = z.strictObject({
  type: z.literal("codeBlock"),
  attrs: z.strictObject({ language: z.string().max(80).nullish() }).optional(),
  content: z.array(textNode).optional(),
});
const image = z.strictObject({
  type: z.literal("image"),
  attrs: z.strictObject({
    src: z.string().max(maxImageCharacters).refine(src => {
      const match = imageDataUrl.exec(src);
      return Boolean(match && match[0].length === src.length && match[1].length % 4 === 0);
    }),
    alt: z.string().max(500).nullish(),
    title: z.string().max(500).nullish(),
    width: z.number().positive().max(4096).nullish(),
    height: z.number().positive().max(4096).nullish(),
  }),
});
const orderedListAttrs = z.strictObject({ start: z.number().int().positive().max(10_000).nullish() });

export type ReplyPdfTextMark = z.infer<typeof mark>;
export type ReplyPdfInline = z.infer<typeof inlineNode>;
export type ReplyPdfBlock = z.infer<typeof paragraph | typeof heading | typeof codeBlock | typeof image>
  | { type: "blockquote"; content: ReplyPdfBlock[] }
  | { type: "bulletList"; content: ReplyPdfListItem[] }
  | { type: "orderedList"; attrs?: z.infer<typeof orderedListAttrs>; content: ReplyPdfListItem[] };
type ReplyPdfListItem = { type: "listItem"; content: ReplyPdfBlock[] };
export type ReplyPdfDocument = { type: "doc"; content: ReplyPdfBlock[] };

const block: z.ZodType<ReplyPdfBlock> = z.lazy(() => {
  const item = z.strictObject({ type: z.literal("listItem"), content: z.array(block).min(1) });
  return z.union([
    paragraph, heading, codeBlock, image,
    z.strictObject({ type: z.literal("blockquote"), content: z.array(block).min(1) }),
    z.strictObject({ type: z.literal("bulletList"), content: z.array(item).min(1) }),
    z.strictObject({ type: z.literal("orderedList"), attrs: orderedListAttrs.optional(), content: z.array(item).min(1) }),
  ]);
});
const document = z.strictObject({ type: z.literal("doc"), content: z.array(block).min(1) });

export function parseReplyPdfDocument(value: unknown): ReplyPdfDocument | undefined {
  let nodes = 0;
  let textLength = 0;
  let imageLength = 0;
  let images = 0;
  let meaningful = false;
  function bounded(input: unknown, depth: number): boolean {
    if (depth > 12 || ++nodes > 5000 || typeof input !== "object" || !input) return false;
    const node = input as { type?: unknown; text?: unknown; content?: unknown; attrs?: { src?: unknown } };
    if (node.type === "text" && typeof node.text === "string") {
      textLength += node.text.length;
      meaningful ||= Boolean(cleanReplyPdfText(node.text).trim());
    }
    if (node.type === "image" && typeof node.attrs?.src === "string") {
      imageLength += node.attrs.src.length;
      images++;
      meaningful = true;
    }
    return textLength <= MAX_REPLY_FILE_CHARS + 120 && images <= 12 && imageLength <= maxImageCharacters &&
      (node.content === undefined || (Array.isArray(node.content) && node.content.every(child => bounded(child, depth + 1))));
  }
  return bounded(value, 0) && meaningful ? document.safeParse(value).data : undefined;
}

export function cleanReplyPdfText(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function readableText(value: string) {
  return value
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, "$1")
    .replace(/(\*\*|__)(\S[^\n]*?)\1/g, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\\([\\`*_\[\]|])/g, "$1");
}

export function replyPdfBody({ title, text }: { title: string; text: string }) {
  const heading = cleanReplyPdfText(title).trim();
  const markdown = cleanReplyPdfText(text).trimStart();
  const leadingHeading = /^#{1,6}[\t ]+([^\r\n]+)(?:\r\n?|\n|$)/.exec(markdown);
  return leadingHeading && readableText(leadingHeading[1]).trim() === heading ? markdown.slice(leadingHeading[0].length).trimStart() : markdown;
}

type ReplyBlock =
  | { kind: "heading"; value: string; level: number }
  | { kind: "list"; value: string; marker: string; text: string }
  | { kind: "paragraph"; value: string; quote: boolean }
  | { kind: "table" | "code"; value: string };

export function replyBlocks(text: string) {
  const blocks: ReplyBlock[] = [];
  let fence = "";
  for (const raw of splitFollowUpQuestions(text).answer.split(/\r\n?|\n/)) {
    const line = raw.trim();
    const delimiter = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter && (!fence || line.startsWith(fence) && /^[`~]+$/.test(line))) {
      fence = fence ? "" : delimiter;
      continue;
    }
    if (fence) {
      blocks.push({ kind: "code", value: raw.replaceAll("\t", "    ") || " " });
      continue;
    }
    if (!line || /^(?:[-*_]\s*){3,}$/.test(line) || /^(?:\|\s*)?:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(line)) continue;

    const heading = /^(?:(#{1,6})\s+(.+)|\*\*([^*]+)\*\*)$/.exec(line);
    const item = /^([-+*•]|\d+[.)])\s+(.+)$/.exec(line);
    if (heading) blocks.push({ kind: "heading", value: readableText(heading[2] || heading[3]), level: Math.max(2, heading[1]?.length ?? 2) });
    else if (item) {
      const marker = /^[+*]$/.test(item[1]) ? "-" : item[1];
      const text = readableText(item[2]);
      blocks.push({ kind: "list", marker, text, value: `${marker} ${text}` });
    } else if (line.startsWith("|") && line.endsWith("|")) blocks.push({ kind: "table", value: readableText(line.slice(1, -1).trim()) });
    else blocks.push({ kind: "paragraph", value: readableText(line.replace(/^>\s*/, "")), quote: /^>/.test(line) });
  }
  return blocks;
}

function plainText(text: string): ReplyPdfInline[] {
  return text ? [{ type: "text", text }] : [];
}

export function replyPdfDocumentFromMarkdown(source: { title: string; text: string }): ReplyPdfDocument {
  const title = cleanReplyPdfText(source.title).trim() || "NewAI report";
  const content: ReplyPdfBlock[] = [{ type: "heading", attrs: { level: 1 }, content: plainText(title) }];
  const blocks = replyBlocks(replyPdfBody(source));
  let index = 0;
  while (index < blocks.length) {
    const item = blocks[index++];
    if (item.kind === "heading") {
      content.push({ type: "heading", attrs: { level: item.level }, content: plainText(item.value) });
    } else if (item.kind === "list") {
      const number = Number.parseInt(item.marker, 10);
      const ordered = Number.isInteger(number) && number > 0 && number <= 10_000;
      const list: ReplyPdfListItem[] = [];
      let next = item;
      while (true) {
        list.push({ type: "listItem", content: [{ type: "paragraph", content: plainText(next.text) }] });
        const candidate = blocks[index];
        if (candidate?.kind !== "list") break;
        const candidateNumber = Number.parseInt(candidate.marker, 10);
        if (ordered ? candidateNumber !== number + list.length : Number.isFinite(candidateNumber)) break;
        next = candidate;
        index++;
      }
      content.push(ordered ? { type: "orderedList", attrs: { start: number }, content: list } : { type: "bulletList", content: list });
    } else if (item.kind === "code") {
      const lines = [item.value];
      while (index < blocks.length && blocks[index].kind === "code") lines.push(blocks[index++].value);
      content.push({ type: "codeBlock", content: [{ type: "text", text: lines.join("\n") }] });
    } else {
      const paragraph: ReplyPdfBlock = { type: "paragraph", content: plainText(item.value) };
      content.push(item.kind === "paragraph" && item.quote ? { type: "blockquote", content: [paragraph] } : paragraph);
    }
  }
  return { type: "doc", content };
}

export function replyPdfDocumentTitle(document: ReplyPdfDocument, originalTitle: string) {
  const first = document.content[0];
  if (first?.type !== "heading" || first.attrs.level !== 1) return originalTitle;
  return first.content?.map(node => node.type === "text" ? node.text : " ").join("").trim().slice(0, 120) || originalTitle;
}
