import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeWebsitePageContent, websitePageContentText } from "../lib/website-page-content.ts";
import { defaultPortalDesign } from "../lib/portal-design.ts";
import { createWebsiteBlock } from "../lib/portal-website-blocks.ts";
import { createWebsiteSection, portalWebsiteDesign } from "../lib/portal-website-design.ts";
import { updateWebsitePageDestination, updateWebsitePostDestinations } from "../lib/website-content.ts";

test("page HTML keeps rich text and safe media through storage round trips", () => {
  const html = sanitizeWebsitePageContent('<h2>PLA &amp; PETG</h2><p>Browse <a href="https://example.com/pages/shop">our catalog</a>.</p><video src="https://example.com/demo.mp4" autoplay></video><img src="https://example.com/photo.png" alt="Spools" onload="bad()"><iframe src="https://example.com"></iframe><a href="javascript:bad()">Shipping</a>');
  assert.match(html, /<video src="https:\/\/example\.com\/demo\.mp4" controls preload="none" playsinline>/);
  assert.match(html, /alt="Spools"/);
  assert.doesNotMatch(html, /onload|autoplay|iframe|javascript/);
  assert.equal(sanitizeWebsitePageContent(html), html);
  assert.equal(websitePageContentText(html), "PLA & PETG Browse our catalog. Shipping");
  assert.equal(sanitizeWebsitePageContent('<p style="constructor:none;color:red">Text</p>'), '<p style="color:red">Text</p>');
});

test("a custom page handle change preserves menu suffixes and links from layout sections", () => {
  const website = portalWebsiteDesign(defaultPortalDesign("Test business"));
  website.navigation = [{ id: "learn", label: "Learn", link: "/pages/about#intro", enabled: true }];
  const banner = website.pages[0].sections[0];
  banner.buttonPage = "pages/about";
  banner.buttonLabel = "About us";
  const moved = updateWebsitePageDestination(website, "about", "our-story");
  assert.equal(moved.navigation?.[0].link, "/pages/our-story#intro");
  assert.equal(moved.pages[0].sections[0].buttonPage, "pages/our-story");
  const removed = updateWebsitePageDestination(moved, "our-story");
  assert.deepEqual(removed.navigation, []);
  assert.equal(removed.pages[0].sections[0].buttonLabel, "");
  assert.equal(website.navigation[0].link, "/pages/about#intro");
});

test("page and blog address changes retarget links inside reusable templates", () => {
  const website = portalWebsiteDesign(defaultPortalDesign());
  const post = { id: "intro", slug: "intro", title: "Intro", excerpt: "", body: "", enabled: true };
  website.blogPosts = [post];
  website.pageTemplates = [{ id: "page-template-resources", name: "Resources", layout: "default", sections: [{
    ...createWebsiteSection("hero", "intro"), buttonPage: "pages/about", buttonLabel: "About us",
    blocks: [{ ...createWebsiteBlock("group", "related"), children: [
      { ...createWebsiteBlock("button", "about"), link: "pages/about", sourcePageId: "about" },
      { ...createWebsiteBlock("button", "blog"), link: "blog/intro" },
    ] }],
  }] }];
  website.productTemplates = [{ id: "product-template-resources", name: "Product resources", sections: website.pageTemplates[0].sections }];

  const pageMoved = updateWebsitePageDestination(website, "about", "our-story");
  const postMoved = updateWebsitePostDestinations({ ...pageMoved, blogPosts: [{ ...post, slug: "getting-started" }] }, pageMoved);
  const section = postMoved.pageTemplates?.[0].sections[0];
  assert.deepEqual(postMoved.productTemplates?.[0].sections[0], section);
  assert.equal(section?.buttonPage, "pages/our-story");
  assert.deepEqual(section?.blocks?.[0].children?.map(block => [block.link, block.sourcePageId]), [
    ["pages/our-story", "our-story"], ["blog/getting-started", undefined],
  ]);
  assert.equal(website.pageTemplates[0].sections[0].buttonPage, "pages/about");
});
