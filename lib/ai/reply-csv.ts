import type { ResponseSection } from "./response-presentation.ts";

type CsvCell = string | number | null;

const formulaPrefix = /^[\s\p{Cc}\p{Cf}]*[=+@-]/u;
const plainNumber = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

export function serializeReplyCsv(rows: readonly (readonly CsvCell[])[]): string {
  return "\uFEFF" + rows.map(row => row.map(value => {
    const text = value == null ? "" : String(value);
    // Quoting protects the cell boundary. An apostrophe also protects against
    // formula evaluation, including full-width formula prefixes in text.
    const safe = typeof value === "string" && !plainNumber.test(text) && formulaPrefix.test(text.normalize("NFKC")) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
}

function markdownRow(line: string): string[] | undefined {
  const row = line.trim();
  const cells: string[] = [];
  let cell = "";
  for (let index = 0; index < row.length; index++) {
    const character = row[index];
    if (character === "\\" && (row[index + 1] === "|" || row[index + 1] === "\\")) {
      cell += row[++index];
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  if (!cells.length) return undefined;
  if (row.startsWith("|")) cells.shift();
  if (cell || !row.endsWith("|")) cells.push(cell.trim());
  return cells;
}

function plainCell(value: string) {
  return value
    .replace(/!?\[([^\]\r\n]+)\]\([^()\r\n]+\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`/g, "$1$2$3")
    .replace(/<br\s*\/?>/gi, "\n");
}

function replyTable(lines: string[]) {
  for (let index = 0; index + 1 < lines.length; index++) {
    const header = markdownRow(lines[index]);
    const divider = markdownRow(lines[index + 1]);
    if (!header?.length || divider?.length !== header.length || !divider.every(cell => /^:?-+:?$/.test(cell))) continue;
    const rows = [header];
    for (const line of lines.slice(index + 2)) {
      const next = markdownRow(line);
      if (!next?.length) break;
      if (next.length > header.length) return undefined;
      rows.push(header.map((_, column) => next[column] ?? ""));
    }
    return rows.map(row => row.map(plainCell));
  }
}

/** Prefer verified record rows when supplied, otherwise export the reply's own content. */
export function replyCsv(markdown: string, section?: ResponseSection): string {
  if (section) return serializeReplyCsv([section.columns.map(column => column.label), ...section.rows.map(row => section.columns.map(column => row.cells[column.key] ?? null))]);
  const lines = markdown.split(/\r\n|\r|\n/);
  return serializeReplyCsv(replyTable(lines) ?? [["Response"], ...lines.map(line => line.trim()).filter(Boolean).map(line => [plainCell(line)])]);
}
