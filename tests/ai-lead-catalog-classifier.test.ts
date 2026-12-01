import assert from "node:assert/strict";
import test from "node:test";
import { classifyLeadCatalogProduct } from "../lib/ai/lead-catalog-classifier.ts";

function response(productCategory: string | null, categoryIds: string[]) {
  return JSON.stringify({ productCategory, categoryIds });
}

test("classifies with one bounded text request and returns only the stored category labels", async () => {
  let calls = 0;
  const classification = await classifyLeadCatalogProduct({
    product: "  PLA 3D printing filament  ",
    categories: ["3D printing service bureau", "Filament distributor", "3D printing service bureau"],
    signal: new AbortController().signal,
    async call(body) {
      calls += 1;
      assert.equal(body.tools, undefined);
      assert.equal(body.store, false);
      assert.equal(body.max_output_tokens, 320);
      assert.deepEqual(JSON.parse(String(body.input)), {
        product: "PLA 3D printing filament",
        companyCategories: [{ id: "c1", label: "3D printing service bureau" }, { id: "c2", label: "Filament distributor" }],
      });
      return response("3D printing filament", ["c2", "c1", "c2"]);
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(classification, { productCategory: "3D printing filament", matchedCategories: ["Filament distributor", "3D printing service bureau"] });
});

test("prioritizes relevant categories and caps the UTF-8 request size", async () => {
  const categories = Array.from({ length: 230 }, (_, index) => `汽车经销商${index}`.repeat(18));
  categories.push("Filament distributor");
  const classification = await classifyLeadCatalogProduct({
    product: "3D printing filament",
    categories,
    signal: new AbortController().signal,
    async call(body) {
      const input = JSON.parse(String(body.input));
      assert.ok(new TextEncoder().encode(JSON.stringify(input.companyCategories)).length <= 9_001);
      assert.deepEqual(input.companyCategories[0], { id: "c1", label: "Filament distributor" });
      return response("3D printing consumables", ["c1"]);
    },
  });
  assert.deepEqual(classification.matchedCategories, ["Filament distributor"]);
});

test("classifies against translated directory labels while returning the original stored category", async () => {
  const classification = await classifyLeadCatalogProduct({
    product: "Ceramic plates",
    categories: ["陶瓷制品产品"],
    signal: new AbortController().signal,
    async call(body) {
      assert.deepEqual(JSON.parse(String(body.input)).companyCategories, [{ id: "c1", label: "Ceramic Products" }]);
      return response("Ceramic tableware", ["c1"]);
    },
  });
  assert.deepEqual(classification, { productCategory: "Ceramic tableware", matchedCategories: ["陶瓷制品产品"] });
});

test("rejects invented category IDs and allows a product classification with no suitable companies", async () => {
  const input = { product: "PLA filament", categories: ["Other"], signal: new AbortController().signal };
  await assert.rejects(classifyLeadCatalogProduct({ ...input, call: async () => response("3D printing consumables", ["c2"]) }), /invalid company category selection/);
  assert.deepEqual(await classifyLeadCatalogProduct({ ...input, call: async () => response("3D printing consumables", []) }), {
    productCategory: "3D printing consumables",
    matchedCategories: [],
  });
});

test("skips metered requests for an empty catalog or a cancelled search", async () => {
  const controller = new AbortController();
  const call = async () => { throw new Error("Unexpected AI request"); };
  assert.deepEqual(await classifyLeadCatalogProduct({ product: "PLA filament", categories: [], call, signal: controller.signal }), {
    productCategory: null,
    matchedCategories: [],
  });
  controller.abort();
  await assert.rejects(classifyLeadCatalogProduct({ product: "PLA filament", categories: ["3D printing"], call, signal: controller.signal }), { name: "AbortError" });
});
