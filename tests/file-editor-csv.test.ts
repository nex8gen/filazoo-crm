import assert from "node:assert/strict";
import test from "node:test";
import { parseFileEditorCsv, serializeFileEditorCsv } from "../lib/file-editor-csv.ts";

const encode = (text: string) => new TextEncoder().encode(text);

test("editable CSV round-trips quoted cells, mixed newlines, and a UTF-8 BOM", () => {
  const source = encode('\uFEFFsku,"name",notes\r\n0100,"A, B","She said ""yes"".\r\nNext line."\n\r1002,"",');
  const csv = parseFileEditorCsv(source);
  assert.deepEqual(csv.records.map(record => record.cells.map(cell => cell.value)), [
    ["sku", "name", "notes"],
    ["0100", "A, B", 'She said "yes".\r\nNext line.'],
    [""],
    ["1002", "", ""],
  ]);
  assert.equal(csv.lineEnding, "\r\n");
  assert.equal(csv.trailingLineEnding, false);
  assert.deepEqual(serializeFileEditorCsv(csv), source);

  const edited = { ...csv, records: [...csv.records, { cells: [{ value: 'new,"quoted"' }, { value: "line\n2" }] }] };
  assert.equal(new TextDecoder("utf-8", { ignoreBOM: true }).decode(serializeFileEditorCsv(edited)),
    '\uFEFFsku,"name",notes\r\n0100,"A, B","She said ""yes"".\r\nNext line."\n\r1002,"",\r\n"new,""quoted""","line\n2"');
});

test("editable CSV preserves trailing separators, blank records, and BOM-marked UTF-16", () => {
  const text = "说明,名称\r\n\r\n产品,🧵\r\n";
  for (const littleEndian of [true, false]) {
    const bytes = new Uint8Array(2 + text.length * 2);
    const data = new DataView(bytes.buffer);
    data.setUint16(0, 0xfeff, littleEndian);
    for (let index = 0; index < text.length; index++) data.setUint16(2 + index * 2, text.charCodeAt(index), littleEndian);

    const csv = parseFileEditorCsv(bytes);
    assert.deepEqual(csv.records.map(record => record.cells.map(cell => cell.value)), [["说明", "名称"], [""], ["产品", "🧵"]]);
    assert.equal(csv.trailingLineEnding, true);
    assert.deepEqual(serializeFileEditorCsv(csv), bytes);
  }
});

test("editable CSV distinguishes empty files from an empty final cell and rejects broken quotes", () => {
  const empty = parseFileEditorCsv(encode(""));
  assert.equal(empty.records.length, 0);
  assert.deepEqual(serializeFileEditorCsv(empty), encode(""));
  const oneEmptyCell = { ...empty, records: [{ cells: [{ value: "" }] }] };
  assert.deepEqual(serializeFileEditorCsv(oneEmptyCell), encode('""'));
  assert.equal(parseFileEditorCsv(serializeFileEditorCsv(oneEmptyCell)).records.length, 1);
  const mixed = parseFileEditorCsv(encode("first\rsecond\n"));
  const cleared = { ...mixed, records: [mixed.records[0], { ...mixed.records[1], cells: [{ value: "" }] }] };
  assert.deepEqual(serializeFileEditorCsv(cleared), encode('first\r""\n'));
  assert.throws(() => parseFileEditorCsv(encode('row\r\n"unclosed')), /row 2.*closing quote/);
  assert.throws(() => parseFileEditorCsv(encode('"closed"suffix,next')), /quoting.*row 1/);
  assert.throws(() => parseFileEditorCsv(Uint8Array.of(0x80)), /unsupported text encoding/);
});
