import assert from "node:assert/strict";
import test from "node:test";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseReplyPdfDocument, replyPdfDocumentFromMarkdown, type ReplyPdfDocument } from "../lib/ai/reply-pdf-document.ts";
import { InvalidReplyPdfImage, renderReplyPdfDocument } from "../lib/ai/reply-pdf.ts";

test("generated PDF source keeps headings, lists, quotes and code in document order", () => {
  const document = replyPdfDocumentFromMarkdown({
    title: "Report", text: "# Report\n\n## Decisions\n\n4. First decision\n5. Second decision\n\n> Quoted text\n\n~~~\n  source code\n~~~",
  });
  assert.deepEqual(document.content.map(node => node.type), ["heading", "heading", "orderedList", "blockquote", "codeBlock"]);
  assert.deepEqual(document.content[2], {
    type: "orderedList", attrs: { start: 4 }, content: [
      { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "First decision" }] }] },
      { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Second decision" }] }] },
    ],
  });
  assert.deepEqual(parseReplyPdfDocument(document), document);
});

test("rich PDF content wraps and paginates while retaining following text, marks and images", async () => {
  const document: ReplyPdfDocument = { type: "doc", content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Task plan" }] },
    { type: "paragraph", content: [
      { type: "text", text: "Formatted paragraph", marks: [
        { type: "textStyle", attrs: { fontFamily: "Times New Roman", fontSize: "16pt", color: "#123456" } },
        { type: "bold" }, { type: "italic" },
      ] },
      { type: "hardBreak" }, { type: "text", text: "A new line" },
    ] },
    { type: "image", attrs: {
      src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSJkAAAAASUVORK5CYII=",
    } },
    { type: "paragraph", content: [{ type: "text", text: "Keep the report readable as a long paragraph needs space and additional lines. ".repeat(180) }] },
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Following section remains" }] },
  ] };
  assert.ok(parseReplyPdfDocument(document));
  const bytes = await renderReplyPdfDocument(document, "Original");
  const job = getDocument({ data: new Uint8Array(bytes), disableWorkerRendering: true, useSystemFonts: true, fontExtraProperties: true });
  try {
    const pdf = await job.promise;
    assert.ok(pdf.numPages > 1);
    const first = await pdf.getPage(1);
    const [text, operators] = await Promise.all([first.getTextContent(), first.getOperatorList()]);
    const marked = text.items.find(item => "str" in item && item.str === "Formatted paragraph");
    assert.ok(marked && "str" in marked);
    assert.match(first.commonObjs.get(marked.fontName).name, /Times-BoldItalic/);
    assert.equal(marked.height, 16);
    assert.ok(operators.argsArray.some((args, index) => operators.fnArray[index] === OPS.setFillRGBColor && args[0] === "#123456"));
    assert.ok(operators.fnArray.includes(OPS.paintImageXObject));
    assert.ok(text.items.some(item => "str" in item && item.str === "A new line" && item.transform[5] < marked.transform[5]));
    const last = await (await pdf.getPage(pdf.numPages)).getTextContent();
    assert.ok(last.items.some(item => "str" in item && item.str === "Following section remains"));
  } finally { await job.destroy(); }
});

test("rich PDF rejects external images, huge nested sources, and mislabeled image bytes", async () => {
  const imageDocument = (src: string): ReplyPdfDocument => ({ type: "doc", content: [{ type: "image", attrs: { src } }] });
  assert.equal(parseReplyPdfDocument(imageDocument("https://example.com/picture.png")), undefined);
  let nested: unknown = { type: "paragraph", content: [{ type: "text", text: "Content" }] };
  for (let index = 0; index < 20; index++) nested = { type: "blockquote", content: [nested] };
  assert.equal(parseReplyPdfDocument({ type: "doc", content: [nested] }), undefined);
  await assert.rejects(renderReplyPdfDocument(imageDocument("data:image/png;base64,QUJD"), "Original"), InvalidReplyPdfImage);
});

test("very large styled URLs and CJK words wrap within the printable margin", async () => {
  const url = "https://example.com/abc-1234567890/reallylong";
  const chinese = "客户地址和产品明细发票付款客户地址和产品明细发票付款";
  const printableRight = 595.28 - 48;
  const document: ReplyPdfDocument = { type: "doc", content: [
    ...[url, chinese].map(text => ({ type: "paragraph" as const, content: [{
      type: "text" as const, text, marks: [{ type: "textStyle" as const, attrs: { fontSize: "144pt", fontFamily: "Inter" as const } }],
    }] })),
    { type: "paragraph", content: [{ type: "text", text: "Text after the large words." }] },
  ] };
  const result = await renderReplyPdfDocument(document, "Original");
  const job = getDocument({ data: new Uint8Array(result), disableWorkerRendering: true, useSystemFonts: true });
  try {
    const pdf = await job.promise;
    const largeLines: string[] = [];
    let following = false;
    for (let index = 1; index <= pdf.numPages; index++) {
      const content = await (await pdf.getPage(index)).getTextContent();
      for (const item of content.items) {
        if (!("str" in item)) continue;
        following ||= item.str === "Text after the large words.";
        if (Math.abs(item.height - 144) > 0.5 || !item.str.trim()) continue;
        assert.ok(item.transform[4] + item.width <= printableRight + 0.5, `Text spills beyond the right margin: ${item.str}`);
        largeLines.push(item.str);
      }
    }
    assert.equal(largeLines.join("").replaceAll(/\s+/g, ""), url + chinese);
    assert.ok(following);
  } finally { await job.destroy(); }
});
