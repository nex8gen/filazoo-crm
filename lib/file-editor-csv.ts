type CsvLineEnding = "\r\n" | "\n" | "\r";
type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be";
type CsvCell = { value: string; quoted?: boolean };
export type CsvRecord = { cells: readonly CsvCell[]; ending?: CsvLineEnding };
export type EditableCsv = {
  records: readonly CsvRecord[];
  bom?: CsvEncoding;
  lineEnding: CsvLineEnding;
  trailingLineEnding: boolean;
};

const bomBytes = {
  "utf-8": [0xef, 0xbb, 0xbf],
  "utf-16le": [0xff, 0xfe],
  "utf-16be": [0xfe, 0xff],
} as const;

export function parseFileEditorCsv(bytes: Uint8Array): EditableCsv {
  const bom = (Object.keys(bomBytes) as CsvEncoding[]).find(encoding => bomBytes[encoding].every((byte, index) => bytes[index] === byte));
  let text: string;
  try {
    text = new TextDecoder(bom ?? "utf-8", { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(bomBytes[bom].length) : bytes);
  } catch {
    throw new Error("This CSV uses an unsupported text encoding. Open a UTF-8 or Unicode CSV to edit it.");
  }

  const records: CsvRecord[] = [];
  let cells: CsvCell[] = [];
  let value = "";
  let state: "start" | "unquoted" | "quoted" | "closed" = "start";
  let lineEnding: CsvLineEnding | undefined;
  function endCell() {
    cells.push({ value, quoted: state === "closed" });
    value = "";
    state = "start";
  }

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (state === "quoted") {
      if (character === '"' && text[index + 1] === '"') {
        value += '"';
        index++;
      } else if (character === '"') {
        state = "closed";
      } else {
        value += character;
      }
      continue;
    }
    if (character === ",") {
      endCell();
    } else if (character === "\r" || character === "\n") {
      const ending = character === "\r" && text[index + 1] === "\n" ? "\r\n" : character;
      if (ending === "\r\n") index++;
      endCell();
      records.push({ cells, ending });
      cells = [];
      lineEnding ??= ending;
    } else if (character === '"' && state === "start") {
      state = "quoted";
    } else if (character === '"' || state === "closed") {
      throw new Error(`Check the quoting in CSV row ${records.length + 1}.`);
    } else {
      value += character;
      state = "unquoted";
    }
  }
  if (state === "quoted") throw new Error(`A quoted cell in CSV row ${records.length + 1} is missing its closing quote.`);
  if (state !== "start" || cells.length) {
    endCell();
    records.push({ cells });
  }
  return { records, bom, lineEnding: lineEnding ?? "\r\n", trailingLineEnding: Boolean(records.at(-1)?.ending) };
}

export function serializeFileEditorCsv({ records, bom, lineEnding, trailingLineEnding }: EditableCsv): Uint8Array<ArrayBuffer> {
  const text = records.map((record, index) => {
    const ending = index === records.length - 1 && !trailingLineEnding ? "" : record.ending ?? lineEnding;
    // A blank row must remain distinguishable from its neighboring separators.
    const ambiguousEmptyRecord = !ending || (ending === "\n" && index > 0 && (records[index - 1].ending ?? lineEnding) === "\r");
    const cells = record.cells.map(({ value, quoted }) => {
      return quoted || (!value && record.cells.length === 1 && ambiguousEmptyRecord) || /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    });
    return cells.join(",") + ending;
  }).join("");
  if (!bom || bom === "utf-8") return new TextEncoder().encode(bom ? `\uFEFF${text}` : text);

  const buffer = new Uint8Array(2 + text.length * 2);
  buffer.set(bomBytes[bom]);
  const view = new DataView(buffer.buffer);
  for (let index = 0; index < text.length; index++) {
    view.setUint16(2 + index * 2, text.charCodeAt(index), bom === "utf-16le");
  }
  return buffer;
}
