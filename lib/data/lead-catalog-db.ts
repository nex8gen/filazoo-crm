import "server-only";
import type { WorkspaceViewer } from "../auth.ts";
import { hasSupabaseConfig } from "../env.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { workspaceIdSchema } from "../workspaces.ts";

export class LeadCatalogUnavailableError extends Error {
  constructor() {
    super("The company directory is currently unavailable.");
    this.name = "LeadCatalogUnavailableError";
  }
}

export async function readLeadCatalog<T>(
  viewer: WorkspaceViewer,
  read: (db: ReturnType<typeof createSupabaseAdmin>) => Promise<T>,
): Promise<T> {
  if (!hasSupabaseConfig() || !workspaceIdSchema.safeParse(viewer.workspaceId).success) {
    throw new LeadCatalogUnavailableError();
  }
  return withWorkspaceViewer(viewer, () => read(createSupabaseAdmin()));
}
