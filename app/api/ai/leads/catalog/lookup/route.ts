import { z } from "zod";
import { LEAD_CATALOG_PRODUCT_MAX_LENGTH, leadCatalogCountryFilter } from "@/lib/ai-lead-catalog";
import { getWorkspaceViewer } from "@/lib/auth";
import { lookupLeadCatalog } from "@/lib/data/ai-lead-catalog-lookup";

const headers = { "Cache-Control": "private, no-store" };
const maxRequestBytes = 8192;
const lookupRequest = z.strictObject({
  country: leadCatalogCountryFilter,
  query: z.string().trim().min(2).max(LEAD_CATALOG_PRODUCT_MAX_LENGTH),
  mode: z.enum(["companies", "contacts"]),
  precise: z.boolean(),
  page: z.number().int().min(1).max(10000),
});

export async function POST(request: Request) {
  try {
    const viewer = await getWorkspaceViewer();
    if (!viewer) return Response.json({ error: "Sign in to an active workspace." }, { status: 401, headers });
    if (!viewer.subscriptionActive) return Response.json({ error: "An active subscription is required." }, { status: 403, headers });
    if (request.headers.get("origin") !== new URL(request.url).origin) {
      return Response.json({ error: "Open AI Leads in this CRM to search the directory." }, { status: 403, headers });
    }
    if (Number(request.headers.get("content-length")) > maxRequestBytes) {
      return Response.json({ error: "Search request is too large." }, { status: 413, headers });
    }

    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxRequestBytes) {
      return Response.json({ error: "Search request is too large." }, { status: 413, headers });
    }
    let body: unknown;
    try { body = JSON.parse(raw); } catch { body = null; }
    const parsed = lookupRequest.safeParse(body);
    if (!parsed.success) {
      return Response.json({ error: "Enter a valid search term and check your filters." }, { status: 400, headers });
    }

    const result = await lookupLeadCatalog(viewer, parsed.data, request.signal);
    return Response.json(result, { headers });
  } catch (error) {
    if (!request.signal.aborted) console.error("Company directory lookup failed", { name: error instanceof Error ? error.name : "UnknownError" });
    return Response.json({ error: "The company directory is currently unavailable." }, { status: 503, headers });
  }
}
