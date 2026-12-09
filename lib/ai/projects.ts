import { z } from "zod";

export const aiProjectNameLimit = 80;
export const aiProjectInstructionsLimit = 8_000;
export const aiProjectResourceNameLimit = 160;
export const aiProjectResourceContentLimit = 12_000;
export const aiProjectResourceUrlLimit = 2_000;
export const aiProjectResourceFileBytes = 1_500_000;
export const aiProjectResourceLimit = 10;
export const aiProjectModelFileLimit = 2;

const plainText = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/u;
const singleLine = /^[^\u0000-\u001f\u007f]*$/u;
export const aiProjectNameSchema = z.string().trim().min(1).max(aiProjectNameLimit).regex(singleLine);
export const aiProjectInstructionsSchema = z.string().trim().max(aiProjectInstructionsLimit).regex(plainText);
export const aiProjectResourceNameSchema = z.string().trim().min(1).max(aiProjectResourceNameLimit).regex(singleLine);
const resourceContent = z.string().trim().max(aiProjectResourceContentLimit).regex(plainText);
const resourceUrl = z.string().trim().min(1).max(aiProjectResourceUrlLimit).regex(singleLine).transform((value, ctx) => {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= aiProjectResourceUrlLimit) return url.href;
  } catch { /* Report a validation issue below. */ }
  ctx.addIssue({ code: "custom", message: "Enter an HTTP or HTTPS link." });
  return z.NEVER;
});
export const aiProjectResourceInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("note"), name: aiProjectResourceNameSchema, content: resourceContent.min(1) }),
  z.strictObject({ kind: z.literal("link"), name: aiProjectResourceNameSchema, url: resourceUrl, content: resourceContent.optional() }),
]);

export const aiProjectFileTypes: Readonly<Record<string, string>> = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet", odp: "application/vnd.oasis.opendocument.presentation",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values", json: "application/json",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
};
export const aiProjectResourceFileAccept = Object.keys(aiProjectFileTypes).map(extension => `.${extension}`).join(",");
export function isAiProjectBinaryType(mediaType: string) {
  return ["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mediaType);
}

export type AiProject = { id: string; name: string };
export type AiProjectResourceInput = z.infer<typeof aiProjectResourceInputSchema>;
export type AiProjectResource = AiProjectResourceInput & { id: string } | {
  id: string;
  name: string;
  kind: "file";
  mediaType: string;
  size: number;
  content?: string;
};
export type AiProjectDetail = AiProject & { instructions: string; resources: AiProjectResource[] };
