import { z } from "zod";
import { isCustomerCreationRequest, isInvoiceCreationRequest } from "./assistant-intent.ts";
import { parseResponsePresentation } from "./response-presentation.ts";

export const MAX_REPLY_FILE_CHARS = 32_000;
export const replyFileFormatSchema = z.enum(["pdf", "csv"]);
export type ReplyFileFormat = z.infer<typeof replyFileFormatSchema>;
export const replyFileFormatsSchema = z.array(replyFileFormatSchema).min(1).max(2).refine(formats => new Set(formats).size === formats.length);

const replyFilesSchema = z.object({
  title: z.string().trim().min(1).max(120),
  formats: replyFileFormatsSchema,
  requestId: z.uuid().optional(),
  csvSource: z.literal("reply").optional(),
}).strict();
export type ReplyFiles = z.infer<typeof replyFilesSchema>;

export function parseReplyFiles(value: unknown): ReplyFiles | undefined {
  return replyFilesSchema.safeParse(value).data;
}

export function replyFileName(title: string, format: ReplyFileFormat) {
  const slug = title.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug.slice(0, 80).replace(/-$/, "") || "newai-report"}.${format}`;
}

export function replyFileSection(presentation: unknown) {
  return parseResponsePresentation(presentation)?.sections.find(section => section.rows.length > 0);
}

const formatPattern = /\b(?:pdf|csv)\b/gi;
const directFormat = "\\.?(?:pdf|csv)(?:\\s*(?:and|or|plus|,|/|&|和|或|、)\\s*(?:an?\\s+)?\\.?(?:pdf|csv))*";
const formatDestination = new RegExp(`(?:\\b(?:as|to|into|in)\\s+|(?:为|成|為)\\s*)(?:an?\\s+)?(${directFormat})\\b`, "gi");
const directOutput = new RegExp(`(?:\\b(?:create|generate|make|produce|prepare|write|build|export|download|save|get|give|provide|send me)\\s+(?:(?:me|us|a|an|the|another|both|new|downloadable|printable)\\s+)*|(?:生成|导出|匯出|下载|下載|制作|製作)\\s*)(${directFormat})\\b`, "gi");
const bareFormat = new RegExp(`^(?:please\\s+)?${directFormat}(?:\\s+(?:files?|please))?[.!?。？]?$`, "i");
const trailingFormat = new RegExp(`(?:^|[^\\w])(${directFormat})(?:\\s*(?:files?|format|文件|格式))?[\\s.!?。？]*$`, "i");

/** Identify a requested output and preserve the CRM's existing document and customer export workflows. */
export function requestedReplyFormats(text: string): ReplyFileFormat[] {
  const request = text.trim();
  if (/^(?:please\s+)?(?:how|what|why|explain|don't|do not|never)\b|^(?:请)?(?:如何|怎么|怎样|不要|别|不需要)/i.test(request)) return [];
  const destinations = [...request.matchAll(formatDestination)].map(match => match[1]).join(" ");
  const outputs = [...request.matchAll(directOutput)].map(match => match[1]).join(" ");
  const inferred = request.replace(/\b(?:attached|uploaded|source|input|existing)\s+\.?(?:pdf|csv)\b/gi, "");
  const formatText = destinations || outputs || (bareFormat.test(request) ? request : trailingFormat.exec(inferred)?.[1]);
  const formats = [...new Set(formatText?.match(formatPattern)?.map(value => value.toLowerCase() as ReplyFileFormat) ?? [])];
  if (!formats.length || isInvoiceCreationRequest(request) || isCustomerCreationRequest(request)) return [];
  if (!bareFormat.test(request) && !/\b(?:create|generate|make|produce|prepare|write|build|export|download|save|convert|render|format|turn|get|give|provide|send me)\b|生成|导出|匯出|下载|下載|转换|轉成|另存|制作|製作/i.test(request)) return [];
  if (/\b(?:send|email|attach)\b[\s\S]{0,35}\b(?:invoice|quotation|quote|catalog(?:ue)?)\b/i.test(request)) return [];
  if (formats.includes("pdf") && /\b(?:download|get|export|create|make|prepare|generate)\s+(?:(?:a|an|the|my|our|saved|existing|new|draft)\s+)*(?:invoice|quotation|quote|catalog(?:ue)?)\b(?:\s+(?:pdf|for|of|from|#?[\d]+)|\s*$)/i.test(request)) return [];
  if (formats.includes("csv") && /\b(?:export|download)\s+(?:(?:all|selected|my|the|matched|matching|list of)\s+)*(?:companies|customers|customer list|company list|segment)\b/i.test(request)) return [];
  return formats;
}

/** Reformat an existing reply only when the request points to it without changing its scope. */
export function refersToPreviousReply(text: string) {
  const request = text.trim();
  return bareFormat.test(request) || (request.length <= 180
    && (/\b(?:above|previous|earlier|last|same)\s+(?:reply|answer|response|output|report|plan|results?|table)\b|\b(?:those|these)\s+(?:tasks?|task details|details|results?|rows|records)\b|\b(?:this|that)\s+(?:answer|reply|response|report|plan|table)\b|(?:以上|上述|刚才|剛才)/i.test(request)
      || /\b(?:this|that|it)(?:[.!?]?$|\s+(?:as|into|to|in)\s+)/i.test(request))
    && !/\b(?:only|except|exclude|include|add|rewrite|filter|sort|update|latest|current|new|today|yesterday|tomorrow)\b|\b(?:this|last|next)\s+(?:week|month|quarter|year)\b|只要|仅|添加|排除|更新|最新/i.test(request));
}

export function replyFileHeading(text: string) {
  const match = /^#{1,3}[\t ]+([^\n\r]+)\r?\n+([\s\S]+)$/.exec(text.trim());
  if (!match || !match[2].trim()) return undefined;
  return match[1].replace(/[*_`]/g, "").trim().slice(0, 120) || undefined;
}

export function replyFileInstruction(formats: ReplyFileFormat[]) {
  return `\n\nDOWNLOADABLE FILE REQUEST (${formats.map(format => format.toUpperCase()).join(" and ")}): This is a read-only document request. Use available permission-scoped evidence as needed. Return the complete file content in the final answer, starting with one Markdown heading (# File title) and then the document body. The application creates the file from this content. Do not put download links, file paths, HTML, or code to generate files in the answer.${formats.includes("csv") ? " Include one Markdown table with clear column headers and one row per item for the CSV. Preserve meaningful numbers, dates, and units. Leave unknown cells blank." : " Use short sections and readable paragraphs, lists or tables for the PDF."} If required information is missing, ask a clarification without the file heading. Do not include a heading or claim a file was created when you cannot complete the request.`;
}
