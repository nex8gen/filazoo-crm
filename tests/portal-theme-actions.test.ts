import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as designTools from "../lib/portal-design.ts";
import * as themeTools from "../lib/portal-themes.ts";
import * as catalogTools from "../lib/website-catalog.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";
import * as sharedContent from "../lib/website-shared-content.ts";
import { translateUiText } from "../lib/i18n.ts";

function actions(role = "admin", hasWebsite = true) {
  const writes: unknown[][] = [];
  const reads: unknown[][] = [];
  const invalidated: unknown[][] = [];
  let scoped = false;
  const view: designTools.PortalDesignView = { draft: designTools.defaultPortalDesign(), published: null, revision: 2, updatedAt: null, publishedAt: null };
  const record = async (...args: unknown[]) => { assert.equal(scoped, true, "Writes must use the authenticated workspace"); writes.push(args); return view; };
  const deps: Record<string, unknown> = {
    zod: { z },
    "next/cache": { revalidatePath: (...args: unknown[]) => invalidated.push(args) },
    "@/lib/auth": { requireWorkspaceMember: async (allowed?: string[]) => {
      if (allowed) { assert.deepEqual([...allowed], ["admin"]); if (role !== "admin") throw new Error("Forbidden"); }
      return { id: `${role}-id`, workspaceId: "workspace-a", workspaceName: "Test business" };
    } },
    "@/lib/billing/feature-access": { requireWorkspaceFeature: async (workspaceId: string, feature: string) => { assert.equal(workspaceId, "workspace-a"); assert.equal(feature, "website"); if (!hasWebsite) throw new Error("Upgrade to Pro"); } },
    "@/lib/workspace-context": { withWorkspaceViewer: async (viewer: { workspaceId: string }, work: () => unknown) => { assert.equal(viewer.workspaceId, "workspace-a"); scoped = true; try { return await work(); } finally { scoped = false; } } },
    "@/lib/portal-design": designTools,
    "@/lib/portal-themes": themeTools,
    "@/lib/website-catalog": catalogTools,
    "@/lib/website-shared-content": sharedContent,
    "@/lib/data/portal-design": { getPortalDesign: async () => view, savePortalDesign: record, saveWorkspaceWebsiteContent: record, saveWorkspaceWebsiteProductTemplate: record, managePortalTheme: record, addPortalTheme: async (...args: unknown[]) => ({ saved: await record(...args), themeId: "new-theme" }) },
    "@/lib/data/website-catalog": {
      websiteProductSegment: (sku: string) => `~${Buffer.from(sku).toString("base64url")}`,
      hasWebsiteCatalogProduct: async (workspaceId: string, sku: string) => { assert.equal(scoped, true); assert.equal(workspaceId, "workspace-a"); return sku === "PLA"; },
      readWebsiteCatalog: async (workspaceId: string, options: { page: number; preview: boolean; query?: string; skuOnly?: boolean }) => {
      assert.equal(scoped, true, "Catalog previews must use the authenticated workspace");
      reads.push([workspaceId, { ...options }]);
      return { products: [], page: options.page, hasNextPage: false };
    } },
  };
  const exports = {} as typeof import("../app/customer-portal/actions.ts");
  const require = createRequire(import.meta.url);
  const code = ts.transpileModule(readFileSync("app/customer-portal/actions.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: (name: string) => deps[name] ?? require(name) });
  return { api: exports, reads, writes, invalidated };
}

test("theme and website content mutations require an admin on a plan with Website access", async () => {
  const design = designTools.defaultPortalDesign();
  for (const [role, hasWebsite, message] of [["viewer", true, /Forbidden/], ["admin", false, /Upgrade to Pro/]] as const) {
    const { api, writes } = actions(role, hasWebsite);
    await assert.rejects(api.changePortalTheme({ themeId: "current", revision: 2, action: "remove" }), message);
    await assert.rejects(api.createPortalTheme({ templateId: "studio", revision: 2 }), message);
    await assert.rejects(api.publishPortalTheme({ themeId: "current", revision: 2 }), message);
    await assert.rejects(api.updatePortalDesign({ design, revision: 2, publish: true }), message);
    await assert.rejects(api.updateWebsiteContent({ website: portalWebsiteDesign(design), revision: 2, publish: true, section: "pages" }), message);
    assert.equal(writes.length, 0);
  }
});

test("product template assignment requires an admin and an active shared product", async () => {
  const request = { sku: "PLA", templateId: "product-template-technical", revision: 2 };
  const viewer = actions("viewer");
  await assert.rejects(viewer.api.updateWebsiteProductTemplate(request), /Forbidden/);
  assert.deepEqual(viewer.writes, []);
  const { api, writes, invalidated } = actions();
  assert.match((await api.updateWebsiteProductTemplate({ ...request, sku: "PRIVATE" })).error ?? "", /unavailable/);
  assert.ok((await api.updateWebsiteProductTemplate({ ...request, templateId: "page-template-incorrect" })).error);
  assert.deepEqual(writes, []);
  assert.ok((await api.updateWebsiteProductTemplate(request)).saved);
  assert.deepEqual(writes, [["~UExB", request.templateId, 2, "admin-id", "Test business"]]);
  assert.deepEqual(invalidated, [["/products/[sku]", "page"], ["/customer-portal", "layout"]]);
});

test("library actions validate input and bind mutations to the authenticated workspace before revalidation", async () => {
  const { api, writes, invalidated } = actions();
  for (const input of [
    { action: "rename", themeId: "current", revision: 2, name: " " },
    { action: "rename", themeId: "current", revision: 2, name: "x".repeat(81) },
    { action: "remove", themeId: "../another-tenant", revision: 2 },
    { action: "restore", themeId: "current", revision: -1 },
    { action: "remove", themeId: "current", revision: 2, workspaceId: "other-workspace" },
  ]) assert.ok((await api.changePortalTheme(input)).error);
  assert.equal(writes.length, 0);
  const result = await api.changePortalTheme({ action: "rename", themeId: "current", revision: 2, name: "  New name  " });
  assert.ok(result.saved);
  assert.equal(writes.length, 1);
  assert.equal((writes[0][2] as { name: string }).name, "New name");
  assert.deepEqual(invalidated[0], ["/customer-portal", "layout"]);
  await api.createPortalTheme({ templateId: "studio", revision: 2 });
  assert.equal(writes[1][3], "Test business");
});

test("shared website edits validate the section and scope the write to the authenticated workspace", async () => {
  const { api, writes, invalidated } = actions();
  const website = portalWebsiteDesign(designTools.defaultPortalDesign("Test business"));
  website.pages.find(page => page.id === "about")!.id = "our-company";
  const request = { website, revision: 2, publish: false, section: "pages", pageRename: { from: "about", to: "our-company" } };
  for (const input of [
    { ...request, themeId: "current" },
    { ...request, section: "theme" },
    { ...request, revision: -1 },
    { ...request, website: { pages: [] } },
  ]) assert.ok((await api.updateWebsiteContent(input)).error);
  assert.deepEqual(writes, []);
  assert.deepEqual(invalidated, []);

  assert.ok((await api.updateWebsiteContent(request)).saved);
  assert.deepEqual(writes, [[website, 2, false, "admin-id", "pages", "Test business", request.pageRename]]);
  assert.deepEqual(invalidated, [["/customer-portal", "layout"]]);
});

test("catalog preview allows readers in the authenticated workspace with the Website feature", async () => {
  const { api, reads, writes, invalidated } = actions("viewer");
  assert.ok((await api.previewWebsiteCatalog(2, "PLA")).catalog);
  assert.ok((await api.previewWebsiteCatalog(2, "PLA-1", true)).catalog);
  assert.ok((await api.previewWebsiteCatalog(0)).error);
  assert.ok((await api.previewWebsiteCatalog(1, "X".repeat(catalogTools.websiteCatalogSearchLimit + 1))).error);
  assert.ok((await api.previewWebsiteCatalog(1, "PLA-1", "1" as unknown as boolean)).error);
  const blocked = actions("viewer", false);
  await assert.rejects(blocked.api.previewWebsiteCatalog(2), /Upgrade to Pro/);
  assert.deepEqual(blocked.reads, []);
  assert.deepEqual(reads, [["workspace-a", { preview: true, page: 2, query: "PLA" }], ["workspace-a", { preview: true, page: 2, query: "PLA-1", skuOnly: true }]]);
  assert.deepEqual(writes, []);
  assert.deepEqual(invalidated, []);
});

test("portal controls and dynamic status messages translate while preserving custom theme names", () => {
  assert.equal(translateUiText("More actions for Acme Autumn", "zh-CN"), "Acme Autumn 的更多操作");
  assert.equal(translateUiText("Publish Acme Autumn?", "zh-CN"), "发布 Acme Autumn？");
  assert.equal(translateUiText("Acme Autumn is now published.", "zh-CN"), "Acme Autumn 已发布。");
  assert.equal(translateUiText("Preview published version", "zh-CN"), "预览已发布版本");
  assert.equal(translateUiText("Restore published version", "en"), "Restore published version");
});
