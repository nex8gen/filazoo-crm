import "server-only";
import { cache } from "react";
import { workspaceHasFeature } from "../billing/feature-access";
import { createSupabaseAdmin } from "../supabase/admin";
import { createSupabaseControl } from "../supabase/control";
import { withWorkspaceContext } from "../workspace-context";
import { workspaceIdSchema } from "../workspaces";
import { portalDesignSchema, type PortalWebsite } from "../portal-design";
import { portalWebsiteDesign, publicWebsiteDesign, visibleWebsiteRoute, withWorkspaceWebsiteLogo, type PublicWebsiteDesign } from "../portal-website-design";
import { websiteProductRouteSegment } from "../portal-website-routes";
import { getWorkspaceLogo } from "./workspace-logo";

type PublicWebsitePublication =
  | { status: "published"; design: PublicWebsiteDesign; productTemplateAssignments?: PortalWebsite["productTemplateAssignments"] }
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

/** Read the publication, plan access, and workspace branding under scoped RLS.
 * No auth cookies, drafts, invoices or conversations are read.
 */
export const readPublicWebsitePublication = cache(async (workspaceId: string): Promise<PublicWebsitePublication> => {
  const parsedId = workspaceIdSchema.safeParse(workspaceId);
  if (!parsedId.success) return { status: "unavailable" };
  return withWorkspaceContext(parsedId.data, async () => {
    const { data, error } = await createSupabaseAdmin().from("workspace_portal_designs")
      .select("published").eq("workspace_id", parsedId.data).eq("singleton", true).maybeSingle();
    if (error) throw new Error("Unable to load this website. Please try again.");
    if (data?.published == null) return { status: "unpublished" };
    if (!await workspaceHasFeature(parsedId.data, "website")) return { status: "unavailable" };
    const design = portalDesignSchema.safeParse(data.published);
    if (!design.success) return { status: "unavailable" };
    const workspaceLogo = await getWorkspaceLogo(parsedId.data).catch(() => null);
    return { status: "published", design: publicWebsiteDesign(withWorkspaceWebsiteLogo(design.data, workspaceLogo)), productTemplateAssignments: design.data.website?.productTemplateAssignments };
  });
});

export async function getPublicWebsite(workspaceId: string) {
  const publication = await readPublicWebsitePublication(workspaceId);
  return publication.status === "published" ? publication.design : null;
}

/** Look up redirects in the live snapshot. A missing rule does not transfer the website document. */
export async function readPublishedWebsiteRedirect(workspaceId: string, source: string) {
  const parsedId = workspaceIdSchema.safeParse(workspaceId);
  if (!parsedId.success) return undefined;
  return withWorkspaceContext(parsedId.data, async () => {
    const { data, error } = await createSupabaseAdmin().from("workspace_portal_designs")
      .select("published").eq("workspace_id", parsedId.data).eq("singleton", true)
      .contains("published", { website: { redirects: [{ source }] } }).maybeSingle();
    if (error || !data?.published || !await workspaceHasFeature(parsedId.data, "website")) return undefined;
    const design = portalDesignSchema.safeParse(data.published);
    if (!design.success) return undefined;
    const website = portalWebsiteDesign(design.data);
    const route = source.slice(1);
    if (visibleWebsiteRoute(website, route)) return undefined;
    const product = websiteProductRouteSegment(route);
    if (product && visibleWebsiteRoute(website, "products")) {
      const { readWebsiteCatalogProduct } = await import("./website-catalog");
      if (await readWebsiteCatalogProduct(parsedId.data, product)) return undefined;
    }
    return website.redirects?.find(rule => rule.source === source)?.destination;
  });
}
