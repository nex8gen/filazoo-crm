import { shiftDay } from "../analytics-dashboard.ts";
import type { AppLanguage } from "../app-language.ts";
import { makeLeadCountryOptions } from "../lead-country-picker.ts";
import type { OwnerCoverage, OwnerSource } from "./owner-home-data.ts";
import type { OwnerHomeReport } from "./owner-home-report.ts";

export type OwnerHomeMarketPromptId = "marketGrowth" | "marketConversion" | "productMarketFit";
type Company = { id: string; name?: string; country?: string | null };
type CompanyLink = Company | Company[] | null;
type Range = { from: string; to: string };
export type MarketOrder = {
  id: string; company_id: string; company: CompanyLink; order_date: string; reference: string; number: number | null;
  currency?: string; total_minor?: string | number | null; items?: unknown;
};
export type MarketInquiry = { id: string; company_id: string; company: CompanyLink; created_at: string };

const between = (day: string, range: Range) => day >= range.from && day <= range.to;
const known = (coverage: OwnerCoverage) => coverage.status === "complete";
const localized = (language: AppLanguage) => (en: string, zh: string) => language === "zh-CN" ? zh : en;
const unavailable = "—";
const orderBasis = ["Confirmed, in-production, shipped and completed purchase orders are grouped by their saved order date and the current customer country.", "按订单记录日期及客户当前档案国别统计已确认、生产中、已发货及已完成的采购订单。"] as const;
const inWorkspace = (timezone: string) => ` · ${timezone}`;
const rangeLabel = (range: Range) => `${range.from} – ${range.to}`;
const readCompany = (record: MarketOrder | MarketInquiry) => {
  const company = Array.isArray(record.company) ? record.company[0] : record.company;
  return company?.id === record.company_id ? company : undefined;
};

export function marketReportWindows(today: string, days = 30) {
  const previousDay = shiftDay(today, -1);
  const current = { from: shiftDay(previousDay, 1 - days), to: previousDay };
  const prior = { from: shiftDay(current.from, -days), to: shiftDay(current.from, -1) };
  return { current, prior };
}

function countriesFor(rows: readonly (MarketOrder | MarketInquiry)[], language: AppLanguage) {
  const values = rows.flatMap(row => {
    const country = readCompany(row)?.country?.trim();
    return country ? [country] : [];
  });
  const markets = new Map(makeLeadCountryOptions(values, language).map(option => [option.value, option.region ? option.label : undefined]));
  return (row: MarketOrder | MarketInquiry) => markets.get(readCompany(row)?.country?.trim() ?? "");
}

function groupInMap<T>(map: Map<string, T[]>, key: string, row: T) {
  const rows = map.get(key);
  if (rows) rows.push(row);
  else map.set(key, [row]);
}

function coverageNote(name: string, coverage: OwnerCoverage, language: AppLanguage) {
  const t = localized(language);
  switch (coverage.status) {
    case "complete": return "";
    case "partial": return t(`Only part of ${name} could be verified.`, `${name}仅核实了部分记录。`);
    case "unavailable": return t(`Unable to verify ${name}.`, `无法核实${name}。`);
    case "disabled": return t(`AI access to ${name} is disabled.`, `AI 对${name}的访问已禁用。`);
  }
}

function formatters(language: AppLanguage) {
  const t = localized(language);
  const number = new Intl.NumberFormat(language);
  const signed = new Intl.NumberFormat(language, { signDisplay: "exceptZero" });
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1, signDisplay: "auto" });
  const decimal = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signedDecimal = new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" });
  return {
    t, number: (value: number) => number.format(value), signed: (value: number) => signed.format(value), percent: (value: number) => percent.format(value),
    money: (code: string, value: number, sign = false) => `${code} ${(sign ? signedDecimal : decimal).format(value / 100)}`,
    orderLink: (row?: MarketOrder) => row ? { text: row.number ? `#${row.number}` : row.reference?.trim() || t("Purchase order", "采购订单"), href: `/purchase-orders/${encodeURIComponent(row.id)}` } : unavailable,
  };
}

function orderValue(row: MarketOrder) {
  const amount = Number(row.total_minor);
  const code = row.currency?.trim();
  return code && /^[A-Z]{3}$/.test(code) && row.total_minor != null && row.total_minor !== "" && Number.isSafeInteger(amount) && amount >= 0 ? { code, amount } : null;
}

type OrderComparison = { orders: OwnerSource<MarketOrder>; current: Range; prior: Range; timezone: string };

export function presentMarketGrowth({ orders, current, prior, timezone }: OrderComparison, language: AppLanguage): OwnerHomeReport {
  const { t, number, signed, percent, money, orderLink } = formatters(language);
  const marketFor = countriesFor(orders.rows, language);
  const byMarket = new Map<string, MarketOrder[]>();
  const orderGroups = new Map<string, { market: string; code: string; current: number; prior: number; example: MarketOrder }>();
  const comparable = known(orders.coverage);
  const unknownOrders: MarketOrder[] = [];
  let missingValue = 0;
  for (const row of orders.rows) {
    const recent = between(row.order_date, current);
    if (!recent && !between(row.order_date, prior)) continue;
    const market = marketFor(row);
    if (!market) { unknownOrders.push(row); continue; }
    groupInMap(byMarket, market, row);
    const value = orderValue(row);
    if (!value) { missingValue++; continue; }
    const key = JSON.stringify([market, value.code]);
    const sale = orderGroups.get(key) ?? { market, code: value.code, current: 0, prior: 0, example: row };
    sale[recent ? "current" : "prior"] += value.amount;
    if (row.order_date > sale.example.order_date) sale.example = row;
    orderGroups.set(key, sale);
  }
  const movements = [...byMarket].map(([market, rows]) => {
    const currentOrders = rows.filter(row => between(row.order_date, current));
    const priorOrders = rows.filter(row => between(row.order_date, prior));
    return { market, currentOrders, priorOrders, change: currentOrders.length - priorOrders.length };
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.market.localeCompare(b.market, language));
  const growing = movements.filter(row => row.change > 0);
  const shrinking = movements.filter(row => row.change < 0);
  const flat = movements.filter(row => !row.change);
  const visible = comparable ? [...growing.slice(0, 4), ...shrinking.slice(0, 4), ...flat.slice(0, 4)].slice(0, 12)
    : [...movements].sort((a, b) => b.currentOrders.length - a.currentOrders.length || a.market.localeCompare(b.market, language)).slice(0, 12);
  const sales = [...orderGroups.values()].sort((a, b) => a.code.localeCompare(b.code)
    || (comparable && !missingValue ? Math.abs(b.current - b.prior) - Math.abs(a.current - a.prior) : b.current - a.current)
    || a.market.localeCompare(b.market, language));
  const currencies = [...new Set(sales.map(row => row.code))];
  const visibleSales = currencies.flatMap(code => sales.filter(row => row.code === code).slice(0, Math.max(1, Math.floor(12 / currencies.length)))).slice(0, 12);
  const sections: OwnerHomeReport["sections"] = [];
  if (visible.length) sections.push({ kind: "table", title: t("Confirmed orders by market", "各市场已确认订单"),
    columns: [t("Market", "市场"), t("Recent orders", "近期订单"), t("Previous orders", "上期订单"), t("Change", "变动"),
      t("Recent buyers", "近期采购客户"), t("Previous buyers", "上期采购客户"), t("Example order", "订单示例")],
    rows: visible.map(row => [row.market, number(row.currentOrders.length), number(row.priorOrders.length), comparable ? signed(row.change) : unavailable,
      number(new Set(row.currentOrders.map(order => order.company_id)).size), number(new Set(row.priorOrders.map(order => order.company_id)).size),
      orderLink(row.currentOrders[0] ?? row.priorOrders[0])]),
  });
  if (visibleSales.length) sections.push({ kind: "table", title: t("Recorded order value by market and currency", "按市场与币种统计的订单金额"),
    columns: [t("Market", "市场"), t("Recent value", "近期金额"), t("Previous value", "上期金额"), t("Change", "变动"), t("Change %", "变动幅度"), t("Example order", "订单示例")],
    rows: visibleSales.map(row => [row.market, money(row.code, row.current), money(row.code, row.prior), comparable && !missingValue ? money(row.code, row.current - row.prior, true) : unavailable,
      comparable && !missingValue && row.prior > 0 ? percent((row.current - row.prior) / row.prior) : unavailable, orderLink(row.example)]),
  });
  if (unknownOrders.length) {
    const unassigned = (range: Range) => {
      const rows = unknownOrders.filter(row => between(row.order_date, range));
      const amounts = new Map<string, number>();
      for (const row of rows) {
        const value = orderValue(row);
        if (value) amounts.set(value.code, (amounts.get(value.code) ?? 0) + value.amount);
      }
      return { value: number(rows.length), detail: [...amounts].sort(([a], [b]) => a.localeCompare(b)).map(([code, amount]) => money(code, amount)).join(" · ") };
    };
    sections.push({ kind: "metrics", title: t("Orders with missing or unrecognized customer country", "客户国别缺失或无法识别的订单"), items: [
      { label: t("Recent orders", "近期订单"), ...unassigned(current) }, { label: t("Previous orders", "上期订单"), ...unassigned(prior) },
    ].map(({ detail, ...item }) => detail ? { ...item, detail } : item) });
  }
  const movementHighlights = [
    growing[0] ? t(`${growing[0].market} recorded ${number(growing[0].change)} more orders.`, `${growing[0].market} 的订单增加 ${number(growing[0].change)} 笔。`) : "",
    shrinking[0] ? t(`${shrinking[0].market} recorded ${number(-shrinking[0].change)} fewer orders.`, `${shrinking[0].market} 的订单减少 ${number(-shrinking[0].change)} 笔。`) : "",
  ].filter(Boolean);
  const summary = !comparable ? t("The CRM order coverage is incomplete. The table shows only records verified so far.", "CRM 订单覆盖不完整。表格展示已核实的记录。")
    : !movements.length ? t("No confirmed orders with a recognized customer country were found in the two periods.", "两个统计期间内未找到客户国别可识别的已确认订单。")
      : movementHighlights.length ? [...movementHighlights, t(`Overall, ${number(growing.length)} grew by order count and ${number(shrinking.length)} shrank.`,
        `总体来看，${number(growing.length)} 个市场订单增加，${number(shrinking.length)} 个市场订单减少。`)].join(" ")
        : t("Order counts held steady across all covered markets.", "覆盖范围内，各市场订单量均保持稳定。");
  const coverage = [t(...orderBasis), t("Order values are kept in the original currency. Changes from a zero baseline have no percentage.", "金额保留订单币种。上期为零时不计算变动百分比。"),
    missingValue ? t(`${number(missingValue)} observed orders lack a usable amount or currency. Value changes are withheld.`, `有 ${number(missingValue)} 笔订单缺少有效金额或币种，暂不展示金额变动。`) : "",
    visible.length < movements.length || visibleSales.length < sales.length ? t("The tables show the leading rows. The market counts include all covered markets.", "表格展示重点行，市场数量包含覆盖范围内的所有市场。") : "",
    coverageNote(t("purchase orders", "采购订单"), orders.coverage, language),
  ].filter(Boolean).join(" ");
  return { summary, period: `${rangeLabel(current)} / ${rangeLabel(prior)}${inWorkspace(timezone)}`, sections, coverage };
}

type InquirySource = "Shopify" | "Meta";
type InquiryWithSource = MarketInquiry & { channel: InquirySource; date: string };
type ConversionInput = { orders: OwnerSource<MarketOrder>; shopify: OwnerSource<MarketInquiry>; meta: OwnerSource<MarketInquiry>;
  cohort: Range; day: (value: string) => string; timezone: string };

export function presentMarketConversion({ orders, shopify, meta, cohort, day, timezone }: ConversionInput, language: AppLanguage): OwnerHomeReport {
  const { t, number, percent } = formatters(language);
  const formCoverage = known(shopify.coverage) && known(meta.coverage);
  const comparable = formCoverage && known(orders.coverage);
  const seen = new Set<string>();
  const forms: InquiryWithSource[] = (["Shopify", "Meta"] as const).flatMap(channel => (channel === "Shopify" ? shopify.rows : meta.rows).flatMap(row => {
    const date = day(row.created_at);
    const key = JSON.stringify([channel, row.id]);
    if (!between(date, cohort) || !readCompany(row) || seen.has(key)) return [];
    seen.add(key);
    return [{ ...row, channel, date }];
  })).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const marketFor = countriesFor(forms, language);
  const inquiriesByCompany = new Map<string, InquiryWithSource[]>();
  const ordersByCompany = new Map<string, MarketOrder[]>();
  for (const form of forms) groupInMap(inquiriesByCompany, form.company_id, form);
  for (const order of orders.rows) groupInMap(ordersByCompany, order.company_id, order);
  type InquiryMarket = { market: string; accounts: number; bought: number; Shopify: number; Meta: number; example?: InquiryWithSource };
  const marketRows = new Map<string, InquiryMarket>();
  let unknownCountry = 0;
  for (const [companyId, inquiries] of inquiriesByCompany) {
    const first = inquiries[0];
    const market = marketFor(first);
    if (!market) { unknownCountry++; continue; }
    const group = marketRows.get(market) ?? { market, accounts: 0, bought: 0, Shopify: 0, Meta: 0 };
    const followThrough = ordersByCompany.get(companyId)?.some(order => order.order_date > first.date && order.order_date <= shiftDay(first.date, 30));
    group.accounts++;
    for (const form of inquiries) group[form.channel]++;
    if (followThrough) group.bought++;
    else if (!group.example) group.example = first;
    marketRows.set(market, group);
  }
  const byVolume = [...marketRows.values()].sort((a, b) => b.accounts - a.accounts || a.market.localeCompare(b.market, language));
  const flagged = comparable ? byVolume.filter(row => row.accounts >= 5 && row.bought / row.accounts <= 0.25) : [];
  const flaggedMarkets = new Set(flagged.map(row => row.market));
  const visible = [...new Set([...flagged, ...byVolume])].slice(0, 12);
  const sections: OwnerHomeReport["sections"] = [];
  if (visible.length) sections.push({ kind: "table", title: t("Inquiry cohorts by market", "各市场询盘客户群组"),
    columns: [t("Market", "市场"), t("Shopify forms", "Shopify 表单"), t("Meta forms", "Meta 表单"), t("Inquiry companies", "询盘企业"),
      t("Companies with an order", "有订单的企业"), t("30-day order rate", "30 天内下单率"), t("Review status", "核查状态"), t("Example to review", "待核查客户示例")],
    rows: visible.map(row => [row.market, number(row.Shopify), number(row.Meta), number(row.accounts), comparable ? number(row.bought) : unavailable,
      comparable ? percent(row.bought / row.accounts) : unavailable,
      flaggedMarkets.has(row.market) ? t("Priority", "优先核查") : comparable && row.accounts < 5 ? t("Small cohort", "样本较少") : unavailable,
      comparable && row.example ? {
        text: readCompany(row.example)?.name?.trim() || t("Customer record", "客户记录"), href: `/companies/${encodeURIComponent(row.example.company_id)}`,
      } : unavailable]),
  });
  if (flagged.length) sections.push({ kind: "text", title: t("What to review first", "优先核查事项"),
    text: t(`Start with ${flagged[0].market}, the largest flagged cohort. Check whether unanswered requests, quotation follow-up, or missing requirements are documented in the listed customer records.`,
      `先从标记组中规模最大的 ${flagged[0].market} 开始。打开相应客户记录，核查是否存在未回复的请求、待跟进的报价或尚未确认的需求。`) });
  const summary = flagged.length ? t(`${flagged[0].market} had the most inquiry companies among the markets flagged for review. Each flagged market had at least five inquiry companies and a 30-day order rate of 25% or less.`, `${flagged[0].market} 在优先核查的市场中询盘企业最多。每个标记市场至少有五家询盘企业，且 30 天内下单率不高于 25%。`)
    : !comparable ? t("The CRM could not verify complete form and order coverage for a market conversion comparison.", "CRM 未能核实完整的表单与订单覆盖，暂无法对比市场转化。")
      : !marketRows.size ? t("No linked inquiry companies with a recognized country were found in this cohort.", "本询盘群组中未找到已关联客户且国别可识别的企业。")
        : t("No market met both thresholds of at least five inquiry companies and a 30-day order rate of 25% or less.", "没有市场同时满足至少五家询盘企业与 30 天内下单率不高于 25% 的条件。");
  const coverage = [t("The cohort counts each linked company once from its first Shopify website or Meta form in the period. The outcome is a confirmed order for the same company dated 1–30 days later. The CRM has no form-to-order link. Email inquiries, manually entered inquiries and unlinked forms are outside the cohort.",
    "统计期间内按各关联企业首次 Shopify 网站询盘或 Meta 表单去重。如果同一企业在随后第 1 至 30 天有已确认订单，则计为下单。CRM 未记录表单与订单的直接关联，本群组不包含邮件、手动录入和未关联表单。"),
    unknownCountry ? t(`Inquiry companies with a missing or unrecognized country (${number(unknownCountry)}) are outside the market comparison.`, `有 ${number(unknownCountry)} 家询盘企业的国别缺失或无法识别，未纳入市场对比。`) : "",
    visible.length < marketRows.size ? t("The table shows up to 12 markets, with flagged markets first.", "表格最多显示 12 个市场，优先显示标记的市场。") : "",
    coverageNote(t("Shopify website forms", "Shopify 网站表单"), shopify.coverage, language),
    coverageNote(t("Meta forms", "Meta 表单"), meta.coverage, language), coverageNote(t("purchase orders", "采购订单"), orders.coverage, language),
  ].filter(Boolean).join(" ");
  return { summary, period: `${t("Inquiry cohort", "询盘群组")} ${rangeLabel(cohort)}${inWorkspace(timezone)}`, sections, coverage };
}

type ProductDemand = { market: string; sku: string; orders: Set<string>; buyers: Set<string>; units: number;
  priorUnits: number; values: Map<string, number>; example?: MarketOrder };

export function summarizeProductMarkets(orders: readonly MarketOrder[], current: Range, prior: Range, language: AppLanguage) {
  const marketFor = countriesFor(orders, language);
  const groups = new Map<string, ProductDemand>();
  let unknownCountry = 0, skippedLines = 0, missingValue = 0;
  for (const order of orders) {
    const market = marketFor(order);
    if (!market) { unknownCountry++; continue; }
    const currentOrder = between(order.order_date, current);
    if (!currentOrder && !between(order.order_date, prior)) continue;
    if (!Array.isArray(order.items)) { skippedLines++; continue; }
    for (const item of order.items) {
      if (!item || typeof item !== "object") { skippedLines++; continue; }
      const rawSku = typeof item.productSku === "string" && item.productSku.trim() ? item.productSku : item.sku;
      const sku = typeof rawSku === "string" ? rawSku.trim() : "";
      if (/^(freight|shipping)$/i.test(sku) || /^sample-/i.test(sku)) continue;
      const quantity: unknown = item.quantity;
      if (!sku || sku.length > 200 || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0) { skippedLines++; continue; }
      const key = JSON.stringify([market, sku]);
      const row: ProductDemand = groups.get(key) ?? { market, sku, orders: new Set(), buyers: new Set(), units: 0, priorUnits: 0, values: new Map() };
      groups.set(key, row);
      if (!currentOrder) { row.priorUnits += quantity; continue; }
      row.orders.add(order.id);
      row.buyers.add(order.company_id);
      row.units += quantity;
      if (!row.example || order.order_date > row.example.order_date) row.example = order;
      const unitPrice: unknown = item.unitPriceMinor;
      const code = order.currency?.trim();
      if (code && /^[A-Z]{3}$/.test(code) && typeof unitPrice === "number" && unitPrice >= 0 && Number.isSafeInteger(unitPrice)
        && Number.isSafeInteger(unitPrice * quantity)) row.values.set(code, (row.values.get(code) ?? 0) + unitPrice * quantity);
      else missingValue++;
    }
  }
  const activeMarkets = [...groups.values()].filter(row => row.units > 0)
    .sort((a, b) => b.buyers.size - a.buyers.size || b.orders.size - a.orders.size || b.units - a.units
      || a.market.localeCompare(b.market, language) || a.sku.localeCompare(b.sku, language));
  return { rows: activeMarkets.slice(0, 12), total: activeMarkets.length, unknownCountry, skippedLines, missingValue };
}

type ProductInput = { demand: ReturnType<typeof summarizeProductMarkets>; orders: OwnerCoverage;
  products?: OwnerSource<{ sku: string; name: string; active: boolean }>; current: Range; prior: Range; timezone: string };

export function presentProductMarkets({ demand, orders, products, current, prior, timezone }: ProductInput, language: AppLanguage): OwnerHomeReport {
  const { t, number, signed, money, orderLink } = formatters(language);
  const catalog = new Map(products?.rows.map(product => [product.sku, product]));
  const comparable = known(orders);
  const recommended = comparable ? demand.rows.filter(row => catalog.get(row.sku)?.active && row.buyers.size >= 2 && row.units > row.priorUnits).slice(0, 3) : [];
  const presentSku = (sku: string) => {
    const product = catalog.get(sku);
    return product ? { text: [product.name?.trim(), sku].filter(Boolean).join(" · "), href: `/products/${encodeURIComponent(sku)}` } : sku;
  };
  const sections: OwnerHomeReport["sections"] = [];
  if (demand.rows.length) sections.push({ kind: "table", title: t("Confirmed product sales by market", "各市场已确认产品销售"),
    columns: [t("Product", "产品"), t("Market", "市场"), t("Purchasing companies", "采购企业"), t("Orders", "订单"),
      t("Units vs prior", "销量对比上期"), t("Unit change", "销量变动"), t("Recorded line value", "已记录行金额"), t("Example order", "订单示例")],
    rows: demand.rows.map(row => [presentSku(row.sku), row.market, number(row.buyers.size), number(row.orders.size),
      `${number(row.units)} / ${number(row.priorUnits)}`, comparable ? signed(row.units - row.priorUnits) : unavailable,
      [...row.values].sort(([a], [b]) => a.localeCompare(b)).map(([code, amount]) => money(code, amount)).join(" · ") || unavailable, orderLink(row.example)]),
  });
  if (recommended.length) sections.push({ kind: "list", title: t("Outreach to test", "建议试行的拓展"), ordered: true,
    items: recommended.map(row => ({ title: `${row.market} · ${catalog.get(row.sku)?.name?.trim() || row.sku}`,
      detail: t(`${number(row.buyers.size)} purchasing companies and ${signed(row.units - row.priorUnits)} ordered units. Check supply and test outreach with similar accounts in this market.`,
        `有 ${number(row.buyers.size)} 家采购企业，订购数量变动 ${signed(row.units - row.priorUnits)} 件。先核实供货，再向该市场的同类客户试行拓展。`),
      href: `/products/${encodeURIComponent(row.sku)}` })),
  });
  const summary = recommended.length ? t(`Start with ${recommended[0].market} for ${catalog.get(recommended[0].sku)?.name?.trim() || recommended[0].sku}. The SKU has more units and at least two purchasing companies in this market.`,
    `建议先拓展 ${recommended[0].market} 的 ${catalog.get(recommended[0].sku)?.name?.trim() || recommended[0].sku}。该产品销量增长，且在当地有至少两家采购企业。`)
    : !comparable ? t("Order coverage is incomplete. The report shows observed product sales and leaves outreach priorities open.", "订单覆盖不完整。报告展示已查到的产品销量，暂不确定拓展优先级。")
      : demand.total ? t("The report shows the top product markets by buyer count. None of the rows shown combines rising units, at least two purchasing companies and an active catalog listing.", "报告按采购企业数展示主要产品市场。所列结果中暂无同时满足销量增长、至少两家采购企业及目录在售的组合。")
        : t("No confirmed product lines with a saved SKU and a recognized customer country were found in the recent period.", "近期未找到包含已保存 SKU 且客户国别可识别的已确认订单产品行。" );
  const coverage = [t(...orderBasis), t("Order lines are grouped by saved product SKU or the recorded line SKU. Line values use quantity × saved unit price in each currency. Outreach is a test based on recorded demand.",
    "按已保存产品 SKU 或订单行 SKU 汇总。行金额按各币种的订购量乘以记录单价计算。拓展建议基于已记录的采购需求试行。"),
    demand.total > demand.rows.length ? t(`Showing ${number(demand.rows.length)} of ${number(demand.total)} observed product-market combinations.`, `已展示 ${number(demand.total)} 个可见产品市场组合中的 ${number(demand.rows.length)} 个。`) : "",
    demand.unknownCountry ? t(`${number(demand.unknownCountry)} observed orders had a missing or unrecognized country.`, `有 ${number(demand.unknownCountry)} 笔订单的客户国别缺失或无法识别。`) : "",
    demand.skippedLines ? t(`Some order items lacked readable quantities or SKUs.`, "部分订单行缺少可用数量或 SKU。") : "",
    demand.missingValue ? t(`${number(demand.missingValue)} observed recent items lacked a usable price or currency.`, `近期订单中有 ${number(demand.missingValue)} 个明细缺少有效单价或币种。`) : "",
    coverageNote(t("purchase-order lines", "采购订单行"), orders, language), products ? coverageNote(t("product catalog", "产品目录"), products.coverage, language) : "",
  ].filter(Boolean).join(" ");
  return { summary, period: `${rangeLabel(current)} / ${rangeLabel(prior)}${inWorkspace(timezone)}`, sections, coverage };
}
