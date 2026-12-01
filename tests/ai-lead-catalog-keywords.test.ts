import assert from "node:assert/strict";
import test from "node:test";
import { getLeadCatalogCategoryLabel } from "../lib/lead-catalog-categories.ts";
import { matchLeadCatalogKeywords } from "../lib/ai/lead-catalog-keywords.ts";

test("keyword matching preserves stored labels and prefers more specific phrases", () => {
  assert.deepEqual(matchLeadCatalogKeywords("Fibre optique, ABS-CF and 3d printing filament", [
    "Filament", "Fibre Optiqué", "ABS CF", "3D printing filament", "filament",
  ]), ["3D printing filament", "Fibre Optiqué", "Filament", "ABS CF"]);
});

test("keyword matching excludes substrings, blank labels and incidental generic categories", () => {
  assert.deepEqual(matchLeadCatalogKeywords("Other services for ABS-CF20 filament", [
    "ABS-CF", "Other", "Film", "", "  ", "Shopify B2B lead",
  ]), []);
  assert.deepEqual(matchLeadCatalogKeywords("other", ["Other"]), ["Other"]);
});

test("keyword matching supports non-Latin category labels", () => {
  assert.deepEqual(matchLeadCatalogKeywords("产品分类：打印耗材", ["打印耗材", "打印设备"]), ["打印耗材"]);
  assert.deepEqual(matchLeadCatalogKeywords("", ["Filament"]), []);
});

test("Canton Fair aliases match complete phrases and return canonical source labels", () => {
  const categories = ["办公文具用品", "箱包制品及皮具产品", "餐厨餐具产品", "玩具产品制品"];
  assert.deepEqual(matchLeadCatalogKeywords("Kitchenware and Tableware, Office Supplies", categories), [
    "餐厨餐具产品", "办公文具用品",
  ]);
  assert.deepEqual(matchLeadCatalogKeywords("Luggage, Bags & Leather Goods", categories), ["箱包制品及皮具产品"]);
  assert.deepEqual(matchLeadCatalogKeywords("Toyshop", categories), []);
});

test("Canton Fair category labels localize exactly without changing unknown labels", () => {
  assert.equal(getLeadCatalogCategoryLabel("工程机械", "en"), "Construction Machinery");
  assert.equal(getLeadCatalogCategoryLabel("工程机械", "zh-CN"), "工程机械");
  assert.equal(getLeadCatalogCategoryLabel("New directory category", "en"), "New directory category");
});
