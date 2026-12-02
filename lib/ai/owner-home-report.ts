import { z } from "zod";
import { assistantHref } from "./response-markdown.ts";

const text = z.string().trim().min(1).max(1200);
const href = z.string().max(800).refine(value => value.startsWith("/") && assistantHref(value) === value);
const cell = z.union([text, z.strictObject({ text, href })]);
const section = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("table"), title: text, columns: z.array(text).min(2).max(8), rows: z.array(z.array(cell).min(2).max(8)).min(1).max(12) }),
  z.strictObject({ kind: z.literal("list"), title: text, items: z.array(z.strictObject({ title: text, detail: text, href: href.optional() })).min(1).max(12), ordered: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("metrics"), title: text, items: z.array(z.strictObject({ label: text, value: text, detail: text.optional() })).min(1).max(8) }),
  z.strictObject({ kind: z.literal("text"), title: text, text }),
]);

export const ownerHomeReportSchema = z.strictObject({
  summary: text, period: text.optional(), sections: z.array(section).max(8), coverage: text.optional(),
}).refine(report => report.sections.every(item => item.kind !== "table" || item.rows.every(row => row.length === item.columns.length)));

export type OwnerHomeReport = z.infer<typeof ownerHomeReportSchema>;
export type OwnerHomeReportSection = OwnerHomeReport["sections"][number];
