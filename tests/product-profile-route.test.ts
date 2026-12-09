import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ts from "typescript";
import type { ProductWebsiteTemplate, ProductWebsiteTemplateSettings } from "../components/product-website-template.tsx";

const require = createRequire(import.meta.url);

function load<T = { default: (props: { params: Promise<{ sku: string }> }) => Promise<React.ReactNode> }>(file: string, dependencies: Record<string, unknown>) {
  const exports = {} as T;
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name: string) => dependencies[name] ?? require(name) });
  return exports;
}

function fixture(products = [{ sku: "ABS", name: "ABS filament" }], { role = "admin", mode = "live", canUseWebsite = false, sharedProduct = true } = {}) {
  let authorized = false;
  let scoped = false;
  let templateReads = 0;
  const details = load("app/products/[sku]/product-detail.tsx", {
    "next/navigation": { notFound() { throw new Error("NOT_FOUND"); } },
    "@/lib/auth": { async requireWorkspaceMember() { authorized = true; return { role, workspaceId: "tenant-a", workspaceName: "Test business" }; } },
    "@/lib/billing/feature-access": { workspaceHasFeature: async (id: string, feature: string) => {
      assert.equal(scoped, true);
      assert.equal(id, "tenant-a");
      assert.equal(feature, "website");
      return canUseWebsite;
    } },
    "@/lib/data/crm": { async listProducts(skus: string[]) {
      assert.ok(authorized);
      assert.deepEqual(Array.from(skus), ["ABS"]);
      return { mode, products };
    } },
    "@/lib/data/website-catalog": { websiteProductSegment: () => "~QUJT", hasWebsiteCatalogProduct: async (id: string, sku: string) => {
      assert.equal(scoped, true);
      assert.equal(id, "tenant-a");
      assert.equal(sku, "ABS");
      return sharedProduct;
    } },
    "@/lib/data/portal-design": { async getPortalDesign(brandName: string) {
      assert.equal(scoped, true);
      assert.equal(brandName, "Test business");
      templateReads++;
      return { revision: 5, published: {} };
    } },
    "@/lib/website-shared-content": { getWebsiteProductTemplateAssignment(_view: unknown, segment: string) {
      assert.equal(segment, "~QUJT");
      return { templates: [{ id: "product-template-guide", name: "Guide" }], templateId: "product-template-guide" };
    } },
    "@/lib/workspace-context": { async withWorkspaceViewer(viewer: { role: string }, work: () => Promise<unknown>) {
      assert.equal(viewer.role, "admin");
      scoped = true;
      try { return await work(); }
      finally { scoped = false; }
    } },
    "@/components/products-catalog-v2": { ProductDetail: ({ product, websiteTemplate }: { product: { name: string }; websiteTemplate?: ProductWebsiteTemplateSettings }) =>
      React.createElement("form", null, product.name, websiteTemplate && React.createElement("output", null, JSON.stringify(websiteTemplate))) },
  });
  const page = load("app/products/[sku]/page.tsx", {
    "./product-detail": details,
    "@/app/products/page": { default: () => React.createElement("div", { "data-catalog": true }, "Product list") },
    "@/components/product-profile-sheet": { ProductProfileSheet: ({ children, returnToCatalog }: { children: React.ReactNode; returnToCatalog: boolean }) => {
      assert.equal(returnToCatalog, true);
      return React.createElement("section", { role: "dialog" }, children);
    } },
  });
  return { page, details, templateReads: () => templateReads };
}

test("refreshing or directly opening a product renders its dialog over the catalog", async () => {
  const { page } = fixture();
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ sku: "ABS" }) }));
  assert.match(html, /data-catalog="true"/);
  assert.match(html, /role="dialog"><form>ABS filament<\/form>/);
  assert.equal((html.match(/role="dialog"/g) ?? []).length, 1);
});

test("in-app interception loads only the details inside the existing sheet layout", async () => {
  const { details } = fixture();
  const page = load("app/@product/(.)products/[sku]/page.tsx", {
    "@/app/products/[sku]/product-detail": details,
  });
  assert.equal(page.default, details.default);
  const html = renderToStaticMarkup(await page.default({ params: Promise.resolve({ sku: "ABS" }) }));
  assert.equal(html, "<form>ABS filament</form>");
});

test("missing products still return not found on direct and intercepted routes", async () => {
  const { page, details } = fixture([]);
  for (const route of [page, details]) {
    await assert.rejects(route.default({ params: Promise.resolve({ sku: "ABS" }) }), /NOT_FOUND/);
  }
});

test("only administrators of an eligible workspace see templates for its shared website products", async () => {
  const params = Promise.resolve({ sku: "ABS" });
  const allowed = fixture(undefined, { canUseWebsite: true });
  const html = renderToStaticMarkup(await allowed.details.default({ params }));
  assert.match(html, /Guide/);
  assert.match(html, /&quot;revision&quot;:5,&quot;published&quot;:true/);
  assert.equal(allowed.templateReads(), 1);
  for (const options of [{ role: "operator" }, { sharedProduct: false }, { mode: "demo" }, { canUseWebsite: false }]) {
    const denied = fixture(undefined, { canUseWebsite: true, ...options });
    assert.doesNotMatch(renderToStaticMarkup(await denied.details.default({ params })), /<output>/);
    assert.equal(denied.templateReads(), 0);
  }
});

test("saving or clearing a storefront template submits its own revision without saving private product edits", async () => {
  const dom = new JSDOM("<!doctype html><main></main>");
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT") };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.querySelector("main")!);
  const calls: { sku: string; templateId: string | null; revision: number }[] = [];
  const component = load<{ ProductWebsiteTemplate: typeof ProductWebsiteTemplate }>("components/product-website-template.tsx", {
    "@/app/customer-portal/actions": { updateWebsiteProductTemplate: async (input: typeof calls[number]) => {
      calls.push({ ...input });
      return { saved: { revision: input.revision + 1 } };
    } },
    "@/components/ui/button": { Button: ({ type, disabled, onClick, children }: React.ComponentProps<"button">) => React.createElement("button", { type, disabled, onClick }, children) },
    "@/components/ui/card": { Card: "section" },
    "@/components/ui/label": { Label: "label" },
  });
  let productSaves = 0;
  try {
    await React.act(async () => root.render(React.createElement("form", { onSubmit: () => productSaves++ }, React.createElement(component.ProductWebsiteTemplate, {
      sku: "ABS", settings: { templates: [{ id: "product-template-guide", name: "Guide" }], revision: 5, published: true }, disabled: false, onBusyChange() {},
    }))));
    const select = document.querySelector("select")!;
    const button = document.querySelector("button")!;
    assert.equal(button.disabled, true);
    async function choose(templateId: string) {
      await React.act(async () => {
        select.value = templateId;
        select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      });
      assert.equal(button.disabled, false);
      await React.act(async () => button.click());
      assert.equal(button.disabled, true);
    }
    await choose("product-template-guide");
    await choose("");
    assert.deepEqual(calls, [{ sku: "ABS", templateId: "product-template-guide", revision: 5 }, { sku: "ABS", templateId: null, revision: 6 }]);
    assert.equal(productSaves, 0);
    assert.equal(document.querySelector('[role="status"]')?.textContent, "Product template saved.");
  } finally {
    await React.act(async () => root.unmount());
    Object.assign(globalThis, previous);
    dom.window.close();
  }
});
