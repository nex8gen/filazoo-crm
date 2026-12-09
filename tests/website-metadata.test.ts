import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import type { Metadata } from "next";
import ts from "typescript";
import { defaultPortalDesign } from "../lib/portal-design.ts";
import * as websiteTools from "../lib/portal-website-design.ts";
import * as presentationTools from "../lib/portal-website-presentation.ts";
import * as routeTools from "../lib/portal-website-routes.ts";
import * as contentTools from "../lib/website-page-content.ts";

function absoluteTitle({ title }: Metadata) {
  return title && typeof title === "object" && "absolute" in title ? title.absolute : undefined;
}

test("published website titles and descriptions come from the site's public design", async () => {
  const design = defaultPortalDesign("Workspace brand");
  design.website = websiteTools.portalWebsiteDesign(design);
  design.website.header = { brandName: "Print Shop", accountLabel: "Member access" };
  design.website.announcement = "Shop our filament range.";
  Object.assign(design.website.pages.find(page => page.id === "about")!, { enabled: false, seoDescription: "Hidden SEO description." });
  design.website.pages.find(page => page.id === "home")!.sections.push(websiteTools.createWebsiteSection("products", "home-products"));
  design.website.pages.push({ id: "bulk-order", title: "Bulk order", enabled: true, sections: [], bodyHtml: "<p>Shop bulk orders.</p>", seoTitle: "Order in bulk | Print Shop", seoDescription: "Bulk order discounts." });
  design.website.pages.push({ id: "coming-soon", title: "Coming soon", enabled: true, sections: [], publishAt: "2099-01-01T00:00:00.000Z" });
  design.website.blogPosts = [{ id: "intro", slug: "a-new-filament", title: "A new filament", excerpt: "Notes from our workshop.", body: "Try our new product.", enabled: true }];
  const faviconUrl = "/api/customer/website-image/ae8e8849-3b64-4192-9f13-7fb5b7c48f22/b0d772ec-e268-41d9-a24c-e627573eadf4-favicon";
  design.faviconUrl = faviconUrl;
  let published = websiteTools.publicWebsiteDesign(design);
  const product = { sku: "PLA-1", segment: "~UExBLTE", name: "Engineering PLA", material: "PLA", diameter: "", weight: "", colors: [], imageUrl: "" };
  const productReads: [string, string][] = [];
  let connected = true;
  const reads: string[] = [];
  const require = createRequire(import.meta.url);
  const exports = {} as typeof import("../lib/data/website-metadata.ts");
  const code = ts.transpileModule(readFileSync(new URL("../lib/data/website-metadata.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "next/headers": { headers: async () => new Headers({ host: "shop.example.com" }) },
    "@/lib/data/portal-domain-routing": { findPortalDomain: async (hostname: string) => {
      assert.equal(hostname, "shop.example.com");
      return connected ? { workspace_id: "tenant-a", status: "connected" } : null;
    } },
    "@/lib/data/public-website": { getPublicWebsite: async (workspaceId: string) => {
      reads.push(workspaceId);
      return workspaceId === "tenant-a" ? published : null;
    } },
    "@/lib/data/website-catalog": { readWebsiteCatalogProduct: async (id: string, segment: string) => {
      productReads.push([id, segment]);
      return segment === product.segment ? product : null;
    } },
    "@/lib/portal-domains": { portalRequestHost: (hostname: string) => hostname },
    "@/lib/portal-website-design": websiteTools,
    "@/lib/portal-website-presentation": presentationTools,
    "@/lib/portal-website-routes": routeTools,
    "@/lib/website-page-content": contentTools,
  };
  vm.runInNewContext(code, { exports, require: (name: string) => dependencies[name] ?? require(name), URL });

  const home = await exports.publicWebsiteMetadata("tenant-a", "home");
  assert.equal(absoluteTitle(home), "Print Shop");
  assert.equal(home.description, "Shop our filament range.");
  assert.equal((home.icons as { icon?: string })?.icon, faviconUrl);
  assert.equal(typeof home.robots === "object" && home.robots?.index, false);
  assert.equal(home.alternates?.canonical, undefined);
  assert.equal(home.referrer, "no-referrer");
  assert.equal(absoluteTitle(await exports.portalDomainMetadata("pages/contact")), "Contact · Print Shop");
  const page = await exports.portalDomainMetadata("pages/bulk-order");
  assert.equal(absoluteTitle(page), "Order in bulk | Print Shop");
  assert.equal(page.description, "Bulk order discounts.");
  assert.equal(page.alternates?.canonical, "https://shop.example.com/pages/bulk-order");
  assert.equal(page.robots, undefined);
  assert.equal((page.icons as { icon?: string })?.icon, faviconUrl);
  assert.equal(absoluteTitle(await exports.publicWebsiteMetadata("tenant-a", "account")), "Member access · Print Shop");
  for (const path of ["pages/about", "pages/coming-soon", "pages/missing"]) {
    const hidden = await exports.portalDomainMetadata(path);
    assert.equal(absoluteTitle(hidden), "Website");
    assert.equal(hidden.description, null);
    assert.equal(hidden.alternates?.canonical, undefined);
    assert.equal(typeof hidden.robots === "object" && hidden.robots?.index, false);
  }
  for (const path of ["home", "pages/home"]) {
    const publicHome = await exports.portalDomainMetadata(path);
    assert.equal(absoluteTitle(publicHome), "Print Shop");
    assert.equal(publicHome.alternates?.canonical, "https://shop.example.com/");
  }
  const article = await exports.portalDomainMetadata("blog/a-new-filament");
  assert.equal(absoluteTitle(article), "A new filament · Print Shop");
  assert.equal(article.description, "Notes from our workshop.");
  assert.equal(absoluteTitle(await exports.portalDomainMetadata(`products/${product.segment}`)), "Engineering PLA · Print Shop");
  assert.equal(absoluteTitle(await exports.publicWebsiteMetadata("tenant-a", "products/~bWlzc2luZw")), "Website");
  assert.equal(absoluteTitle(await exports.publicWebsiteMetadata("tenant-b", `products/${product.segment}`)), "Website");
  assert.equal(absoluteTitle(await exports.portalDomainMetadata("products")), "Products · Print Shop");
  const chat = await exports.portalDomainMetadata("chat");
  assert.equal(absoluteTitle(chat), "Chat support · Print Shop");
  assert.equal((chat.icons as { icon?: string })?.icon, faviconUrl);
  assert.equal(typeof chat.robots === "object" && chat.robots?.index, false);
  assert.equal(chat.alternates?.canonical, undefined);
  assert.equal(absoluteTitle(await exports.publicWebsiteMetadata("tenant-b", "products")), "Website");
  assert.deepEqual(productReads, [["tenant-a", product.segment], ["tenant-a", "~bWlzc2luZw"]]);

  published = websiteTools.publicWebsiteDesign({ ...design, faviconUrl: undefined });
  assert.equal((await exports.publicWebsiteMetadata("tenant-a", "home")).icons, undefined);

  const previousReads = reads.length;
  connected = false;
  assert.equal((await exports.portalDomainMetadata("home")).description, null);
  assert.equal((await exports.portalDomainMetadata("account")).description, null);
  assert.equal((await exports.publicWebsiteMetadata("tenant-a", "invoices/private")).description, null);
  assert.equal(reads.length, previousReads);
});
