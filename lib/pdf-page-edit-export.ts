import {
  decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObjectParser,
  PDFRawStream, PDFRef, PDFString, PDFTextField, rgb, StandardFonts, type PDFPage, type PDFFont,
} from "@cantoo/pdf-lib";
import type { PDFPageProxy } from "pdfjs-dist";
import type { PdfPageEdit, PdfPagePoint, PdfTextAnchor, PdfTextStyle } from "./pdf-page-edit";

type Matrix = readonly [number, number, number, number, number, number];
type Span = { start: number; end: number };
type Operator = Span & { name: string; operands: Span[] };
type Content = { bytes: Uint8Array; reference: PDFRef; page: PDFPage };
type Part = { bytes: Uint8Array; adjustment: number; remove?: boolean } | number;
type Show = { content: Content; operator: Operator; parts: Part[] };
type Glyph = { text: string; transform: Matrix; part: Exclude<Part, number>; show: Show; editable: boolean };
type PdfJsGlyph = { unicode: string; width: number; vmetric?: number[] };
type Graphics = { ctm: Matrix; font?: PDFName; size: number; leading: number; char: number; word: number; scale: number; rise: number; mode: number };
type Replacement = Extract<PdfPageEdit, { type: "replaceText" }>;

const identity: Matrix = [1, 0, 0, 1, 0, 0];
const key = (value: string) => PDFName.of(value);
const unsupported = () => new Error("Could not safely replace the selected PDF text. Try a different text selection.");
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const offset = (matrix: Matrix, x: number, y: number) => multiply(matrix, [1, 0, 0, 1, x, y]);
const textDecoder = new TextDecoder("windows-1252");
const whitespace = /[\x00\t\n\f\r ]/;
const separator = /[\x00\t\n\f\r ()<>\[\]{}/%]/;
const numeric = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;

/** Locate source operand bytes. Untouched stream bytes are copied exactly. */
function* contentOperators(bytes: Uint8Array): Generator<Operator> {
  const text = textDecoder.decode(bytes);
  const nested: string[] = [];
  let operands: Span[] = [];
  let open = 0;
  let end = 0;
  while (end < text.length) {
    const start = end;
    const character = text[end++];
    if (whitespace.test(character)) continue;
    if (character === "%") {
      while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end++;
      continue;
    }
    if (character === "[" || (character === "<" && text[end] === "<")) {
      if (nested.length === 0) open = start;
      if (character === "<") end++;
      nested.push(character === "[" ? "]" : ">>");
      continue;
    }
    if (character === "]" || character === ">") {
      const closing = character === "]" ? "]" : text[end++] === ">" ? ">>" : "";
      if (nested.pop() !== closing) throw unsupported();
      if (nested.length === 0) operands.push({ start: open, end });
      continue;
    }
    if (character === "(") {
      let depth = 1;
      while (end < text.length && depth > 0) {
        const next = text[end++];
        if (next === "\\") end++;
        if (next === "(") depth++;
        if (next === ")") depth--;
      }
      if (depth !== 0) throw unsupported();
    } else if (character === "<") {
      const closing = text.indexOf(">", end);
      if (closing < 0) throw unsupported();
      end = closing + 1;
    } else {
      if (separator.test(character) && character !== "/") throw unsupported();
      while (end < text.length && !separator.test(text[end])) end++;
      const value = text.slice(start, end);
      if (nested.length === 0 && character !== "/" && !numeric.test(value) && !["true", "false", "null"].includes(value)) {
        // Inline images can contain arbitrary binary data, including looks-like-text sequences.
        if (value === "BI") throw unsupported();
        yield { name: value, start: operands[0]?.start ?? start, end, operands };
        operands = [];
        continue;
      }
    }
    if (nested.length === 0) operands.push({ start, end });
  }
  if (operands.length || nested.length) throw unsupported();
}

function pageContents(page: PDFPage) {
  const contents = page.node.Contents();
  if (!contents) return [];
  if (contents instanceof PDFArray) return contents.asArray();
  return [page.node.get(key("Contents"))];
}

function interpretedText(list: Awaited<ReturnType<PDFPageProxy["getOperatorList"]>>, ops: Record<string, number>) {
  const result: Array<Array<PdfJsGlyph | number>> = [];
  let formDepth = 0;
  for (let index = 0; index < list.fnArray.length; index++) {
    const op = list.fnArray[index];
    if (op === ops.paintFormXObjectBegin) formDepth++;
    if (op === ops.paintFormXObjectEnd) formDepth--;
    if (formDepth === 0 && op === ops.showText) result.push(list.argsArray[index][0]);
  }
  return result;
}

function pageGlyphs(contents: Content[], interpreted: Array<Array<PdfJsGlyph | number>>) {
  const glyphs: Glyph[] = [];
  const stack: Graphics[] = [];
  const alternateText: boolean[] = [];
  let graphics: Graphics = { ctm: identity, size: 0, leading: 0, char: 0, word: 0, scale: 1, rise: 0, mode: 0 };
  let textMatrix = identity;
  let lineMatrix = identity;
  let inText = false;
  let showIndex = 0;
  for (const content of contents) {
    const { bytes, page } = content;
    const context = page.doc.context;
    const resources = page.node.Resources();
    const fonts = resources?.lookupMaybe(key("Font"), PDFDict);
    for (const operator of contentOperators(bytes)) {
      const args = () => operator.operands.map(({ start, end }) => PDFObjectParser.forBytes(bytes.subarray(start, end), context).parseObject());
      const numbers = (count: number) => {
        const values = args();
        if (values.length !== count || !values.every((value): value is PDFNumber => value instanceof PDFNumber && Number.isFinite(value.asNumber()))) throw unsupported();
        return values.map(value => value.asNumber());
      };
      const nextLine = () => { textMatrix = lineMatrix = offset(lineMatrix, 0, -graphics.leading); };
      switch (operator.name) {
        case "q": stack.push({ ...graphics }); break;
        case "Q": {
          const previous = stack.pop();
          if (!previous) throw unsupported();
          graphics = previous;
          break;
        }
        case "cm": graphics.ctm = multiply(graphics.ctm, numbers(6) as unknown as Matrix); break;
        case "BMC": alternateText.push(false); break;
        case "BDC": {
          const [, operand] = args();
          const properties = operand instanceof PDFName ? resources?.lookupMaybe(key("Properties"), PDFDict)?.lookupMaybe(operand, PDFDict) : operand;
          alternateText.push(properties instanceof PDFDict && properties.has(key("ActualText")));
          break;
        }
        case "EMC":
          if (alternateText.pop() === undefined) throw unsupported();
          break;
        case "gs": {
          const [name] = args();
          if (!(name instanceof PDFName)) throw unsupported();
          const state = resources?.lookupMaybe(key("ExtGState"), PDFDict)?.lookupMaybe(name, PDFDict);
          if (state?.has(key("Font"))) throw unsupported();
          break;
        }
        case "BT": textMatrix = lineMatrix = identity; inText = true; break;
        case "ET": inText = false; break;
        case "Tm": textMatrix = lineMatrix = numbers(6) as unknown as Matrix; break;
        case "Td":
        case "TD": {
          const [x, y] = numbers(2);
          if (operator.name === "TD") graphics.leading = -y;
          textMatrix = lineMatrix = offset(lineMatrix, x, y);
          break;
        }
        case "T*": nextLine(); break;
        case "Tc": graphics.char = numbers(1)[0]; break;
        case "Tw": graphics.word = numbers(1)[0]; break;
        case "Tz": graphics.scale = numbers(1)[0] / 100; break;
        case "TL": graphics.leading = numbers(1)[0]; break;
        case "Ts": graphics.rise = numbers(1)[0]; break;
        case "Tr": graphics.mode = numbers(1)[0]; break;
        case "Tf": {
          const [font, size] = args();
          if (!(font instanceof PDFName) || !(size instanceof PDFNumber)) throw unsupported();
          graphics.font = font;
          graphics.size = size.asNumber();
          break;
        }
        case "'":
        case '"':
        case "Tj":
        case "TJ": {
          if (!inText || !graphics.font || graphics.size <= 0 || graphics.scale <= 0) throw unsupported();
          const font = fonts?.lookupMaybe(graphics.font, PDFDict);
          const subtype = font?.lookupMaybe(key("Subtype"), PDFName);
          const encoding = font?.get(key("Encoding"));
          const charBytes = subtype === key("Type0") && encoding === key("Identity-H") ? 2
            : subtype && ["Type1", "MMType1", "TrueType"].some(value => subtype === key(value)) ? 1 : 0;
          if (!charBytes) throw unsupported();
          const [first, second, third] = args();
          const parts = first instanceof PDFArray ? first.asArray() : [operator.name === '"' ? third : first];
          if (operator.name === '"') {
            if (!(first instanceof PDFNumber) || !(second instanceof PDFNumber)) throw unsupported();
            graphics.word = first.asNumber();
            graphics.char = second.asNumber();
          }
          if (operator.name === "'" || operator.name === '"') nextLine();
          const interpretedParts = interpreted[showIndex++];
          if (!interpretedParts) throw unsupported();
          const show: Show = { content, operator, parts: [] };
          let position = 0;
          for (const part of parts) {
            if (part instanceof PDFNumber) {
              const advance = part.asNumber();
              if (interpretedParts[position++] !== advance) throw unsupported();
              show.parts.push(advance);
              textMatrix = offset(textMatrix, -advance * graphics.size * graphics.scale / 1000, 0);
              continue;
            }
            if (!(part instanceof PDFHexString || part instanceof PDFString)) throw unsupported();
            const glyphBytes = part.asBytes();
            if (glyphBytes.length % charBytes) throw unsupported();
            for (let start = 0; start < glyphBytes.length; start += charBytes) {
              const char = interpretedParts[position++];
              if (!char || typeof char === "number" || char.vmetric || !Number.isFinite(char.width)) throw unsupported();
              const wordSpacing = charBytes === 1 && glyphBytes[start] === 32 ? graphics.word : 0;
              const advance = char.width + 1000 * (graphics.char + wordSpacing) / graphics.size;
              const glyphPart = { bytes: glyphBytes.subarray(start, start + charBytes), adjustment: -advance };
              const transform = multiply(multiply(graphics.ctm, textMatrix), [graphics.size * graphics.scale, 0, 0, graphics.size, 0, graphics.rise]);
              show.parts.push(glyphPart);
              glyphs.push({ text: char.unicode, transform, part: glyphPart, show,
                editable: graphics.mode < 3 && !alternateText.includes(true) && (operator.name === "Tj" || operator.name === "TJ") });
              textMatrix = offset(textMatrix, advance * graphics.size * graphics.scale / 1000, 0);
            }
          }
          if (position !== interpretedParts.length) throw unsupported();
          break;
        }
      }
    }
  }
  if (showIndex !== interpreted.length || inText || stack.length || alternateText.length) throw unsupported();
  return glyphs;
}

function matchGlyphs(glyphs: Glyph[], anchor: PdfTextAnchor) {
  if (anchor.direction !== "ltr" || !(anchor.start >= 0 && anchor.end > anchor.start && anchor.end <= anchor.itemText.length)
    || anchor.itemText.slice(anchor.start, anchor.end) !== anchor.text) throw unsupported();
  const [a, b, c, d, x, y] = anchor.transform;
  const size = Math.hypot(a, b);
  if (!Number.isFinite(size) || size <= 0) throw unsupported();
  const matches: Glyph[][] = [];
  for (let index = 0; index < glyphs.length; index++) {
    const origin = glyphs[index].transform;
    if (Math.hypot(origin[4] - x, origin[5] - y) > 0.2) continue;
    let text = "";
    const selected: Glyph[] = [];
    let valid = true;
    for (const glyph of glyphs.slice(index)) {
      const m = glyph.transform;
      const distance = ((m[4] - x) * -b + (m[5] - y) * a) / size;
      if (Math.abs(distance) > 0.2 || [a, b, c, d].some((value, i) => Math.abs(m[i] - value) > 0.2)) break;
      const end = text.length + glyph.text.length;
      if (end > anchor.start && text.length < anchor.end) {
        if (!glyph.text || !glyph.editable || text.length < anchor.start || end > anchor.end) valid = false;
        selected.push(glyph);
      }
      text += glyph.text;
      if (!anchor.itemText.startsWith(text)) break;
      if (text === anchor.itemText) {
        if (valid && selected.length) matches.push(selected);
        break;
      }
    }
  }
  if (matches.length !== 1 || matches[0].some(glyph => glyph.part.remove)) throw unsupported();
  return matches[0];
}

function availableLineWidth(glyphs: Glyph[], selected: Glyph[], anchor: PdfTextAnchor, page: PDFPage) {
  const [a, b, , , x, y] = selected[0].transform;
  const size = Math.hypot(a, b);
  const directionX = a / size;
  const directionY = b / size;
  const crop = page.getCropBox();
  const distanceToEdge = (start: number, direction: number, low: number, high: number) =>
    Math.abs(direction) < 1e-6 ? Infinity : ((direction > 0 ? high : low) - start) / direction;
  const pageBoundary = Math.min(
    distanceToEdge(x, directionX, crop.x, crop.x + crop.width),
    distanceToEdge(y, directionY, crop.y, crop.y + crop.height),
  );
  let width = Math.min(pageBoundary, anchor.maxWidth);
  const selection = new Set(selected);
  for (const glyph of glyphs) {
    if (selection.has(glyph) || !glyph.text.trim()) continue;
    const distanceX = glyph.transform[4] - x;
    const distanceY = glyph.transform[5] - y;
    const perpendicular = distanceY * directionX - distanceX * directionY;
    const along = distanceX * directionX + distanceY * directionY;
    if (Math.abs(perpendicular) <= 0.2 && along > 0.2) width = Math.min(width, along);
  }
  return width;
}

function showBytes(parts: Part[]) {
  const commands: string[] = [];
  let encoded = "";
  const flush = () => {
    if (encoded) commands.push(`<${encoded}>`);
    encoded = "";
  };
  for (const part of parts) {
    if (typeof part === "number" || part.remove) {
      flush();
      const adjustment = typeof part === "number" ? part : part.adjustment;
      commands.push(adjustment.toFixed(7).replace(/\.?0+$/, "") || "0");
    } else for (const byte of part.bytes) encoded += byte.toString(16).padStart(2, "0");
  }
  flush();
  return new TextEncoder().encode(`[${commands.join(" ")}] TJ`);
}

function replaceContent(doc: PDFDocument, changed: Set<Show>) {
  const byContent = new Map<Content, Show[]>();
  for (const show of changed) {
    const shows = byContent.get(show.content) ?? [];
    shows.push(show);
    byContent.set(show.content, shows);
  }
  for (const [{ bytes, reference }, shows] of byContent) {
    const segments: Uint8Array[] = [];
    let last = 0;
    for (const { operator, parts } of shows.sort((a, b) => a.operator.start - b.operator.start)) {
      segments.push(bytes.subarray(last, operator.start), showBytes(parts));
      last = operator.end;
    }
    segments.push(bytes.subarray(last));
    const modified = new Uint8Array(segments.reduce((total, segment) => total + segment.length, 0));
    let written = 0;
    for (const segment of segments) {
      modified.set(segment, written);
      written += segment.length;
    }
    // Updating the same reference removes the original text operand from the saved PDF.
    doc.context.assign(reference, doc.context.flateStream(modified));
  }
}

async function removeSelectedGlyphs(doc: PDFDocument, bytes: Uint8Array, replacements: Replacement[]) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const browser = typeof window !== "undefined";
  if (browser) pdfjs.GlobalWorkerOptions.workerSrc = `/api/documents/pdf-worker?v=${pdfjs.version}&build=legacy`;
  const task = pdfjs.getDocument({ data: bytes.slice(), disableWorkerRendering: true, ...(browser ? {
    cMapUrl: "/api/documents/pdf-assets/cmaps/", cMapPacked: true,
    standardFontDataUrl: "/api/documents/pdf-assets/standard_fonts/", wasmUrl: "/api/documents/pdf-assets/wasm/",
  } : { useSystemFonts: true }) });
  const changed = new Set<Show>();
  const origins = new Map<string, PdfPagePoint>();
  const byPage = Map.groupBy(replacements, edit => edit.anchor.pageNumber);
  const references = new Map<PDFRef, number>();
  for (const page of doc.getPages()) {
    for (const ref of pageContents(page)) {
      if (ref instanceof PDFRef) references.set(ref, (references.get(ref) ?? 0) + 1);
    }
  }
  try {
    const original = await task.promise;
    for (const [number, edits] of byPage) {
      const page = doc.getPage(number - 1);
      const contents = pageContents(page).map(reference => {
        if (!(reference instanceof PDFRef)) throw unsupported();
        const stream = doc.context.lookup(reference);
        if (!(stream instanceof PDFRawStream) || stream.dict.get(key("Type"))) throw unsupported();
        return { bytes: decodePDFRawStream(stream).decode(), reference, page };
      });
      const list = await (await original.getPage(number)).getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
      const glyphs = pageGlyphs(contents, interpretedText(list, pdfjs.OPS));
      for (const { id, anchor } of edits) {
        const selected = matchGlyphs(glyphs, anchor);
        const first = selected[0].transform;
        origins.set(id, { ...anchor, x: first[4], y: first[5], maxWidth: availableLineWidth(glyphs, selected, anchor, page) });
        for (const glyph of selected) {
          if (references.get(glyph.show.content.reference) !== 1) throw unsupported();
          glyph.part.remove = true;
          changed.add(glyph.show);
        }
      }
    }
    replaceContent(doc, changed);
    return origins;
  } finally { await task.destroy(); }
}

const styleFonts = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};
const interFontAssets = {
  regular: "inter-regular.woff",
  semibold: "inter-semibold.woff",
  bold: "inter-bold.woff",
} as const;

function retainedInterAsset(anchor: PdfTextAnchor, style: PdfTextStyle) {
  if (style.family !== anchor.family || style.bold !== anchor.bold || style.italic !== anchor.italic) return;
  const match = /^(?:[a-z]{6}\+)?inter-(regular|semibold|bold)(?:-\d+)?$/i.exec(anchor.fontName.trim());
  return match ? interFontAssets[match[1].toLowerCase() as keyof typeof interFontAssets] : undefined;
}

/** Rebuild an edited copy. A selection that cannot be mapped to source glyphs fails before export. */
export async function exportPdfEdits(bytes: Uint8Array, edits: readonly PdfPageEdit[]): Promise<Uint8Array> {
  if (!edits.length) return bytes;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const replacements = edits.filter(edit => edit.type === "replaceText");
  const origins = replacements.length ? await removeSelectedGlyphs(doc, bytes, replacements) : new Map<string, PdfPagePoint>();
  const fonts = new Map<string, PDFFont>();
  async function bundledFont(asset: string) {
    const existing = fonts.get(asset);
    if (existing) return existing;
    const [response, fontkit] = await Promise.all([fetch(`/fonts/${asset}`), import("fontkit")]);
    if (!response.ok) throw new Error("Could not load a font for the edited PDF text.");
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(await response.arrayBuffer(), { subset: true });
    fonts.set(asset, font);
    return font;
  }
  async function fontFor(style: Pick<PdfTextStyle, "family" | "bold" | "italic">, text: string, interAsset?: string) {
    const characters = Array.from(text.replace(/[\t\r\n]/g, ""), character => character.codePointAt(0)!);
    const supportsText = (font: PDFFont) => {
      const supported = new Set(font.getCharacterSet());
      return characters.every(character => supported.has(character));
    };
    if (interAsset) {
      const originalFace = await bundledFont(interAsset);
      if (supportsText(originalFace)) return originalFace;
    }
    const name = styleFonts[style.family][Number(style.bold) + 2 * Number(style.italic)];
    const font = fonts.get(name) ?? await doc.embedFont(name);
    fonts.set(name, font);
    if (supportsText(font)) return font;
    const fallback = await bundledFont("noto-sans-sc-regular.otf");
    if (!supportsText(fallback)) throw new Error("The PDF font could not render characters in the edited text.");
    return fallback;
  }

  for (const edit of edits) {
    if (edit.type === "setFormText") {
      const field = doc.getForm().getFieldMaybe(edit.name);
      if (!(field instanceof PDFTextField) || field.isReadOnly()) throw new Error("This PDF form field cannot be edited.");
      field.setText(edit.text);
      field.updateAppearances(await fontFor({ family: "sans", bold: false, italic: false }, edit.text));
      continue;
    }
    const point = edit.type === "replaceText" ? origins.get(edit.id) : edit.point;
    if (!point) throw unsupported();
    const page = doc.getPage(point.pageNumber - 1);
    const rotation = degrees(point.rotation);
    if (edit.type === "addImage") {
      const image = await (edit.mimeType === "image/png" ? doc.embedPng(edit.bytes) : doc.embedJpg(edit.bytes));
      const radians = point.rotation * Math.PI / 180;
      page.drawImage(image, { x: point.x + Math.sin(radians) * edit.height, y: point.y - Math.cos(radians) * edit.height,
        width: edit.width, height: edit.height, rotate: rotation });
    } else if (edit.text.trim()) {
      const text = edit.type === "replaceText" ? edit.text.replace(/[\t\r\n\f\v]+/g, " ").trim() : edit.text;
      const interAsset = edit.type === "replaceText" ? retainedInterAsset(edit.anchor, edit.style) : undefined;
      const font = await fontFor(edit.style, text, interAsset);
      const colorHex = edit.style.color.replace(/^#/, "");
      const color = /^[0-9a-f]{6}$/i.test(colorHex) ? Number.parseInt(colorHex, 16) : 0;
      const size = edit.style.size;
      if (edit.type === "replaceText" && !(font.widthOfTextAtSize(text, size) <= point.maxWidth + 0.01)) {
        throw new Error("The edited text is too long for this line. Shorten it or lower the font size.");
      }
      page.drawText(text, { x: point.x, y: point.y, rotate: rotation, font, size, lineHeight: size * 1.2,
        ...(edit.type === "addText" && point.maxWidth > 0 ? { maxWidth: point.maxWidth } : {}),
        color: rgb((color >> 16) / 255, (color >> 8 & 255) / 255, (color & 255) / 255) });
    }
  }
  return doc.save({ updateFieldAppearances: false });
}
