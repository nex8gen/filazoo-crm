import type { PortalWebsite, PortalWebsiteBlock, PortalWebsiteSection, WebsiteMenuItem } from "./portal-design.ts";
import { websiteMenuRoute } from "./website-menu-links.ts";

export const websiteContentSections = [
  { id: "menu", label: "Menus", href: "/customer-portal/menu" },
  { id: "pages", label: "Pages", href: "/customer-portal/pages" },
  { id: "blog-posts", label: "Blog Posts", href: "/customer-portal/blog-posts" },
] as const;

export type WebsiteContentSection = (typeof websiteContentSections)[number];

export function websiteContentSlug(title: string) {
  return title.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, 64).replace(/-$/, "");
}

export function newWebsitePageId(pages: PortalWebsite["pages"], title: string) {
  const base = websiteContentSlug(title) || "page";
  const reserved = new Set(["home", "account", "product", "category", ...pages.map(page => page.id.toLowerCase())]);
  let id = base;
  for (let suffix = 2; reserved.has(id); suffix++) {
    const ending = `-${suffix}`;
    id = `${base.slice(0, 64 - ending.length).replace(/-$/, "")}${ending}`;
  }
  return id;
}

export function updateWebsiteMenuDestination(website: PortalWebsite, previous: string, next?: string): PortalWebsite {
  return updateWebsiteMenuDestinations(website, new Map([[previous, next]]));
}

export function updateWebsitePageDestination(website: PortalWebsite, previousId: string, nextId?: string): PortalWebsite {
  return updateWebsitePageDestinations(website, new Map([[previousId, nextId]]));
}

function updateWebsiteSections(website: PortalWebsite, update: (section: PortalWebsiteSection) => PortalWebsiteSection): PortalWebsite {
  return {
    ...website,
    pages: website.pages.map(page => ({ ...page, sections: page.sections.map(update) })),
    ...(website.pageTemplates && { pageTemplates: website.pageTemplates.map(template => ({ ...template, sections: template.sections.map(update) })) }),
    ...(website.productTemplates && { productTemplates: website.productTemplates.map(template => ({ ...template, sections: template.sections.map(update) })) }),
  };
}

export function updateWebsitePageDestinations(website: PortalWebsite, ids: ReadonlyMap<string, string | undefined>): PortalWebsite {
  if (!ids.size) return website;
  const destinations = new Map([...ids].map(([previous, next]) => [`pages/${previous}`, next ? `pages/${next}` : undefined]));
  const updateBlocks = (blocks: PortalWebsiteBlock[]): PortalWebsiteBlock[] => blocks.map(block => ({
    ...block,
    ...(destinations.has(block.link) && { link: destinations.get(block.link) ?? "" }),
    ...(block.sourcePageId && ids.has(block.sourcePageId) && { sourcePageId: ids.get(block.sourcePageId) }),
    ...(block.children && { children: updateBlocks(block.children) }),
  }));
  const updateHeaderDestination = (link?: string) => {
    if (!link) return link;
    const route = websiteMenuRoute(link);
    if (!route || !destinations.has(route)) return link;
    const next = destinations.get(route);
    return next ? `${link.startsWith("/") ? "/" : ""}${next}${link.match(/[?#].*$/u)?.[0] ?? ""}` : undefined;
  };
  const updated = updateWebsiteMenuDestinations(website, destinations);
  return updateWebsiteSections({
    ...updated,
    ...(updated.header && { header: {
      ...updated.header,
      helpLink: updateHeaderDestination(updated.header.helpLink),
      registrationLink: updateHeaderDestination(updated.header.registrationLink),
    } }),
  }, section => {
    const next = destinations.get(section.buttonPage);
    return {
      ...section,
      ...(destinations.has(section.buttonPage) && (next ? { buttonPage: next } : { buttonPage: "home", buttonLabel: "" })),
      ...(section.blocks && { blocks: updateBlocks(section.blocks) }),
    };
  });
}

export function updateWebsitePostDestinations(website: PortalWebsite, original: PortalWebsite): PortalWebsite {
  const slugs = new Map(website.blogPosts?.map(post => [post.id, post.slug]));
  const destinations = new Map<string, string | undefined>();
  for (const post of original.blogPosts ?? []) {
    const slug = slugs.get(post.id);
    if (slug !== post.slug) destinations.set(`blog/${post.slug}`, slug ? `blog/${slug}` : undefined);
  }
  if (!destinations.size) return website;
  const updateBlocks = (blocks: PortalWebsiteBlock[]): PortalWebsiteBlock[] => blocks.map(block => ({
    ...block,
    link: destinations.get(block.link) ?? block.link,
    ...(block.children && { children: updateBlocks(block.children) }),
  }));
  return updateWebsiteSections(updateWebsiteMenuDestinations(website, destinations), section => ({
    ...section,
    buttonPage: destinations.get(section.buttonPage) ?? section.buttonPage,
    ...(section.blocks && { blocks: updateBlocks(section.blocks) }),
  }));
}

function updateWebsiteMenuDestinations(website: PortalWebsite, destinations: ReadonlyMap<string, string | undefined>): PortalWebsite {
  function update(items: WebsiteMenuItem[]): WebsiteMenuItem[] {
    return items.flatMap(item => {
      const children = item.children ? update(item.children) : undefined;
      const route = websiteMenuRoute(item.link);
      if (!route || !destinations.has(route)) return [children ? { ...item, children } : item];
      const next = destinations.get(route);
      if (!next) return children?.length ? [{ ...item, link: "", children }] : [];
      const suffix = item.link.search(/[?#]/u);
      const link = `${item.link.startsWith("/") ? "/" : ""}${next}${suffix === -1 ? "" : item.link.slice(suffix)}`;
      return [{ ...item, link, ...(children && { children }) }];
    });
  }
  return {
    ...website,
    ...(website.navigation && { navigation: update(website.navigation) }),
    ...(website.header?.navigation && { header: { ...website.header, navigation: update(website.header.navigation) } }),
    ...(website.footer?.navigation && { footer: { ...website.footer, navigation: update(website.footer.navigation) } }),
    ...(website.menus && { menus: website.menus.map(menu => ({ ...menu, items: update(menu.items) })) }),
  };
}
