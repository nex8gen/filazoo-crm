export type PdfPagePoint = {
  pageNumber: number;
  /** Point in the source PDF's native user space. Text uses a baseline and images use a top-left corner. */
  x: number;
  y: number;
  rotation: number;
  maxWidth: number;
  maxHeight?: number;
};

export type PdfUserPoint = readonly [x: number, y: number];

export type PdfTextAnchor = PdfPagePoint & {
  itemIndex: number;
  itemText: string;
  /** Selected range in UTF-16 code units within itemText. */
  start: number;
  end: number;
  text: string;
  /** Caret position in the selected text after a tap. A range selection leaves it unset. */
  caret?: number;
  transform: readonly [number, number, number, number, number, number];
  /** The width of the full source text item, in PDF units. */
  width: number;
  selectedWidth: number;
  height: number;
  /** Top-left, top-right, bottom-left, bottom-right in PDF user space. */
  quad: readonly [PdfUserPoint, PdfUserPoint, PdfUserPoint, PdfUserPoint];
  fontName: string;
  fontSize: number;
  family: PdfTextStyle["family"];
  bold: boolean;
  italic: boolean;
  direction: string;
};

export type PdfTextStyle = {
  family: "sans" | "serif" | "mono";
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
};

export type PdfFormField = { name: string; value: string; charLimit?: number; multiline: boolean };

export type PdfPageEdit =
  | { id: string; type: "replaceText"; anchor: PdfTextAnchor; text: string; style: PdfTextStyle }
  | { id: string; type: "addText"; point: PdfPagePoint; text: string; style: PdfTextStyle }
  | { id: string; type: "addImage"; point: PdfPagePoint; width: number; height: number; bytes: Uint8Array; mimeType: "image/png" | "image/jpeg" }
  | { id: string; type: "setFormText"; name: string; text: string };
