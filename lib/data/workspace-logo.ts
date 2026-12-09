import "server-only";
import { cache } from "react";
import { createSupabaseAdmin } from "../supabase/admin";

/** Read the logo for a workspace already authorized by the caller and scoped by RLS. */
export const getWorkspaceLogo = cache(async (workspaceId?: string): Promise<string | null> => {
  if (!workspaceId || workspaceId === "legacy") return null;
  const { data, error } = await createSupabaseAdmin().from("workspaces").select("logo_data_url").eq("id", workspaceId).single();
  if (error || !data) throw new Error("Unable to load the workspace logo. Please try again.");
  return data.logo_data_url ?? null;
});
