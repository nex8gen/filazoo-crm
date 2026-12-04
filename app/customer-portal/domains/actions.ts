"use server";
import { requireWorkspaceMember } from "@/lib/auth";
import { requireWorkspaceFeature } from "@/lib/billing/feature-access";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { portalDomainInput } from "@/lib/portal-domains";
import { connectPortalDomain, disconnectPortalDomain, verifyPortalDomain, portalDomainSettings } from "@/lib/data/portal-domains";
import { revalidatePath } from "next/cache";

function revalidateDomainSettings() {
  revalidatePath("/customer-portal");
  revalidatePath("/customer-portal/domains");
  revalidatePath("/settings/website");
}

export async function updatePortalDomain(action: "connect" | "verify" | "disconnect", hostname?: string) {
  const viewer = await requireWorkspaceMember(["admin"]);
  await requireWorkspaceFeature(viewer.workspaceId, "website");
  try {
    const domain = await withWorkspaceViewer(viewer, async () => {
      if (action === "connect") {
        const parsed = portalDomainInput.safeParse(hostname);
        if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "Enter a valid domain.");
        return connectPortalDomain(parsed.data);
      }
      if (action === "verify") return verifyPortalDomain();
      if (action === "disconnect") { await disconnectPortalDomain(); return null; }
      throw new Error("Choose a valid domain action.");
    });
    revalidateDomainSettings();
    return { domain };
  } catch (error) {
    const settings = await withWorkspaceViewer(viewer, portalDomainSettings).catch(() => null);
    if (settings) revalidateDomainSettings();
    return { error: error instanceof Error ? error.message : "Unable to update the portal domain.", ...(settings ? { domain: settings.domain } : {}) };
  }
}
