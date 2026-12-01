import path from "node:path";
import { createElement } from "react";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { splitFollowUpQuestions } from "./follow-up-questions.ts";

const font = (filename: string) => path.join(process.cwd(), "public", "fonts", filename);
Font.register({ family: "NewAI Reply Inter", fonts: [
  { src: font("inter-regular.woff"), fontWeight: 400 },
  { src: font("inter-semibold.woff"), fontWeight: 600 },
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
  footer: { position: "absolute", left: 48, right: 48, bottom: 28, height: 20, borderTopWidth: 1, borderTopColor: "#e1e5e8", paddingTop: 7 },
  pageNumber: { fontSize: 8, color: "#53636e", textAlign: "right" },
  cjk: { fontFamily: "NewAI Reply CJK", fontWeight: 400 },
});

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const noHyphenation = (word: string) => [word];

function cleanText(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function readableText(value: string) {
  return value
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, "$1")
    .replace(/(\*\*|__)(\S[^\n]*?)\1/g, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\\([\\`*_\[\]|])/g, "$1");
}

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

function replyBlocks(text: string) {
  const blocks: { kind: "heading" | "paragraph" | "list" | "table" | "code"; value: string }[] = [];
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

    const heading = /^(?:#{1,6}\s+(.+)|\*\*([^*]+)\*\*)$/.exec(line);
    const item = /^([-+*•]|\d+[.)])\s+(.+)$/.exec(line);
    if (heading) blocks.push({ kind: "heading", value: readableText(heading[1] || heading[2]) });
    else if (item) blocks.push({ kind: "list", value: `${/^[+*]$/.test(item[1]) ? "-" : item[1]} ${readableText(item[2])}` });
    else if (line.startsWith("|") && line.endsWith("|")) blocks.push({ kind: "table", value: readableText(line.slice(1, -1).trim()) });
    else blocks.push({ kind: "paragraph", value: readableText(line.replace(/^>\s*/, "")) });
  }
  return blocks;
}

export function renderReplyPdf({ title, text }: { title: string; text: string }): Promise<Buffer> {
  const heading = cleanText(title).trim() || "NewAI report";
  const markdown = cleanText(text).trimStart();
  const leadingHeading = /^#{1,6}[\t ]+([^\r\n]+)(?:\r\n?|\n|$)/.exec(markdown);
  const body = leadingHeading && readableText(leadingHeading[1]).trim() === heading ? markdown.slice(leadingHeading[0].length) : markdown;
  const blocks = replyBlocks(body);
  const document = createElement(Document, { title: heading, author: "NewAI" },
    createElement(Page, { size: "A4", style: styles.page, wrap: true },
      createElement(View, { fixed: true, style: styles.header }, createElement(Text, { style: styles.wordmark }, "NewAI")),
      createElement(Text, {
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
      createElement(View, { fixed: true, style: styles.footer },
        createElement(Text, { style: styles.pageNumber, render: ({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}` }),
      ),
    ),
  );
  return renderToBuffer(document);
}
