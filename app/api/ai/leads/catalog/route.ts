import { getWorkspaceViewer } from "@/lib/auth";
import { LEAD_CATALOG_MAX_MATCH_CATEGORIES, leadCatalogSearchRequest, type LeadCatalogResult } from "@/lib/ai-lead-catalog";
import { classifyLeadCatalogProduct } from "@/lib/ai/lead-catalog-classifier";
import { matchLeadCatalogKeywords } from "@/lib/ai/lead-catalog-keywords";
import { generateLeadCatalogText } from "@/lib/ai/lead-catalog-generation";
import { readLeadCatalogCategories, searchLeadCatalog } from "@/lib/data/ai-lead-catalog";
import { getAiSettings } from "@/lib/data/ai-settings";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export const maxDuration = 30;

const headers = { "Cache-Control": "private, no-store" };
const maxRequestBytes = 8192;

export async function POST(request: Request) {
  const viewer = await getWorkspaceViewer();
  if (!viewer) return Response.json({ error: "Sign in to an active workspace." }, { status: 401, headers });
  if (!viewer.subscriptionActive) return Response.json({ error: "An active subscription is required." }, { status: 403, headers });
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ error: "Open AI Leads in this CRM to search the directory." }, { status: 403, headers });
  }
  if (Number(request.headers.get("content-length")) > maxRequestBytes) {
    return Response.json({ error: "Search request is too large." }, { status: 413, headers });
  }

  const raw = await request.text().catch(() => "");
  if (Buffer.byteLength(raw) > maxRequestBytes) {
    return Response.json({ error: "Search request is too large." }, { status: 413, headers });
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch { body = null; }
  const parsed = leadCatalogSearchRequest.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Enter a valid search term and check your filters." }, { status: 400, headers });
  }

  try {
    const input = parsed.data;
    if ("page" in input) {
      return Response.json(await searchLeadCatalog(viewer, input), { headers });
    }

    const { country, product } = input;
    const labels = await readLeadCatalogCategories(viewer, country);
    const classification = labels.length ? await withWorkspaceViewer(viewer, async () => {
      const { policy } = await getAiSettings();
      if (!policy.enabled) return null;
      request.signal.throwIfAborted();
      return classifyLeadCatalogProduct({
        product,
        categories: labels,
        call: (body, signal) => generateLeadCatalogText(viewer.id, body, signal),
        signal: request.signal,
      });
    }).catch(() => null) : null;

    request.signal.throwIfAborted();
    const categories = classification?.matchedCategories
      ?? matchLeadCatalogKeywords(product, labels).slice(0, LEAD_CATALOG_MAX_MATCH_CATEGORIES);
    const page = await searchLeadCatalog(viewer, { country, categories, page: 1 });
    const result: LeadCatalogResult = {
      ...page,
      country: country ?? "",
      product,
      productCategory: classification?.productCategory ?? null,
      categories,
      matchMethod: classification ? "ai" : labels.length ? "keyword" : "none",
    };
    return Response.json(result, { headers });
  } catch (error) {
    console.error("Company directory lookup failed", { name: error instanceof Error ? error.name : "UnknownError" });
    return Response.json({ error: "The company directory is currently unavailable." }, { status: 503, headers });
  }
}
