import "server-only";
import { workspaceHasFeature } from "../billing/feature-access";
import { createSupabaseAdmin } from "../supabase/admin";
import { createSupabaseControl } from "../supabase/control";
import { withWorkspaceContext } from "../workspace-context";
import { workspaceIdSchema } from "../workspaces";
import { portalDesignSchema } from "../portal-design";
import { publicWebsiteDesign, type PublicWebsiteDesign } from "../portal-website-design";

type PublicWebsitePublication =
  | { status: "published"; design: PublicWebsiteDesign }
  | { status: "unpublished" }
  | { status: "unavailable" };

/** The public address identifies a website, never a customer's access credential. */
export async function workspaceWebsitePath(workspaceId: string): Promise<string | undefined> {
  if (workspaceId === "legacy") {
    const { data, error } = await createSupabaseControl().from("workspaces").select("id").eq("is_legacy", true).maybeSingle();
    if (error || !data) return undefined;
    workspaceId = data.id;
  }
  const parsed = workspaceIdSchema.safeParse(workspaceId);
  return parsed.success ? `/website/${parsed.data}` : undefined;
}

/** Read only publication and plan access, with the tenant's website under scoped RLS.
 * No auth cookies, drafts, invoices or conversations are read.
 */
export async function readPublicWebsitePublication(workspaceId: string): Promise<PublicWebsitePublication> {
  const parsedId = workspaceIdSchema.safeParse(workspaceId);
  if (!parsedId.success) return { status: "unavailable" };
  return withWorkspaceContext(parsedId.data, async () => {
    const { data, error } = await createSupabaseAdmin().from("workspace_portal_designs")
      .select("published").eq("workspace_id", parsedId.data).eq("singleton", true).maybeSingle();
    if (error) throw new Error("Unable to load this website. Please try again.");
    if (data?.published == null) return { status: "unpublished" };
    if (!await workspaceHasFeature(parsedId.data, "website")) return { status: "unavailable" };
    const design = portalDesignSchema.safeParse(data.published);
    return design.success ? { status: "published", design: publicWebsiteDesign(design.data) } : { status: "unavailable" };
  });
}

export async function getPublicWebsite(workspaceId: string) {
  const publication = await readPublicWebsitePublication(workspaceId);
  return publication.status === "published" ? publication.design : null;
}
