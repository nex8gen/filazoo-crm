import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";
import * as files from "../lib/email-files.ts";
import * as domains from "../lib/portal-domains.ts";
import { defaultPortalDesign } from "../lib/portal-design.ts";
import { createWebsiteSection, portalWebsiteDesign } from "../lib/portal-website-design.ts";
import * as productImages from "../lib/product-images.ts";
import * as productMedia from "../lib/product-media.ts";
import { workspaceFetch } from "../lib/supabase/workspace-fetch.ts";
import * as catalogTypes from "../lib/website-catalog.ts";
import * as scope from "../lib/workspace-context.ts";
import * as workspaces from "../lib/workspaces.ts";

const workspaceId = "5c7db15c-21a9-4f23-8b49-848bee10bd88";
const otherWorkspace = "e2a2d33c-71c4-4a1a-8489-959f31ce5a70";
const viewer = { workspaceId, id: "5ef05d40-0bdb-43a6-8c14-4ba67bd27799", subscriptionActive: true };
const imageId = "843265ed-1c73-4be0-9f87-a47554e087ef";
const privateImageUrl = `/api/product-images/${viewer.id}/${imageId}.png`;
const libraryImageUrl = `/api/product-media/${imageId}/media.png`;
const publicImageUrl = `/api/customer/website-product-image/${workspaceId}/PLA-1/image`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+bBuoAAAAASUVORK5CYII=", "base64");
const row = {
  sku: "PLA-1", name: " Corporate PLA ", material: "PLA", diameter: "1.75 mm", weight: "Not specified", color: "Blue, Blue, White",
  image_url: libraryImageUrl, price: 22, moq: 500, description: "Private buyer discount", tags: ["price-tier:500:22"], stock_status: "Warehouse A",
};
const productSegment = (sku: string) => `~${Buffer.from(sku, "utf8").toString("base64url")}`;

function load<Module>(path: string, dependencies: Record<string, unknown>) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, require: (name: string) => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, Request, Response, URL });
  return exports as Module;
}

function publication(style?: NonNullable<ReturnType<typeof createWebsiteSection>["style"]>) {
  const design = defaultPortalDesign();
  const website = portalWebsiteDesign(design);
  website.pages[0].sections = [{ ...createWebsiteSection("products", "inventory"), style }];
  return { ...design, website };
}

function catalog(fetcher: typeof fetch, options: {
  published?: ReturnType<typeof publication> | null;
  featureAllowed?: boolean;
  readLibraryImage?: (path: string) => Promise<Blob>;
} = {}) {
  const { published = publication(), featureAllowed = true, readLibraryImage } = options;
  return load<typeof import("../lib/data/website-catalog.ts")>("lib/data/website-catalog.ts", {
    "node:buffer": { Buffer }, "server-only": {}, react: { cache: (fn: unknown) => fn }, "../billing/feature-access": { workspaceHasFeature: async (_id: string, feature: string) => {
      assert.equal(feature, "website");
      return featureAllowed;
    } }, "../email-files": files, "../product-images": productImages, "../product-media": productMedia,
    "../supabase/admin": { createSupabaseAdmin: () => createClient("https://catalog.supabase.test", "synthetic-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { retry: false },
      global: { fetch: workspaceFetch(async () => scope.currentWorkspaceContext() ?? null, fetcher) },
    }) }, "../website-catalog": catalogTypes, "../workspace-context": scope, "../workspaces": workspaces,
    "./product-media": { readProductLibraryImage: readLibraryImage ?? (() => assert.fail("Unexpected library image read.")) },
    "./public-website": { getPublicWebsite: async (id: string) => id === workspaceId && featureAllowed ? published : null,
      workspaceWebsitePath: async (id: string) => `/website/${id === "legacy" ? workspaceId : id}` },
  });
}

function json<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }

test("the live catalog queries only active shared workspace rows and uses stable pagination", async () => {
  let newest = row;
  const pages: string[] = [];
  const { readWebsiteCatalog } = catalog(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/products");
    assert.equal(url.searchParams.get("select"), "sku,name,material,diameter,weight,color,image_url");
    assert.equal(url.searchParams.get("workspace_id"), `eq.${workspaceId}`);
    assert.equal(url.searchParams.get("active"), "eq.true");
    assert.equal(url.searchParams.get("sku"), "not.ilike.SAMPLE-%");
    assert.equal(url.searchParams.get("name"), "not.ilike.[sample]%");
    assert.equal(url.searchParams.get("order"), "sheet_updated_at.desc.nullslast,sku.asc");
    assert.equal(url.searchParams.get("limit"), "25");
    assert.equal(init?.cache, "no-store");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-crm-workspace-id"), workspaceId);
    assert.equal(headers.get("x-crm-user-id"), null);
    const offset = url.searchParams.get("offset")!;
    pages.push(offset);
    if (offset === "48") return Response.json({ code: "PGRST103", message: "Out of range" }, { status: 416 });
    if (offset === "24") return Response.json([newest]);
    return Response.json([newest, ...Array.from({ length: 24 }, (_, i) => ({ ...row, sku: `TEST-${i}`, image_url: null }))]);
  });
  const result = json(await readWebsiteCatalog(workspaceId));
  assert.equal(result.products.length, 24);
  assert.equal(result.hasNextPage, true);
  assert.deepEqual(result.products[0], {
    sku: "PLA-1", segment: productSegment("PLA-1"), name: "Corporate PLA", material: "PLA", diameter: "1.75 mm", weight: "", colors: ["Blue", "White"], imageUrl: publicImageUrl,
  });
  assert.equal(result.products[1].imageUrl, "");
  newest = { ...row, sku: "NEW", name: "Shared upload", image_url: "https://images.example.com/cover.png?v=2" };
  assert.equal((await readWebsiteCatalog(workspaceId)).products[0].name, "Shared upload");
  assert.deepEqual(json(await readWebsiteCatalog(workspaceId, { page: 2 })), {
    page: 2, hasNextPage: false, products: [{ ...result.products[0], sku: "NEW", segment: productSegment("NEW"), name: "Shared upload", imageUrl: newest.image_url }],
  });
  assert.deepEqual(json(await readWebsiteCatalog(workspaceId, { page: 3 })), { products: [], page: 3, hasNextPage: false });
  assert.deepEqual(pages, ["0", "0", "24", "48"]);
});

test("catalog search quotes terms and keeps the active workspace and pagination filters", async () => {
  const filters: (string | null)[] = [];
  const { readWebsiteCatalog } = catalog(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-crm-workspace-id"), workspaceId);
    assert.equal(headers.get("x-crm-user-id"), null);
    assert.equal(url.searchParams.get("workspace_id"), `eq.${workspaceId}`);
    assert.equal(url.searchParams.get("active"), "eq.true");
    assert.equal(url.searchParams.get("sku"), "not.ilike.SAMPLE-%");
    assert.equal(url.searchParams.get("name"), "not.ilike.[sample]%");
    assert.equal(url.searchParams.get("offset"), "24");
    assert.equal(url.searchParams.get("limit"), "25");
    filters.push(url.searchParams.get("or"));
    return Response.json([row]);
  });
  const query = '  PLA_50% "clear", roll\\size  ';
  const literalPattern = JSON.stringify(String.raw`%PLA\_50\% "clear", roll\\size%`);
  const result = await readWebsiteCatalog(workspaceId, { page: 2, query });
  assert.equal(result.products[0]?.sku, row.sku);
  assert.equal(result.page, 2);
  await readWebsiteCatalog(workspaceId, { page: 2, query: "  " });
  assert.equal((await readWebsiteCatalog(otherWorkspace, { page: 2, query })).products.length, 0);
  assert.deepEqual(filters, [`(name.ilike.${literalPattern},sku.ilike.${literalPattern},material.ilike.${literalPattern})`, null]);
});

test("part number search matches only SKUs within the active public workspace catalog", async () => {
  const query = '  PLA_50% "clear", roll\\size  ';
  let reads = 0;
  const { readWebsiteCatalog } = catalog(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-crm-workspace-id"), workspaceId);
    assert.equal(headers.get("x-crm-user-id"), null);
    assert.equal(url.searchParams.get("workspace_id"), `eq.${workspaceId}`);
    assert.equal(url.searchParams.get("active"), "eq.true");
    assert.deepEqual(url.searchParams.getAll("sku"), ["not.ilike.SAMPLE-%", String.raw`ilike.%PLA\_50\% "clear", roll\\size%`]);
    assert.equal(url.searchParams.get("name"), "not.ilike.[sample]%");
    assert.equal(url.searchParams.get("or"), null);
    assert.equal(url.searchParams.get("offset"), "24");
    reads++;
    return Response.json([row]);
  });
  assert.equal((await readWebsiteCatalog(workspaceId, { page: 2, query, skuOnly: true })).products[0]?.sku, row.sku);
  assert.deepEqual(json(await readWebsiteCatalog(otherWorkspace, { page: 2, query, skuOnly: true })), { page: 2, products: [], hasNextPage: false });
  assert.equal(reads, 1);
});

test("draft and hidden sections do not permit public product reads, and staff preview requires a matching feature-enabled workspace", async () => {
  const noRequests = async () => assert.fail("The product table should stay unread.");
  const hidden = catalog(noRequests, { published: publication({ desktopVisible: false, mobileVisible: false }) });
  assert.equal((await hidden.readWebsiteCatalog(workspaceId)).products.length, 0);
  assert.equal(await hidden.readWebsiteCatalogImage(workspaceId, "PLA-1"), null);
  const unentitled = catalog(noRequests, { featureAllowed: false });
  assert.equal((await scope.withWorkspaceViewer(viewer, () => unentitled.readWebsiteCatalog(workspaceId, { preview: true }))).products.length, 0);

  const reader = catalog(async (_input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-crm-workspace-id"), workspaceId);
    assert.equal(headers.get("x-crm-user-id"), viewer.id);
    return Response.json([row]);
  }, { published: null });
  assert.equal((await reader.readWebsiteCatalog(workspaceId)).products.length, 0);
  assert.equal((await reader.readWebsiteCatalog(workspaceId, { preview: true })).products.length, 0);
  assert.equal((await scope.withWorkspaceViewer({ ...viewer, workspaceId: otherWorkspace }, () => reader.readWebsiteCatalog(workspaceId, { preview: true }))).products.length, 0);
  for (const id of [workspaceId, "legacy"]) {
    const preview = await scope.withWorkspaceViewer({ ...viewer, workspaceId: id }, () => reader.readWebsiteCatalog(id, { preview: true }));
    assert.equal(preview.products[0].imageUrl, `${publicImageUrl}?preview=1`);
  }
});

test("a public detail lookup uses the card's exact SKU and exposes only the published catalog projection", async () => {
  const sku = "PLA / 柠檬 #1.jpg";
  const segment = productSegment(sku);
  const reads: string[] = [];
  const reader = catalog(async (input, init) => {
    const url = new URL(String(input));
    const exactSku = url.searchParams.getAll("sku").find(filter => filter.startsWith("eq."));
    assert.equal(url.searchParams.get("workspace_id"), `eq.${workspaceId}`);
    assert.equal(url.searchParams.get("active"), "eq.true");
    assert.equal(url.searchParams.get("sku"), "not.ilike.SAMPLE-%");
    assert.equal(url.searchParams.get("name"), "not.ilike.[sample]%");
    assert.equal(url.searchParams.get("select"), "sku,name,material,diameter,weight,color,image_url");
    assert.equal(init?.cache, "no-store");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("x-crm-workspace-id"), workspaceId);
    assert.equal(headers.get("x-crm-user-id"), null);
    if (url.searchParams.has("offset")) return Response.json([{ ...row, sku }]);
    assert.ok(exactSku);
    reads.push(exactSku);
    return Response.json(exactSku === `eq.${sku}` ? [{ ...row, sku }] : []);
  });
  const card = (await reader.readWebsiteCatalog(workspaceId)).products[0];
  assert.equal(card.segment, segment);
  assert.match(segment, /^~[A-Za-z0-9_-]+$/);
  assert.deepEqual(json(await reader.readWebsiteCatalogProduct(workspaceId, segment)), json(card));
  assert.equal(await reader.readWebsiteCatalogProduct(workspaceId, productSegment("Missing")), null);
  assert.equal(await reader.readWebsiteCatalogProduct(otherWorkspace, segment), null);
  assert.equal(await reader.readWebsiteCatalogProduct(workspaceId, `${segment}=`), null);
  assert.equal(await reader.readWebsiteCatalogProduct(workspaceId, "~_w"), null);
  assert.deepEqual(reads, [`eq.${sku}`, "eq.Missing"]);
});

test("product details require a visible published catalog and a workspace with website access", async () => {
  const noRequests = async () => assert.fail("The product table should stay unread.");
  const segment = productSegment(row.sku);
  for (const reader of [
    catalog(noRequests, { featureAllowed: false }),
    catalog(noRequests, { published: null }),
    catalog(noRequests, { published: publication({ desktopVisible: false, mobileVisible: false }) }),
  ]) {
    assert.equal(await reader.readWebsiteCatalogProduct(workspaceId, segment), null);
  }
});

test("shared product images resolve only through the matching active SKU and genuine raster bytes", async () => {
  const anyVisibleDevice = { published: publication({ desktopVisible: false }) };
  let downloads = 0;
  let asset = png;
  const { readWebsiteCatalogImage } = catalog(async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/products");
    assert.equal(new Headers(init?.headers).get("x-crm-workspace-id"), workspaceId);
    assert.equal(url.searchParams.get("workspace_id"), `eq.${workspaceId}`);
    assert.equal(url.searchParams.get("select"), "image_url");
    assert.equal(url.searchParams.get("active"), "eq.true");
    const sku = url.searchParams.getAll("sku");
    return Response.json(sku.includes("eq.PLA-1") ? [{ image_url: libraryImageUrl }] : sku.includes("eq.PERSONAL") ? [{ image_url: privateImageUrl }] : []);
  }, { ...anyVisibleDevice, readLibraryImage: async (path) => {
    assert.equal(path, libraryImageUrl);
    assert.equal(scope.currentWorkspaceContext()?.workspaceId, workspaceId);
    downloads++;
    return new Blob([asset]);
  } });
  assert.equal(await readWebsiteCatalogImage(otherWorkspace, "PLA-1"), null);
  assert.equal(await readWebsiteCatalogImage(workspaceId, "../PLA-1"), null);
  assert.equal(await readWebsiteCatalogImage(workspaceId, "INACTIVE"), null);
  assert.equal(await readWebsiteCatalogImage(workspaceId, "PERSONAL"), null);
  assert.equal(downloads, 0);
  const result = await readWebsiteCatalogImage(workspaceId, "PLA-1");
  assert.equal(downloads, 1);
  assert.equal(result?.contentType, "image/png");
  assert.deepEqual(Buffer.from(result!.bytes), png);
  asset = Buffer.from("<html>Wrong type</html>");
  assert.equal(await readWebsiteCatalogImage(workspaceId, "PLA-1"), null);
});

test("the public catalog excludes signed sources and resolves company library references under workspace scope", async () => {
  const svgImage = `/api/product-media/${imageId}/media.svg`;
  let libraryReads = 0;
  const reader = catalog(async (input) => {
    const url = new URL(String(input));
    const images = [libraryImageUrl, svgImage, "https://cdn.example.com/other.png?token=private", "https://user:pass@cdn.example.com/secret.png", `https://app.newai.xin${privateImageUrl}`, privateImageUrl];
    if (!url.searchParams.has("offset")) return Response.json([{ image_url: url.searchParams.getAll("sku").includes("eq.SVG") ? svgImage : libraryImageUrl }]);
    return Response.json(images.map((image_url, index) => ({ ...row, sku: index === 0 ? row.sku : `PLA-${index + 1}`, image_url })));
  }, { readLibraryImage: async (path) => {
    assert.equal(path, libraryImageUrl);
    assert.equal(scope.currentWorkspaceContext()?.workspaceId, workspaceId);
    assert.equal(scope.currentWorkspaceContext()?.userId, undefined);
    libraryReads++;
    return new Blob([png]);
  } });
  assert.deepEqual(json((await reader.readWebsiteCatalog(workspaceId)).products.map(product => product.imageUrl)), [publicImageUrl, "", "", "", "", ""]);
  const owned = await scope.withWorkspaceViewer(viewer, () => reader.readWebsiteCatalog(workspaceId, { preview: true }));
  const other = await scope.withWorkspaceViewer({ ...viewer, id: imageId }, () => reader.readWebsiteCatalog(workspaceId, { preview: true }));
  assert.equal(owned.products.at(-1)?.imageUrl, privateImageUrl);
  assert.equal(other.products.at(-1)?.imageUrl, "");
  assert.equal((await reader.readWebsiteCatalogImage(workspaceId, "PLA-1"))?.contentType, "image/png");
  assert.equal(await reader.readWebsiteCatalogImage(workspaceId, "SVG"), null);
  assert.equal(libraryReads, 1);
});

test("shared product covers support imported SKU text without using it as a URL path", async () => {
  const sku = "PLA / 柠檬 #1";
  const queries: string[] = [];
  const reader = catalog(async (input) => {
    const url = new URL(String(input));
    if (url.searchParams.has("offset")) return Response.json([{ ...row, sku, image_url: libraryImageUrl }]);
    queries.push(url.searchParams.getAll("sku").at(-1) ?? "");
    return Response.json([{ image_url: libraryImageUrl }]);
  }, { readLibraryImage: async () => new Blob([png]) });
  const { products } = await reader.readWebsiteCatalog(workspaceId);
  const segment = products[0].imageUrl.split("/").at(-2)!;
  assert.match(segment, /^~[A-Za-z0-9_-]+$/);
  assert.equal((await reader.readWebsiteCatalogImage(workspaceId, segment))?.contentType, "image/png");
  assert.equal(await reader.readWebsiteCatalogImage(workspaceId, `${segment}=`), null);
  assert.deepEqual(queries, [`eq.${sku}`]);
});

test("the product image endpoint binds custom hosts and authorizes preview requests only on platform hosts", async () => {
  type Route = typeof import("../app/api/customer/website-product-image/[workspaceId]/[sku]/image/route.ts");
  const calls: unknown[] = [];
  let member: typeof viewer | null = viewer;
  const { GET } = load<Route>("app/api/customer/website-product-image/[workspaceId]/[sku]/image/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => member },
    "@/lib/data/portal-domain-routing": { assertPortalWorkspaceHost: async (request: Request, id: string) => {
      if (new URL(request.url).hostname === "store.example.com" && id !== workspaceId) throw Error("Wrong workspace");
    } }, "@/lib/data/public-website": { workspaceWebsitePath: async (id: string) => `/website/${id}` },
    "@/lib/data/website-catalog": { readWebsiteCatalogImage: async (id: string, sku: string, preview?: true) => {
      calls.push([id, sku, preview, scope.currentWorkspaceContext()?.userId]);
      return { bytes: png, contentType: "image/png" };
    } }, "@/lib/portal-domains": domains, "@/lib/workspace-context": scope, "@/lib/workspaces": workspaces,
  });
  const get = (origin: string, preview = false, id = workspaceId) => GET(new Request(`${origin}${publicImageUrl}${preview ? "?preview=1" : ""}`), { params: Promise.resolve({ workspaceId: id, sku: "PLA-1" }) });
  assert.equal((await get("https://store.example.com", true)).status, 404);
  assert.equal((await get("https://store.example.com", false, otherWorkspace)).status, 404);
  assert.equal((await get("http://localhost", false, "not-a-workspace")).status, 404);
  const published = await get("https://store.example.com");
  assert.equal(published.status, 200);
  assert.equal(published.headers.get("Cache-Control"), "private, no-store");
  assert.equal(published.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(calls, [[workspaceId, "PLA-1", undefined, undefined]]);
  member = null;
  assert.equal((await get("http://localhost", true)).status, 404);
  member = { ...viewer, workspaceId: otherWorkspace };
  assert.equal((await get("http://localhost", true)).status, 404);
  member = viewer;
  assert.equal((await get("http://localhost", true)).status, 200);
  assert.deepEqual(calls[1], [workspaceId, "PLA-1", true, viewer.id]);
});
