import "server-only";
import { shiftDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { AppLanguage } from "../app-language.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { confirmedOrderStates, scanOwnerRows, withOwnerHomeData, type OwnerSource } from "./owner-home-data.ts";
import {
  marketReportWindows, presentMarketConversion, presentMarketGrowth, presentProductMarkets, summarizeProductMarkets,
  type MarketInquiry, type MarketOrder, type OwnerHomeMarketPromptId,
} from "./owner-home-market-content.ts";
import type { OwnerHomeReport } from "./owner-home-report.ts";

export type { OwnerHomeMarketPromptId } from "./owner-home-market-content.ts";
type ProductRecord = { sku: string; name: string; active: boolean };

export async function readOwnerHomeMarketReport(
  viewer: WorkspaceViewer, dataPolicy: AiPolicy["data"], id: OwnerHomeMarketPromptId,
  language: AppLanguage, now = new Date(), signal?: AbortSignal,
): Promise<OwnerHomeReport> {
  return withOwnerHomeData(viewer, dataPolicy, now, signal, async ({ db, allowed, today, day, timezone, deadline }) => {
    const productLines = id === "productMarketFit";
    const { current, prior } = marketReportWindows(today, productLines ? 90 : 30);
    const customers = allowed("customers");
    const billing = customers && allowed("billing");
    const inquiryReport = id === "marketConversion";
    const ordersFrom = inquiryReport ? shiftDay(prior.from, 1) : prior.from;
    const orderFields = ["id,company_id,reference,number,order_date:document->>orderDate",
      !inquiryReport && "currency:document->>currency,total_minor",
      productLines && "items:document->items",
      `company:companies!inner(id,source${inquiryReport ? "" : ",country"})`,
    ].filter(Boolean).join(",");
    const ordersRequest = scanOwnerRows<MarketOrder>(billing && (!productLines || allowed("products")), (from, to) => db.from("purchase_orders")
      .select(orderFields, { count: "exact" }).or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
      .gte("document->>orderDate", ordersFrom).lte("document->>orderDate", current.to)
      .in("document->>status", confirmedOrderStates).order("id").range(from, to).abortSignal(deadline));

    if (inquiryReport) {
      const cohort = prior;
      const inquiryFields = "company_id,created_at,company:companies!inner(id,name,country,source)";
      // Take an outer UTC margin, then apply the exact workspace-local cohort in the report.
      const inquiryFrom = `${shiftDay(cohort.from, -1)}T00:00:00Z`;
      const inquiryTo = `${shiftDay(cohort.to, 2)}T00:00:00Z`;
      const [orders, shopify, meta] = await Promise.all([
        ordersRequest,
        scanOwnerRows<MarketInquiry>(customers, (from, to) => db.from("shopify_leads")
          .select(`id:webhook_id,${inquiryFields}`, { count: "exact" }).eq("status", "processed")
          .like("customer_id", "form:%").is("duplicate_of", null)
          .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
          .gte("created_at", inquiryFrom).lt("created_at", inquiryTo).order("webhook_id").range(from, to).abortSignal(deadline)),
        scanOwnerRows<MarketInquiry>(customers, (from, to) => db.from("meta_leads")
          .select(`id:leadgen_id,${inquiryFields}`, { count: "exact" })
          .or("source.is.null,source.neq.sample_seed", { referencedTable: "company" })
          .gte("created_at", inquiryFrom).lt("created_at", inquiryTo).order("leadgen_id").range(from, to).abortSignal(deadline)),
      ]);
      signal?.throwIfAborted();
      return presentMarketConversion({ orders, shopify, meta, cohort, day, timezone }, language);
    }

    const orders = await ordersRequest;
    signal?.throwIfAborted();
    if (!productLines) return presentMarketGrowth({ orders, current, prior, timezone }, language);

    const demand = summarizeProductMarkets(orders.rows, current, prior, language);
    const skus = [...new Set(demand.rows.map(row => row.sku))];
    // A SKU can contain up to 200 characters, so bound the size of each REST URL.
    const maxSkusPerQuery = 4;
    const productBatches = Array.from({ length: Math.ceil(skus.length / maxSkusPerQuery) }, (_, index) =>
      skus.slice(index * maxSkusPerQuery, (index + 1) * maxSkusPerQuery));
    const lookups = await Promise.all(productBatches.map(batch => scanOwnerRows<ProductRecord>(allowed("products"),
      (from, to) => db.from("products").select("sku,name,active", { count: "exact" }).in("sku", batch)
        .order("sku").range(from, to).abortSignal(deadline), batch.length)));
    signal?.throwIfAborted();
    const productRows = lookups.flatMap(lookup => lookup.rows);
    const fullCatalog = lookups.every(lookup => lookup.coverage.status === "complete");
    const products: OwnerSource<ProductRecord> | undefined = lookups.length ? { rows: productRows, coverage: {
      status: fullCatalog ? "complete" : productRows.length ? "partial" : "unavailable",
      scanned: productRows.length, matching: fullCatalog ? productRows.length : null,
    } } : undefined;
    return presentProductMarkets({ demand, orders: orders.coverage, products, current, prior, timezone }, language);
  });
}
