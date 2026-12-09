import assert from "node:assert/strict";
import test from "node:test";
import { defaultPortalDesign } from "../lib/portal-design.ts";
import { portalWebsiteDesign, publicWebsiteDesign } from "../lib/portal-website-design.ts";
import { websiteSitemapXml } from "../lib/website-sitemap.ts";

test("the sitemap uses canonical public URLs and excludes hidden or scheduled content", () => {
  const design = defaultPortalDesign("Print Shop");
  const website = portalWebsiteDesign(design);
  website.pages.find(page => page.id === "contact")!.enabled = false;
  website.pages.push(
    { id: "future", title: "Future page", enabled: true, publishAt: "2999-01-01T00:00:00.000Z", sections: [] },
    { id: "category", title: "Category page", enabled: true, sections: [] },
    { id: "product", title: "Product page", enabled: true, sections: [] },
  );
  website.blogPosts = [
    { id: "published", slug: "published-story", title: "Published story", excerpt: "", body: "", enabled: true },
    { id: "hidden", slug: "hidden-story", title: "Hidden story", excerpt: "", body: "", enabled: false },
  ];

  const sitemap = websiteSitemapXml("https://shop.example.com", publicWebsiteDesign({ ...design, website }));

  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">\n/);
  assert.deepEqual(Array.from(sitemap.matchAll(/<loc>(.*?)<\/loc>/g), entry => entry[1]), [
    "https://shop.example.com/",
    "https://shop.example.com/pages/about",
    "https://shop.example.com/pages/category",
    "https://shop.example.com/pages/product",
    "https://shop.example.com/blog",
    "https://shop.example.com/blog/published-story",
  ]);
});
