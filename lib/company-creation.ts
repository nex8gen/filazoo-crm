import { z } from "zod";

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
