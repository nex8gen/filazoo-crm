import "server-only";
import type { AiPolicy } from "../ai-policy.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { currentWorkspaceContext } from "../workspace-context.ts";

export type WebsiteBusinessContext = {
  description?: string;
  products?: { name: string; material?: string }[];
};

const productLimit = 40;

/** Read the shared catalog under the authenticated website editor's workspace scope. */
export async function loadWebsiteBusinessContext(policy: AiPolicy): Promise<WebsiteBusinessContext> {
  if (!policy.enabled) return {};
  const description = policy.data.settings && policy.data.knowledge ? policy.businessContext.trim() : "";
  const context: WebsiteBusinessContext = description ? { description } : {};
  if (!policy.data.products) return context;

  if (!currentWorkspaceContext()?.userId) throw new Error("A workspace viewer is required to load website product context.");

  const { data, error } = await createSupabaseAdmin().from("products").select("name,material")
    .eq("active", true)
    .not("sku", "ilike", "SAMPLE-%")
    .not("name", "ilike", "[sample]%")
    .order("name")
    .order("sku")
    .limit(productLimit * 2);
  if (error) return context;

  const products: NonNullable<WebsiteBusinessContext["products"]> = [];
  const seen = new Set<string>();
  for (const row of data ?? []) {
    const name = row.name.trim().slice(0, 160);
    if (!name) continue;
    const material = row.material?.trim().slice(0, 80);
    const key = JSON.stringify([name.toLowerCase(), material?.toLowerCase() || ""]);
    if (seen.has(key)) continue;
    seen.add(key);
    products.push(material ? { name, material } : { name });
    if (products.length === productLimit) break;
  }
  return products.length ? { ...context, products } : context;
}
