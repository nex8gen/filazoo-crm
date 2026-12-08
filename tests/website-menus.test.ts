import assert from "node:assert/strict";
import test from "node:test";
import { defaultPortalDesign, portalWebsiteSchema } from "../lib/portal-design.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";
import { updateWebsiteMenuDestination } from "../lib/website-content.ts";
import { assignWebsiteMenu, newWebsiteMenuHandle, saveWebsiteMenus, websiteMenuAssignment, websiteMenuHref, websiteMenus } from "../lib/website-menus.ts";
import { websiteMenuRoute } from "../lib/website-menu-links.ts";

test("editing a legacy menu preserves fallback settings for the other location", () => {
  const shared = [{ id: "home", label: "Home", link: "home", enabled: true }];
  const website = { ...portalWebsiteDesign(defaultPortalDesign()), navigation: shared, footer: { showNavigation: true } };
  const [header, footer] = websiteMenus(website);
  assert.equal(websiteMenuAssignment(website, "header"), header.id);
  assert.deepEqual(header.items, shared);
  assert.deepEqual(footer.items, shared);

  const next = saveWebsiteMenus(website, [{ ...header, items: [{ ...header.items[0], label: "Start here" }] }, footer]);
  assert.equal(next.header?.menuId, header.id);
  assert.deepEqual(next.footer, { showNavigation: true });
  assert.equal(portalWebsiteSchema.safeParse(next).success, true);

  const withMobileMenu = { ...next, header: { ...next.header, mobileMenuId: footer.id } };
  const inheritedMobileMenu = saveWebsiteMenus(withMobileMenu, [next.menus![0]]);
  assert.equal(inheritedMobileMenu.header?.mobileMenuId, undefined);
  assert.equal(inheritedMobileMenu.header?.menuId, header.id);
  assert.equal(portalWebsiteSchema.safeParse(inheritedMobileMenu).success, true);

  const both = assignWebsiteMenu(next, "footer", header.id);
  const deleted = saveWebsiteMenus(both, [footer]);
  assert.equal(deleted.header?.showNavigation, false);
  assert.equal(deleted.footer?.showNavigation, false);
  assert.equal(deleted.header?.menuId, undefined);
  assert.equal(deleted.footer?.menuId, undefined);
  assert.deepEqual(websiteMenus(deleted), [footer]);
  assert.deepEqual(deleted.navigation, shared);
});

test("menu schema validates placement, unique handles and identities, and nested depth", () => {
  const website = portalWebsiteDesign(defaultPortalDesign());
  const item = { id: "parent", label: "Resources", link: "", enabled: true };
  const child = { ...item, id: "child", link: "/pages/about#team" };
  const grandchild = { ...item, id: "grandchild", link: "account" };
  const menu = { id: "resources", name: "Resources", handle: "resources_menu", items: [{ ...item, children: [{ ...child, children: [grandchild] }] }] };
  assert.equal(newWebsiteMenuHandle([menu], "Resources_menu"), "resources_menu-2");
  assert.equal(portalWebsiteSchema.safeParse({ ...website, menus: [menu], header: { menuId: menu.id, mobileMenuId: menu.id } }).success, true);
  for (const invalid of [
    { ...website, menus: [menu, { ...menu, id: "other" }] },
    { ...website, menus: [{ ...menu, items: [item, { ...child, children: [item] }] }] },
    { ...website, menus: [{ ...menu, items: [{ ...item, children: [{ ...child, children: [{ ...grandchild, children: [item] }] }] }] }] },
    { ...website, menus: [menu], header: { menuId: "missing" } },
    { ...website, menus: [menu], header: { mobileMenuId: "missing" } },
  ]) assert.equal(portalWebsiteSchema.safeParse(invalid).success, false);
});

test("menu links scope local paths and keep nested links when content moves or is removed", () => {
  const base = "/website/workspace-id";
  assert.equal(websiteMenuHref("/pages/about?from=menu#team", base), `${base}/pages/about?from=menu#team`);
  assert.equal(websiteMenuHref("home#top", base), `${base}#top`);
  assert.equal(websiteMenuHref("products/~QTE", base), `${base}/products/~QTE`);
  assert.equal(websiteMenuRoute("/pages/%61bout?from=menu#team"), "pages/about");
  for (const unsafe of ["//example.com", "/\\example.com", "/%2Fexample.com", "/%2e%2e/account", "/%252e%252e/account", "/%00", "javascript:alert(1)", "https://user@example.com"]) {
    assert.equal(websiteMenuHref(unsafe, base), undefined, unsafe);
  }

  const parent = { id: "about", label: "About", link: "/pages/about?from=menu#team", enabled: true };
  const children = [{ id: "contact", label: "Contact", link: "pages/contact", enabled: true }];
  const menu = { id: "main", name: "Main menu", handle: "main-menu", items: [{ ...parent, children }] };
  const website = { ...portalWebsiteDesign(defaultPortalDesign()), menus: [menu] };
  const moved = updateWebsiteMenuDestination(website, "pages/about", "pages/team");
  assert.equal(moved.menus?.[0].items[0].link, "/pages/team?from=menu#team");
  const removed = updateWebsiteMenuDestination(website, "pages/about");
  assert.deepEqual(removed.menus?.[0].items, [{ ...parent, link: "", children }]);
});
