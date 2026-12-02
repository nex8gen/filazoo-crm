import { z } from "zod";
import { commerceSchema } from "./company-commerce.ts";

const optionalText = (max: number) => z.string().trim().max(max).default("");

export const companyCreationSchema = z.object({
  name: z.string().trim().min(1).max(160),
  contactEmail: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  website: optionalText(500),
  country: optionalText(100),
  city: optionalText(100),
  segment: optionalText(120),
  contactName: optionalText(120),
  contactRole: optionalText(120),
}).strict();

export const manualCompanyCreationSchema = companyCreationSchema.extend({
  summary: optionalText(5000),
  tags: optionalText(2000),
  fitScore: z.union([z.literal(""), z.coerce.number().int().min(1).max(10)]).default(""),
  nextFollowupAt: z.union([z.literal(""), z.iso.datetime({ offset: true })]).default(""),
  commerce: commerceSchema.partial().strict().default({}),
});
