import { z } from "zod";

export const LEAD_CATALOG_PRODUCT_MAX_LENGTH = 160;
export const LEAD_CATALOG_CATEGORY_MAX_LENGTH = 160;
export const LEAD_CATALOG_MAX_MATCH_CATEGORIES = 8;

export const leadCatalogCountryFilter = z.string().trim().max(100).optional().transform(country => country || null);
const category = z.string().trim().min(1).max(LEAD_CATALOG_CATEGORY_MAX_LENGTH);

export const leadCatalogSearchRequest = z.union([
  z.strictObject({ country: leadCatalogCountryFilter, product: z.string().trim().min(2).max(LEAD_CATALOG_PRODUCT_MAX_LENGTH) }),
  z.strictObject({
    country: leadCatalogCountryFilter,
    categories: z.array(category).min(1).max(LEAD_CATALOG_MAX_MATCH_CATEGORIES),
    page: z.number().int().min(1).max(10000),
  }),
]);

export type LeadCatalogCompany = {
  id: string;
  name: string;
  country: string;
  city: string | null;
  category: string;
  website: string | null;
};

export type LeadCatalogCompanyProfile = {
  addresses: string[];
  postalCodes: string[];
  products: string[];
};

export type LeadCatalogCompanyContact = {
  id: string;
  name: string | null;
  role: string | null;
  emails: string[];
  phones: string[];
  faxes: string[];
};

export type LeadCatalogCompanyDetails = {
  categories: string[];
  website: string | null;
  city: string | null;
  profile: LeadCatalogCompanyProfile | null;
  contacts: {
    items: LeadCatalogCompanyContact[];
    page: number;
    pageSize: number;
    total: number;
  };
};

export type LeadCatalogPage = {
  companies: LeadCatalogCompany[];
  page: number;
  pageSize: number;
  total: number;
};

export type LeadCatalogSearchMode = "companies" | "contacts";

export type LeadCatalogCompanyLookupPage = LeadCatalogPage & {
  exactNameMatch: boolean;
};

export type LeadCatalogContactPage = {
  contacts: (LeadCatalogCompanyContact & { company: LeadCatalogCompany })[];
  page: number;
  pageSize: number;
  total: number;
};

export type LeadCatalogTotals = {
  companies: number;
  contacts: number;
  countries: number;
};

export type LeadCatalogResult = LeadCatalogPage & {
  country: string;
  product: string;
  productCategory: string | null;
  categories: string[];
  matchMethod: "ai" | "keyword" | "none";
};
