import type { PortalWebsite, WebsiteMenu } from "./portal-design.ts";
import { defaultWebsiteNavigation, portalWebsiteAppearance } from "./portal-website-design.ts";
import { portalWebsiteText } from "./portal-website-presentation.ts";
import { websiteMenuHref } from "./website-menu-links.ts";

export { websiteMenuHref } from "./website-menu-links.ts";

const legacyMenus = {
  header: { id: "legacy-header", handle: "header-menu", name: "Header menu" },
  footer: { id: "legacy-footer", handle: "footer-menu", name: "Footer menu" },
};

type MenuArea = keyof typeof legacyMenus;
const menuAreas = ["header", "footer"] as const;

export function websiteMenus(website: PortalWebsite): WebsiteMenu[] {
  if (website.menus) return website.menus;
  const { language } = portalWebsiteAppearance({ website });
  const shared = website.navigation ?? defaultWebsiteNavigation(website, {
    home: portalWebsiteText(language, "Home"), blog: portalWebsiteText(language, "Blog"), products: portalWebsiteText(language, "Products"),
  });
  return menuAreas.map(area => ({
    ...legacyMenus[area],
    items: (website[area]?.navigation ?? shared).map(item => ({
      ...item,
      label: item.label.slice(0, 60),
      link: websiteMenuHref(item.link) ? item.link : "",
    })),
  }));
}

export function websiteMenuAssignment(website: PortalWebsite, area: MenuArea) {
  return website[area]?.menuId ?? (website.menus === undefined ? legacyMenus[area].id : undefined);
}

/** Preserve theme fallbacks for locations unaffected by a menu edit. */
export function saveWebsiteMenus(website: PortalWebsite, menus: WebsiteMenu[]): PortalWebsite {
  const next = { ...website, menus };
  const previous = websiteMenus(website);
  for (const area of menuAreas) {
    const menuId = websiteMenuAssignment(website, area);
    if (!menuId) continue;
    const current = menus.find(menu => menu.id === menuId);
    if (!current) {
      next[area] = { ...website[area], menuId: undefined, showNavigation: false };
    } else if (!website[area]?.menuId && JSON.stringify(current) !== JSON.stringify(previous.find(menu => menu.id === menuId))) {
      next[area] = { ...website[area], menuId };
    }
  }
  return next;
}

export function assignWebsiteMenu(website: PortalWebsite, area: MenuArea, menuId?: string): PortalWebsite {
  const menus = websiteMenus(website);
  if (menuId && !menus.some(menu => menu.id === menuId)) return website;
  return { ...website, menus, [area]: { ...website[area], menuId } };
}

export function newWebsiteMenuHandle(menus: readonly WebsiteMenu[], name: string) {
  const base = name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^[-_]+/u, "").slice(0, 64).replace(/[-_]+$/u, "") || "menu";
  const handles = new Set(menus.map(menu => menu.handle));
  let handle = base;
  for (let suffix = 2; handles.has(handle); suffix++) {
    const ending = `-${suffix}`;
    handle = `${base.slice(0, 64 - ending.length).replace(/[-_]+$/u, "")}${ending}`;
  }
  return handle;
}
