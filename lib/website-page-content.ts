import { parseDocument } from "htmlparser2";
import { sanitizeRichTextHtml } from "./product-content.ts";

function isHttpsUrl(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value) || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

export const websitePageContentMedia = {
  link: (value: string) => isHttpsUrl(value) || /^#[A-Za-z][\w-]{0,63}$/.test(value) ||
    /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /^tel:\+?[0-9 ()-]{3,30}$/.test(value),
  image: isHttpsUrl,
  video: isHttpsUrl,
};

export function sanitizeWebsitePageContent(html: string) {
  return sanitizeRichTextHtml(html, websitePageContentMedia);
}

const paragraphTags = new Set(["p", "div", "br", "hr", "h1", "h2", "h3", "h4", "li", "blockquote", "pre", "td", "th"]);
type HtmlNode = ReturnType<typeof parseDocument>["children"][number];

export function websitePageContentText(html: string) {
  function text(node: HtmlNode, depth: number): string {
    if (depth > 64) return "";
    if (node.type === "text") return node.data;
    if (!("children" in node) || node.type === "script" || node.type === "style") return "";
    const content = node.children.map(child => text(child, depth + 1)).join("");
    return "name" in node && paragraphTags.has(node.name) ? ` ${content} ` : content;
  }
  return parseDocument(html).children.map(node => text(node, 0)).join("").replace(/\s+/g, " ").trim();
}
