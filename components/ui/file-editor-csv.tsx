"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { parseFileEditorCsv, serializeFileEditorCsv, type CsvRecord, type EditableCsv } from "@/lib/file-editor-csv";

const rowsPerPage = 40;
const columnsPerPage = 12;
const emptyCell = { value: "" };
const normalizeTextareaValue = (value = "") => value.replace(/\r\n?/g, "\n");

function PageControls({ label, page, pageSize, total, setPage }: {
  label: string;
  page: number;
  pageSize: number;
  total: number;
  setPage: (page: number) => void;
}) {
  if (total <= pageSize) return null;
  const start = page * pageSize;
  return <div className="flex items-center gap-1 text-xs text-muted-foreground" role="group" aria-label={label}>
    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Previous ${label.toLowerCase()}`} disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
    <span aria-live="polite" className="whitespace-nowrap tabular-nums">{label} {start + 1}–{Math.min(start + pageSize, total)} of {total}</span>
    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Next ${label.toLowerCase()}`} disabled={start + pageSize >= total} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
  </div>;
}

export function FileEditorCsv({ bytes, name, onChange }: {
  bytes: Uint8Array;
  name: string;
  onChange: (getBytes: () => Uint8Array | Promise<Uint8Array>) => void;
}) {
  const [csv, setCsv] = useState<EditableCsv | Error>(() => {
    try {
      return parseFileEditorCsv(bytes);
    } catch (error) {
      return error instanceof Error ? error : new Error("This CSV could not be read.");
    }
  });
  const [rowPage, setRowPage] = useState(0);
  const [columnPage, setColumnPage] = useState(0);
  if (csv instanceof Error) return <p className="px-4 py-3 text-sm text-destructive" role="alert">{csv.message}</p>;

  const { records, bom, lineEnding, trailingLineEnding } = csv;
  const columnCount = records.reduce((count, row) => Math.max(count, row.cells.length), 0);
  const currentRowPage = Math.min(rowPage, Math.max(0, Math.ceil(records.length / rowsPerPage) - 1));
  const currentColumnPage = Math.min(columnPage, Math.max(0, Math.ceil(columnCount / columnsPerPage) - 1));
  const rowStart = currentRowPage * rowsPerPage;
  const columnStart = currentColumnPage * columnsPerPage;
  const columns = Array.from({ length: Math.min(columnsPerPage, columnCount - columnStart) }, (_, index) => columnStart + index);

  function commit(nextRecords: readonly CsvRecord[]) {
    const next = { records: nextRecords, bom, lineEnding, trailingLineEnding };
    setCsv(next);
    onChange(() => serializeFileEditorCsv(next));
  }

  function addRow() {
    commit([...records, { cells: Array.from({ length: Math.max(1, columnCount) }, () => emptyCell) }]);
    setRowPage(Math.floor(records.length / rowsPerPage));
  }

  function addColumn() {
    commit(records.length ? records.map(record => ({
      ...record,
      cells: Array.from({ length: columnCount + 1 }, (_, index) => record.cells[index] ?? emptyCell),
    })) : [{ cells: [emptyCell] }]);
    setColumnPage(Math.floor(columnCount / columnsPerPage));
  }

  function removeColumn(column: number) {
    commit(records.map(record => {
      if (column >= record.cells.length) return record;
      const cells = record.cells.filter((_, index) => index !== column);
      return { ...record, cells: cells.length ? cells : [emptyCell] };
    }));
  }

  function updateCell(row: number, column: number, value: string) {
    const record = records[row];
    const cell = record.cells[column];
    if (normalizeTextareaValue(cell?.value) === value) return;
    const ending = cell?.value.match(/\r\n|\r|\n/)?.[0] ?? lineEnding;
    const cells = Array.from({ length: Math.max(record.cells.length, column + 1) }, (_, index) => record.cells[index] ?? emptyCell);
    cells[column] = { ...cell, value: value.replaceAll("\n", ending) };
    const next = [...records];
    next[row] = { ...record, cells };
    commit(next);
  }

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-4">
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={addRow}><Plus />Add row</Button>
      <Button type="button" variant="outline" size="sm" onClick={addColumn}><Plus />Add column</Button>
    </div>
    {records.length ? <div className="min-h-0 max-h-[min(55dvh,42rem)] flex-1 overflow-auto overscroll-contain rounded-lg border border-border bg-background" tabIndex={0} role="region" aria-label={`CSV editor for ${name}`}>
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="border-b border-e border-border px-2 py-1.5 text-start font-medium">Row</th>
            {columns.map(column => <th key={column} scope="col" className="w-40 min-w-36 border-b border-e border-border px-2 py-1.5 text-start font-medium">
              <div className="flex items-center justify-between gap-2">
                <span>Column {column + 1}</span>
                {columnCount > 1 ? <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove column ${column + 1}`} title={`Remove column ${column + 1}`} onClick={() => removeColumn(column)}><X /></Button> : null}
              </div>
            </th>)}
          </tr>
        </thead>
        <tbody>
          {records.slice(rowStart, rowStart + rowsPerPage).map(({ cells }, index) => {
            const row = rowStart + index;
            return <tr key={row}>
              <th scope="row" className="border-b border-e border-border bg-muted/40 px-2 align-top text-xs font-medium text-muted-foreground">
                <div className="flex items-center justify-between gap-2 py-1">
                  <span className="tabular-nums">{row + 1}</span>
                  <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove row ${row + 1}`} title={`Remove row ${row + 1}`} onClick={() => commit(records.filter((_, index) => index !== row))}><X /></Button>
                </div>
              </th>
              {columns.map(column => <td key={column} className="min-w-36 border-b border-e border-border p-0.5 align-top">
                <Textarea
                  aria-label={`Row ${row + 1}, column ${column + 1}`}
                  className="min-h-8 min-w-32 resize-none rounded-sm border-transparent px-2 py-1 text-sm leading-5 focus-visible:ring-1"
                  rows={1}
                  spellCheck={false}
                  data-no-translate
                  value={normalizeTextareaValue(cells[column]?.value)}
                  onChange={event => updateCell(row, column, event.target.value)}
                />
              </td>)}
            </tr>;
          })}
        </tbody>
      </table>
    </div> : <p className="text-sm text-muted-foreground">This CSV is empty.</p>}
    <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 empty:hidden">
      <PageControls label="Rows" page={currentRowPage} pageSize={rowsPerPage} total={records.length} setPage={setRowPage} />
      <PageControls label="Columns" page={currentColumnPage} pageSize={columnsPerPage} total={columnCount} setPage={setColumnPage} />
    </footer>
  </div>;
}
