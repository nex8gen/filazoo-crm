import { z } from "zod";

export const aiProjectNameLimit = 80;
export const aiProjectNameSchema = z.string().trim().min(1).max(aiProjectNameLimit);
export type AiProject = { id: string; name: string };
