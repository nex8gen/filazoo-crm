import { AiLeadsCatalog } from "@/components/ai-leads-catalog";
import { requireWorkspaceMember } from "@/lib/auth";
import { readLeadCatalogOptions } from "@/lib/data/ai-lead-catalog";
import { readLeadCatalogTotals } from "@/lib/data/ai-lead-catalog-lookup";

export const metadata = { title: "AI Leads" };

export default async function AiLeadsPage() {
  const viewer = await requireWorkspaceMember();
  const [directory, stats] = await Promise.allSettled([
    readLeadCatalogOptions(viewer),
    readLeadCatalogTotals(viewer),
  ]);

  return <AiLeadsCatalog
    key={`${viewer.workspaceId}:${viewer.id}:${viewer.role}`}
    countries={directory.status === "fulfilled" ? directory.value : []}
    stats={stats.status === "fulfilled" ? stats.value : undefined}
    canWrite={viewer.role !== "viewer"}
    catalogError={directory.status === "rejected" ? "The company directory is currently unavailable." : undefined}
  />;
}
