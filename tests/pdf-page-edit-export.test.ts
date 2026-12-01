import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { decodePDFRawStream, PDFDocument, PDFName, PDFOperator, PDFOperatorNames, PDFRawStream, PDFString, StandardFonts } from "@cantoo/pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { renderReplyPdf } from "../lib/ai/reply-pdf.ts";
import { exportPdfEdits } from "../lib/pdf-page-edit-export.ts";
import type { PdfPageEdit, PdfTextAnchor } from "../lib/pdf-page-edit.ts";

const style = { family: "sans", size: 11, color: "#242a2e", bold: false, italic: false } as const;

async function readPage(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), disableWorkerRendering: true, useSystemFonts: true, fontExtraProperties: true });
  try {
    const page = await (await task.promise).getPage(1);
    const [content, operators] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
    const items = content.items.filter((item): item is TextItem => "str" in item && !!item.str);
    const fontNames = new Map(items.map(item => [item.fontName, page.commonObjs.get(item.fontName)?.name as string | undefined]));
    const fillColors = operators.argsArray.filter((_, index) => operators.fnArray[index] === OPS.setFillRGBColor).map(args => args[0]);
    return { items, operators: operators.fnArray, fontNames, fillColors };
  } finally { await task.destroy(); }
}

function anchorFor(item: TextItem, selected = item.str): PdfTextAnchor {
  const start = item.str.indexOf(selected);
  const transform = item.transform as PdfTextAnchor["transform"];
  return {
    pageNumber: 1, itemIndex: 0, itemText: item.str, text: selected,
    start, end: start + selected.length, transform, rotation: 0,
    x: transform[4], y: transform[5], maxWidth: 450, width: item.width,
    height: item.height, fontName: item.fontName, fontSize: item.height,
    family: "sans", bold: false, italic: false, direction: item.dir, selectedWidth: item.width / item.str.length * selected.length,
    quad: [[0, 0], [0, 0], [0, 0], [0, 0]],
  };
}

test("an edited generated PDF loses only the actual selected glyphs", async () => {
  const original = new Uint8Array(await renderReplyPdf({
    title: "Sample task plan", text: "## Status\n- Review the private quote.\n- Follow up tomorrow.",
  }));
  const old = await readPage(original);
  const line = old.items.find(item => item.str === "- Review the private quote.");
  assert.ok(line);
  const untouched = old.items.find(item => item.str === "- Follow up tomorrow.");
  assert.ok(untouched);
  const exported = await exportPdfEdits(original, [
    { id: "word", type: "replaceText", anchor: anchorFor(line, "private"), text: "final", style },
    { id: "line", type: "replaceText", anchor: anchorFor(untouched), text: "Send the draft tomorrow.", style: { ...style, size: 13 } },
  ]);

  const current = await readPage(exported);
  const text = current.items.map(item => item.str).join(" ");
  assert.doesNotMatch(text, /private|Follow up/);
  assert.match(text, /Review the\s+quote\./);
  assert.match(text, /final/);
  assert.match(text, /Send the draft tomorrow\./);
  assert.ok(current.items.some(item => item.str === "final" && Math.abs(item.transform[5] - line.transform[5]) < 0.01));
  const unchangedText = await readPage(original);
  assert.ok(unchangedText.items.some(item => item.str.includes("private")));
});

test("edited NewAI titles retain Inter SemiBold unless typography changes", async context => {
  const original = new Uint8Array(await renderReplyPdf({ title: "Assigned task plan", text: "Review the quote." }));
  const source = await readPage(original);
  const item = source.items.find(item => item.str === "Assigned task plan");
  assert.ok(item);
  const fontName = source.fontNames.get(item.fontName);
  assert.ok(fontName?.includes("Inter-SemiBold"));
  const anchor = { ...anchorFor(item), fontName, bold: true };
  const requested: string[] = [];
  context.mock.method(globalThis, "fetch", async (path: string) => {
    requested.push(path);
    assert.equal(path, "/fonts/inter-semibold.woff");
    return new Response(await readFile(new URL("../public/fonts/inter-semibold.woff", import.meta.url)));
  });
  const edits = { id: "title", type: "replaceText", anchor, text: "Updated task plan" } as const;
  const retained = await readPage(await exportPdfEdits(original, [{
    ...edits, style: { ...style, size: 22, color: "#123456", bold: true },
  }]));
  const updated = retained.items.find(item => item.str === edits.text);
  assert.ok(updated);
  assert.equal(updated.height, 22);
  assert.match(retained.fontNames.get(updated.fontName) ?? "", /Inter-SemiBold/);
  assert.ok(retained.fillColors.includes("#123456"));
  assert.deepEqual(requested, ["/fonts/inter-semibold.woff"]);

  const restyled = await readPage(await exportPdfEdits(original, [{
    ...edits, style: { ...style, size: 22, family: "serif", bold: true },
  }]));
  const formatted = restyled.items.find(item => item.str === edits.text);
  assert.ok(formatted);
  assert.match(restyled.fontNames.get(formatted.fontName) ?? "", /Times-Bold/);
  assert.deepEqual(requested, ["/fonts/inter-semibold.woff"]);
});

test("export selects duplicate uploaded lines by page position and places added text and images", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([500, 500]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  page.drawText("Repeated phrase", { x: 40, y: 420, font, size: 12 });
  page.drawText("Repeated phrase", { x: 40, y: 320, font, size: 12 });
  const original = await document.save();
  const input = await readPage(original);
  const line = input.items.find(item => item.transform[5] === 320);
  assert.ok(line);
  const added = { pageNumber: 1, rotation: 0, x: 40, y: 250, maxWidth: 450 };
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSJkAAAAASUVORK5CYII="), character => character.charCodeAt(0));
  const edits: PdfPageEdit[] = [
    { id: "match", type: "replaceText", anchor: anchorFor(line), text: "Second line revised", style },
    { id: "note", type: "addText", point: added, style, text: "Added note" },
    { id: "image", type: "addImage", point: { ...added, y: 200 }, width: 20, height: 20, bytes: png, mimeType: "image/png" },
  ];
  const current = await readPage(await exportPdfEdits(original, edits));
  const repeated = current.items.filter(item => item.str === "Repeated phrase");
  assert.deepEqual(repeated.map(item => item.transform[5]), [420]);
  assert.ok(current.items.some(item => item.str === "Second line revised" && item.transform[5] === 320));
  assert.ok(current.items.some(item => item.str === "Added note" && item.transform[5] === 250));
  assert.ok(current.operators.includes(OPS.paintImageXObject));
});

test("an unverified source selection fails instead of painting a replacement", async () => {
  const original = new Uint8Array(await renderReplyPdf({ title: "Sample plan", text: "Keep this unchanged." }));
  const current = await readPage(original);
  const item = current.items.find(item => item.str === "Keep this unchanged.");
  assert.ok(item);
  const anchor = anchorFor(item);
  await assert.rejects(exportPdfEdits(original, [{
    id: "stale", type: "replaceText", style, text: "Invalid addition",
    anchor: { ...anchor, transform: [1, 0, 0, 1, 5, 5] },
  }]), /Could not safely replace/);
});

test("alternate text that could expose the original fails safely", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([500, 500]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const properties = document.context.obj({ ActualText: PDFString.of("Original text") });
  page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("Span"), properties]));
  page.drawText("Original text", { x: 40, y: 320, font, size: 12 });
  page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  const original = await document.save();
  const current = await readPage(original);
  const item = current.items.find(item => item.str === "Original text");
  assert.ok(item);
  await assert.rejects(exportPdfEdits(original, [{
    id: "marked", type: "replaceText", style, text: "New text", anchor: anchorFor(item),
  }]), /Could not safely replace/);
});

test("replacements cannot wrap or overlap the next source glyph", async () => {
  const original = new Uint8Array(await renderReplyPdf({ title: "Sample plan", text: "A shorter line." }));
  const current = await readPage(original);
  const item = current.items.find(item => item.str === "A shorter line.");
  assert.ok(item);
  const anchor = anchorFor(item, "shorter");
  await assert.rejects(exportPdfEdits(original, [{
    id: "too-wide", type: "replaceText", style, anchor, text: "Longer than the remaining gap",
  }]), /too long for this line/);
  const exported = await exportPdfEdits(original, [{
    id: "short", type: "replaceText", style, anchor, text: "A\nB",
  }]);
  const updated = await readPage(exported);
  assert.ok(updated.items.some(item => item.str === "A B" && item.transform[5] === anchor.y));
});

test("fillable text fields save their value and regenerated widget appearance", async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([500, 500]);
  const form = document.getForm();
  const field = form.createTextField("customer.name");
  field.addToPage(page, { x: 30, y: 350, width: 190, height: 28 });
  field.setText("Old customer");
  const locked = form.createTextField("customer.code");
  locked.addToPage(page, { x: 30, y: 295, width: 190, height: 28 });
  locked.setText("Locked");
  locked.enableReadOnly();
  const original = await document.save();

  const exported = await exportPdfEdits(original, [{ id: "field", type: "setFormText", name: "customer.name", text: "New customer" }]);
  const reopened = await PDFDocument.load(exported);
  const updated = reopened.getForm().getTextField("customer.name");
  assert.equal(updated.getText(), "New customer");
  assert.equal(updated.isReadOnly(), false);
  const [widget] = updated.acroField.getWidgets();
  const appearance = reopened.context.lookup(widget.getNormalAppearance());
  assert.ok(appearance instanceof PDFRawStream);
  const commands = new TextDecoder().decode(decodePDFRawStream(appearance).decode()).toLowerCase();
  assert.ok(commands.includes(Buffer.from("New customer").toString("hex")));
  assert.ok(!commands.includes(Buffer.from("Old customer").toString("hex")));
  await assert.rejects(exportPdfEdits(original, [{ id: "locked", type: "setFormText", name: "customer.code", text: "Changed" }]), /cannot be edited/);
});
