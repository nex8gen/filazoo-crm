export type EditableFileFormat = "pdf" | "docx" | "csv";

export type FileEditorSource = { name: string } & (
  | { kind: "library"; format: EditableFileFormat; id: string }
  | { kind: "reply"; format: "pdf" | "csv"; path: string }
  | { kind: "inline"; format: EditableFileFormat; inlineFile: string }
);

export const fileEditorMediaTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  csv: "text/csv",
} satisfies Record<EditableFileFormat, string>;

export function editableFileFormat(name: string, mime: string): EditableFileFormat | undefined {
  const type = mime.split(";")[0].toLowerCase().trim();
  if (type === fileEditorMediaTypes.pdf) return "pdf";
  if (type === fileEditorMediaTypes.docx) return "docx";
  if (type === fileEditorMediaTypes.csv || type === "application/csv") return "csv";
  if (!type || type === "application/octet-stream" || type === "application/vnd.ms-excel" || type === "text/plain") {
    if (/\.csv$/i.test(name)) return "csv";
    if (type === "application/octet-stream" || !type) {
      if (/\.docx$/i.test(name)) return "docx";
      if (/\.pdf$/i.test(name)) return "pdf";
    }
  }
}

export function editedCopyName(name: string, format: EditableFileFormat) {
  const base = name.replace(/\.(pdf|docx|csv)$/i, "").trim() || "Document";
  return `${base.slice(0, 180)} - edited.${format}`;
}

export class FileAccessError extends Error {}

export async function fetchEditorFile(url: string, signal: AbortSignal, options?: RequestInit) {
  const response = await fetch(url, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]), cache: "no-store" });
  if ([401, 403, 404, 410].includes(response.status)) throw new FileAccessError("This file is no longer available.");
  if (!response.ok) {
    const result = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(typeof result?.error === "string" && result.error.length < 300 ? result.error : "Could not open this file. Try again.");
  }
  return response;
}

export async function libraryEditorFileUrl(id: string, signal: AbortSignal): Promise<string> {
  const response = await fetchEditorFile(`/api/documents/${encodeURIComponent(id)}`, signal);
  const result = await response.json();
  if (typeof result?.url !== "string" || !result.url) throw new Error("Could not open this file.");
  return result.url;
}

export async function authorizeEditorFile(source: FileEditorSource, signal: AbortSignal) {
  if (source.kind === "library") await libraryEditorFileUrl(source.id, signal);
  if (source.kind === "reply") {
    const response = await fetchEditorFile(source.path, signal);
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    await response.body?.cancel();
    if (type !== fileEditorMediaTypes[source.format]) throw new Error("Could not verify access to this file.");
  }
}

export async function readEditorFile(source: FileEditorSource, signal: AbortSignal) {
  if (source.kind === "inline") return Uint8Array.from(atob(source.inlineFile), value => value.charCodeAt(0));
  const url = source.kind === "library" ? await libraryEditorFileUrl(source.id, signal) : source.path;
  const response = await fetchEditorFile(url, signal);
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (source.kind === "reply" && type !== fileEditorMediaTypes[source.format]) throw new Error("Could not open this file.");
  return new Uint8Array(await response.arrayBuffer());
}

export function downloadEditorCopy(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
