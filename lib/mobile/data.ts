import "server-only";
import { z } from "zod";
import type { WorkspaceRole } from "../auth.ts";
import type { Company } from "../types.ts";

export const mobileEditorRoles = ["admin", "operator", "bd_manager"] as const satisfies readonly WorkspaceRole[];
export const mobilePage = z.coerce.number().int().min(1).max(100_000).catch(1);

export function mobileCustomer(company: Company) {
  return {
    id: company.id,
    name: company.name,
    country: company.country,
    city: company.city,
    contact: company.contact,
    email: company.email,
    ownerName: company.ownerName,
    nextFollowupAt: company.nextFollowupAt,
  };
}
