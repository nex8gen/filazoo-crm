import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as catalog from "../lib/ai-lead-catalog.ts";
import { classifyLeadCatalogProduct } from "../lib/ai/lead-catalog-classifier.ts";
import { matchLeadCatalogKeywords } from "../lib/ai/lead-catalog-keywords.ts";

const viewer = { id: "member", workspaceId: "real-workspace", role: "viewer", subscriptionActive: true };
const labels = ["Toys", "Kitchenware"];
const source = ts.transpileModule(readFileSync(new URL("../app/api/ai/leads/catalog/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function load(options: { signedIn?: boolean; subscription?: boolean; enabled?: boolean; aiUnavailable?: boolean; country?: string | null } = {}) {
  const calls: string[] = [];
  const expectedCountry = options.country === undefined ? "Canada" : options.country;
  const deps: Record<string, unknown> = {
    "@/lib/auth": { getWorkspaceViewer: async () => options.signedIn === false ? null : { ...viewer, subscriptionActive: options.subscription !== false } },
    "@/lib/ai-lead-catalog": catalog,
    "@/lib/ai/lead-catalog-classifier": { classifyLeadCatalogProduct },
    "@/lib/ai/lead-catalog-keywords": { matchLeadCatalogKeywords },
    "@/lib/ai/lead-catalog-generation": {
      generateLeadCatalogText: async (actor: string, body: Record<string, unknown>) => {
        calls.push("classify");
        assert.equal(actor, viewer.id);
        if (options.aiUnavailable) throw new Error("AI allowance exhausted");
        assert.deepEqual(JSON.parse(String(body.input)), {
          product: "Wooden puzzles", companyCategories: [{ id: "c1", label: "Toys" }, { id: "c2", label: "Kitchenware" }],
        });
        assert.equal(body.tools, undefined);
        return JSON.stringify({ productCategory: "Puzzles", categoryIds: ["c1"] });
      },
    },
    "@/lib/data/ai-lead-catalog": {
      readLeadCatalogCategories: async (actor: typeof viewer, country: string | null) => {
        calls.push("facets");
        assert.equal(actor.workspaceId, viewer.workspaceId);
        assert.equal(country, expectedCountry);
        return labels;
      },
      searchLeadCatalog: async (actor: typeof viewer, input: { country: string | null; categories: string[]; page: number }) => {
        calls.push("search");
        assert.equal(actor.workspaceId, viewer.workspaceId);
        assert.equal(input.country, expectedCountry);
        return { page: input.page, pageSize: 25, total: input.categories.length, companies: [] };
      },
    },
    "@/lib/data/ai-settings": { getAiSettings: async () => ({ policy: { enabled: options.enabled !== false } }) },
    "@/lib/workspace-context": { withWorkspaceViewer: (_actor: typeof viewer, work: () => Promise<unknown>) => work() },
  };
  const api = {} as { POST: (request: Request) => Promise<Response> };
  vm.runInNewContext(source, { exports: api, require: (name: string) => deps[name], Response, URL, Buffer });
  return { post: api.POST, calls };
}

function request(body: object, origin = "https://crm.test") {
  return new Request("https://crm.test/api/ai/leads/catalog", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

test("directory search requires an active authenticated workspace and rejects injected workspace scope", async () => {
  const body = { country: "Canada", product: "Wooden puzzles" };
  const anonymous = load({ signedIn: false });
  assert.equal((await anonymous.post(request(body))).status, 401);
  assert.deepEqual(anonymous.calls, []);
  const inactive = load({ subscription: false });
  assert.equal((await inactive.post(request(body))).status, 403);
  assert.deepEqual(inactive.calls, []);
  const signedIn = load();
  assert.equal((await signedIn.post(request(body, "https://another.test"))).status, 403);
  assert.equal((await signedIn.post(request({ ...body, workspaceId: "another" }))).status, 400);
  assert.deepEqual(signedIn.calls, []);
});

test("read-only members can classify products and then page matches without another AI request", async () => {
  const authenticated = load();
  const response = await authenticated.post(request({ country: "Canada", product: "Wooden puzzles" }));
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const result = await response.json();
  assert.equal(result.productCategory, "Puzzles");
  assert.deepEqual(result.categories, ["Toys"]);
  assert.equal(result.matchMethod, "ai");
  const next = await authenticated.post(request({ country: "Canada", categories: result.categories, page: 2 }));
  assert.equal((await next.json()).page, 2);
  assert.deepEqual(authenticated.calls, ["facets", "classify", "search", "search"]);
});

test("directory keyword search works when classification is disabled or its allowance is unavailable", async () => {
  for (const options of [{ enabled: false }, { aiUnavailable: true }]) {
    const authenticated = load(options);
    const response = await authenticated.post(request({ country: "Canada", product: "Toys" }));
    const result = await response.json();
    assert.equal(result.matchMethod, "keyword");
    assert.deepEqual(result.categories, ["Toys"]);
    assert.deepEqual(authenticated.calls, options.enabled === false ? ["facets", "search"] : ["facets", "classify", "search"]);
  }
});

test("product matching and pagination support an unfiltered country scope", async () => {
  const authenticated = load({ country: null });
  const response = await authenticated.post(request({ product: "Wooden puzzles" }));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.country, "");
  assert.deepEqual(result.categories, ["Toys"]);
  const next = await authenticated.post(request({ country: result.country, categories: result.categories, page: 2 }));
  assert.equal((await next.json()).page, 2);
  assert.deepEqual(authenticated.calls, ["facets", "classify", "search", "search"]);
  assert.equal((await authenticated.post(request({ country: "x".repeat(101), product: "Wooden puzzles" }))).status, 400);
});

test("directory company details return only the requested contact page to active members with no caching", async () => {
  const id = "6aebdf5d-12c1-4101-91b9-70815be35e08";
  const detailSource = ts.transpileModule(readFileSync(new URL("../app/api/ai/leads/catalog/[id]/route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const details: catalog.LeadCatalogCompanyDetails = {
    categories: ["Toys"], city: null, website: null,
    profile: { addresses: ["123 Demo Lane"], postalCodes: ["12345"], products: ["Toy components"] },
    contacts: {
      items: [{ id: "91fc4472-0600-4c4f-8d07-a70b3c89ce8f", name: null, role: null, emails: ["contact@example.test"], phones: ["+1 555-0100"], faxes: [] }],
      page: 2, pageSize: 25, total: 26,
    },
  };
  let actor: typeof viewer | null = null;
  let result: catalog.LeadCatalogCompanyDetails | null = details;
  const pagesRead: number[] = [];
  const deps: Record<string, unknown> = {
    zod: { z },
    "@/lib/auth": { getWorkspaceViewer: async () => actor },
    "@/lib/data/ai-lead-catalog": {
      readLeadCatalogCompanyDetails: async (member: typeof viewer, companyId: string, page: number, signal: AbortSignal) => {
        assert.equal(member, viewer);
        assert.equal(companyId, id);
        assert.ok(signal instanceof AbortSignal);
        pagesRead.push(page);
        return result;
      },
    },
  };
  const api = {} as { GET: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response> };
  vm.runInNewContext(detailSource, { exports: api, require: (name: string) => deps[name], Response, URL });
  async function read(query = "", companyId = id) {
    const response = await api.GET(new Request(`https://crm.test/api/ai/leads/catalog/${companyId}${query}`), { params: Promise.resolve({ id: companyId }) });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response;
  }

  assert.equal((await read()).status, 401);
  actor = { ...viewer, subscriptionActive: false };
  assert.equal((await read()).status, 403);
  actor = viewer;
  assert.equal((await read("", "invalid")).status, 400);
  assert.equal((await read("?contactPage=0")).status, 400);
  assert.equal((await read("?contactPage=1.5")).status, 400);
  assert.deepEqual(pagesRead, []);

  assert.deepEqual(await (await read("?contactPage=2")).json(), { details });
  result = null;
  assert.equal((await read()).status, 404);
  assert.deepEqual(pagesRead, [2, 1]);
});

test("direct company and contact lookups scope directory searches to the active workspace", async () => {
  const lookupSource = ts.transpileModule(readFileSync(new URL("../app/api/ai/leads/catalog/lookup/route.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  type Lookup = { country: string | null; query: string; mode: catalog.LeadCatalogSearchMode; precise: boolean; page: number };
  let actor: typeof viewer | null = null;
  const calls: Lookup[] = [];
  const deps: Record<string, unknown> = {
    zod: { z },
    "@/lib/auth": { getWorkspaceViewer: async () => actor },
    "@/lib/ai-lead-catalog": catalog,
    "@/lib/data/ai-lead-catalog-lookup": {
      lookupLeadCatalog: async (member: typeof viewer, input: Lookup, signal: AbortSignal) => {
        assert.equal(member.workspaceId, viewer.workspaceId);
        assert.ok(signal instanceof AbortSignal);
        calls.push(input);
        const matches = input.mode === "contacts" ? { contacts: [] } : { companies: [], exactNameMatch: false };
        return { ...matches, total: 0, page: input.page, pageSize: 25 };
      },
    },
  };
  const api = {} as { POST: (request: Request) => Promise<Response> };
  vm.runInNewContext(lookupSource, { exports: api, require: (name: string) => deps[name], Response, URL, Buffer });
  const contactQuery = { country: "Canada", query: " Example Buyer ", mode: "contacts", precise: true, page: 2 } as const;
  assert.equal((await api.POST(request(contactQuery))).status, 401);
  actor = { ...viewer, subscriptionActive: false };
  assert.equal((await api.POST(request(contactQuery))).status, 403);
  actor = viewer;
  assert.equal((await api.POST(request(contactQuery, "https://another.test"))).status, 403);
  assert.equal((await api.POST(request({ ...contactQuery, workspaceId: "another" }))).status, 400);
  assert.equal((await api.POST(request({ ...contactQuery, mode: "customers" }))).status, 400);
  assert.deepEqual(calls, []);

  const contactResponse = await api.POST(request(contactQuery));
  assert.equal(contactResponse.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await contactResponse.json(), { contacts: [], total: 0, page: 2, pageSize: 25 });
  const companyQuery = { ...contactQuery, query: "Atlas", mode: "companies", precise: false, page: 1 } as const;
  assert.deepEqual(await (await api.POST(request(companyQuery))).json(), { companies: [], exactNameMatch: false, total: 0, page: 1, pageSize: 25 });
  const allContactQuery = { query: "Buyer@example.test", mode: "contacts", precise: true, page: 1 } as const;
  assert.equal((await api.POST(request(allContactQuery))).status, 200);
  assert.equal((await api.POST(request({ ...companyQuery, country: "  " }))).status, 200);
  assert.equal((await api.POST(request({ ...companyQuery, country: "x".repeat(101) }))).status, 400);
  assert.deepEqual(calls, [
    { ...contactQuery, query: "Example Buyer" },
    companyQuery,
    { ...allContactQuery, country: null },
    { ...companyQuery, country: null },
  ]);
});
