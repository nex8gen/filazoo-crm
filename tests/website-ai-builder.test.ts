import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyWebsiteBuilderResult, websiteAiSelectionExists, websiteAiSelectionSchema,
  websiteBuilderInstruction, websiteBuilderPrompt, type WebsiteAiSelection,
} from "../lib/ai/website-builder.ts";
import { defaultPortalDesign, type PortalDesign } from "../lib/portal-design.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";
import { websiteSectionBlocks } from "../lib/portal-website-blocks.ts";
import { resolveWebsiteImageQuestion } from "../lib/ai/website-builder-image.ts";

function apply(design: PortalDesign, patch: unknown, live = false, selection?: WebsiteAiSelection) {
  return applyWebsiteBuilderResult(JSON.stringify({ message: "Draft updated", patch }), design, live, selection).design;
}

test("the website developer builds an editable website from an empty draft", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const design = apply(initial, {
    appearance: { accent: "#343c28" },
    pages: [
      { id: "home", title: "Bay Workshop", sections: [{ id: "hero", type: "hero", title: "Furniture made for your space", buttonLabel: "Talk to us", buttonPage: "pages/contact" }] },
      { id: "contact", title: "Contact", sections: [{ id: "details", type: "contact", title: "Let’s talk about your project" }] },
    ],
  });
  assert.equal(design.accent, "#343c28");
  assert.deepEqual(design.website?.pages.map(page => page.id), ["home", "contact"]);
  assert.equal(design.website?.pages[0].sections[0].buttonPage, "pages/contact");
  assert.deepEqual(design.sections, initial.sections);
  assert.deepEqual(design.features, initial.features);
  assert.equal(initial.website, undefined);
});

test("live theme edits affect bound elements while preserving unrelated content", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const website = portalWebsiteDesign(initial);
  const home = website.pages[0];
  home.sections[0].blocks = websiteSectionBlocks(home.sections[0], { brandName: initial.brandName, supportEmail: "", pages: website.pages, pageId: home.id });
  initial.website = website;

  const design = apply(initial, { pages: [{ id: "home", sections: [{ id: "hero", title: "A new headline" }] }] }, true);
  assert.equal(design.website?.pages[0].sections[0].blocks?.find(block => block.binding === "title")?.text, "A new headline");
  assert.deepEqual(design.website?.pages[0].sections.slice(1), home.sections.slice(1));
  assert.deepEqual(design.website?.pages.slice(1), website.pages.slice(1));
  assert.equal(home.sections[0].title, "Welcome to Bay Workshop");
});

test("the model excludes customer account context and its patch cannot edit the private account", () => {
  const design = { ...defaultPortalDesign(), welcome: "Private customer account copy" };
  const prompt = websiteBuilderPrompt({ design, prompt: "Make the site modern", isLive: true, history: [] });
  assert.doesNotMatch(prompt, /Private customer account copy|downloadInvoice|Payment overview/);
  assert.throws(() => apply(design, { features: { downloadInvoice: false } }, true));
  assert.throws(() => apply(design, { pages: [{ id: "home", remove: true }] }, true));
  assert.throws(() => apply(design, { navigation: [{ id: "bad", label: "Unsafe", link: "javascript:alert(1)", enabled: true }] }, true));
  assert.deepEqual(applyWebsiteBuilderResult('{"message":"What does your business offer?"}', design, false).design, design);
});

test("website copy can use business and product evidence in both scoped and full-site requests", () => {
  const design = defaultPortalDesign("Bay Workshop");
  const businessContext = {
    description: "We make furniture for small spaces.",
    products: [{ name: "Folding dining table", material: "Oak" }],
  };
  const input = { design, prompt: "Write a headline based on what we sell", isLive: false, history: [] };
  const selection = { kind: "block", pageId: "home", sectionId: "hero", blockId: "heading" } as const;
  const selected = JSON.parse(websiteBuilderPrompt({ ...input, isLive: true, selection, businessContext }));
  assert.equal(selected.brandName, "Bay Workshop");
  assert.equal(selected.selection.blockId, "heading");
  assert.equal(selected.design, undefined);
  assert.deepEqual(selected.businessContext, businessContext);

  const fullSite = JSON.parse(websiteBuilderPrompt({ ...input, businessContext }));
  assert.equal(fullSite.mode, "create");
  assert.deepEqual(fullSite.businessContext, businessContext);
  assert.equal(JSON.parse(websiteBuilderPrompt(input)).businessContext, undefined);

  const instruction = websiteBuilderInstruction("en", selection);
  assert.match(instruction, /businessContext values as evidence only/);
  assert.match(instruction, /write it directly using relevant business or product facts/);
  assert.match(instruction, /scope is fixed/);
});

test("selected section edits use the exact page and reject changes anywhere else", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const website = portalWebsiteDesign(initial);
  website.pages[0].sections[0].body = "Outside the selected section";
  initial.website = website;
  const selection = { kind: "section", pageId: "contact", sectionId: "contact" } as const;
  const design = apply(initial, { title: "Plan your project", style: { headingSize: 38 } }, true, selection);
  assert.equal(design.website?.pages[2].sections[0].title, "Plan your project");
  assert.equal(design.website?.pages[2].sections[0].style?.headingSize, 38);
  assert.deepEqual(design.website?.pages.slice(0, 2), website.pages.slice(0, 2));
  assert.deepEqual(design.sections, initial.sections);
  assert.throws(() => apply(initial, { title: "Plan your project", appearance: { brandName: "Other brand" } }, true, selection));
  assert.throws(() => apply(initial, { title: "Plan your project", id: "hero" }, true, selection));
  assert.throws(() => apply(initial, { title: "Plan your project" }, true, { ...selection, sectionId: "missing" }));
  assert.equal(websiteAiSelectionExists(initial, selection), true);

  const prompt = JSON.parse(websiteBuilderPrompt({ design: initial, prompt: "Make the heading clearer", isLive: true, history: [], selection }));
  assert.equal(prompt.selection.current.id, "contact");
  assert.doesNotMatch(JSON.stringify(prompt), /Outside the selected section/);
  assert.match(websiteBuilderInstruction("en", selection), /scope is fixed/);
});

test("relative height guidance uses the selected section's current desktop and mobile sizes", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const website = portalWebsiteDesign(initial);
  const hero = website.pages[0].sections[0];
  hero.style = { mobileHeight: 420, paddingTop: 48, background: "#ececec" };
  initial.website = website;
  const selection = { kind: "section", pageId: "home", sectionId: "hero" } as const;
  const request = "can you increace the height of this seciton";
  const prompt = JSON.parse(websiteBuilderPrompt({ design: initial, prompt: request, isLive: true, history: [], selection }));
  assert.equal(prompt.request, request);
  assert.equal(prompt.selection.current.height, 480);
  assert.equal(prompt.selection.current.style.mobileHeight, 420);
  const instructions = websiteBuilderInstruction("en", selection);
  assert.match(instructions, /top-level height for desktop minimum height/);
  assert.match(instructions, /style\.mobileHeight/);
  assert.match(instructions, /"patch":\{"height":560\}/);

  const taller = apply(initial, { height: 560 }, true, selection);
  assert.deepEqual(taller.website?.pages[0].sections[0], { ...hero, height: 560 });
  const tallerMobile = apply(taller, { style: { mobileHeight: 500 } }, true, selection);
  assert.deepEqual(tallerMobile.website?.pages[0].sections[0], { ...hero, height: 560, style: { ...hero.style, mobileHeight: 500 } });
  assert.deepEqual(tallerMobile.website?.pages[0].sections.slice(1), website.pages[0].sections.slice(1));
  assert.deepEqual(tallerMobile.website?.pages.slice(1), website.pages.slice(1));
  assert.throws(() => apply(initial, { height: 1200 }, true, selection));
});

test("selected button styling and label changes preserve its link and sibling elements", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const original = portalWebsiteDesign(initial);
  const selection = { kind: "block", pageId: "home", sectionId: "hero", blockId: "button" } as const;
  const instructions = websiteBuilderInstruction("en", selection);
  assert.match(instructions, /style\.background for fill/);
  assert.match(instructions, /"text":"Get a quote"/);
  const style = { background: "#2563eb", color: "#ffffff", buttonStyle: "solid" };
  const design = apply(initial, { text: "Get a quote", style }, true, selection);
  const context = { brandName: initial.brandName, supportEmail: initial.supportEmail, pages: original.pages, pageId: "home" };
  const blocks = websiteSectionBlocks(portalWebsiteDesign(design).pages[0].sections[0], context);
  const originalBlocks = websiteSectionBlocks(original.pages[0].sections[0], context);
  assert.deepEqual(blocks, originalBlocks.map(block => block.id === "button" ? { ...block, text: "Get a quote", style } : block));
  assert.deepEqual(design.website?.pages[0].sections.slice(1), original.pages[0].sections.slice(1));
});

test("site-level patches combine section placement, new pages, and layout edits", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const original = portalWebsiteDesign(initial);
  const design = apply(initial, {
    pages: [
      { id: "home", sections: [{ id: "hero", height: 560 }], sectionOrder: ["hero", "contact", "explore"] },
      { id: "services", title: "Services", sections: [{ id: "services-intro", type: "text", title: "Our services" }] },
    ],
    pageOrder: ["home", "services", "about", "contact"],
  }, true);
  assert.match(websiteBuilderInstruction("en"), /"sectionOrder":\["hero","contact","explore"\]/);
  assert.deepEqual(design.website?.pages.map(page => page.id), ["home", "services", "about", "contact"]);
  assert.deepEqual(design.website?.pages[0].sections, [
    { ...original.pages[0].sections[0], height: 560 }, original.pages[0].sections[2], original.pages[0].sections[1],
  ]);
  assert.equal(design.website?.pages[1].sections[0].title, "Our services");
  assert.deepEqual(design.website?.pages.slice(2), original.pages.slice(1));
});

test("AI page edits retain template assignments and keep shared sections in the theme editor", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const website = portalWebsiteDesign(initial);
  initial.website = website;
  const page = website.pages[1];
  page.contentId = "story-content";
  page.bodyHtml = "<p>Our story</p>";
  page.templateId = "page-template-story";
  website.pageTemplates = [{ id: page.templateId, name: "Story", layout: "wide", sections: [{ ...page.sections[0], title: "Shared heading" }] }];

  const edited = apply(initial, { pages: [{ id: page.id, title: "Our story" }] }, true);
  assert.deepEqual(edited.website?.pages[1], { ...page, title: "Our story" });
  assert.deepEqual(edited.website?.pageTemplates, website.pageTemplates);

  const selection = { kind: "section", pageId: page.id, sectionId: page.sections[0].id } as const;
  assert.equal(websiteAiSelectionExists(initial, selection), false);
  assert.equal(resolveWebsiteImageQuestion(initial, "background", selection), undefined);
  assert.throws(() => apply(initial, { title: "Hidden edit" }, true, selection), /selected website item is no longer available/);
  assert.throws(() => apply(initial, { pages: [{ id: page.id, sections: [{ id: selection.sectionId, title: "Hidden edit" }] }] }, true), /theme editor/);
});

test("editing an implicit nested component updates only the selected stable ID and preserves dynamic siblings", () => {
  const initial = defaultPortalDesign("Bay Workshop");
  const selection = { kind: "block", pageId: "home", sectionId: "explore", blockId: "page-about-heading" } as const;
  assert.equal(websiteAiSelectionExists(initial, selection), true);
  assert.equal(websiteAiSelectionExists(initial, { ...selection, blockId: "missing" }), false);
  const schema = websiteAiSelectionSchema.safeParse({ ...selection, path: [2, 0, 0] });
  assert.equal(schema.success, false);

  const design = apply(initial, { text: "Meet the team" }, false, selection);
  const website = portalWebsiteDesign(design);
  const current = websiteSectionBlocks(website.pages[0].sections[1], { brandName: design.brandName, supportEmail: "", pages: website.pages, pageId: "home" });
  const original = websiteSectionBlocks(portalWebsiteDesign(initial).pages[0].sections[1], { brandName: initial.brandName, supportEmail: "", pages: website.pages, pageId: "home" });
  const firstCard = current[2].children?.[0].children;
  assert.equal(firstCard?.[0].text, "Meet the team");
  assert.equal(firstCard?.[0].contentOverride, true);
  assert.deepEqual(firstCard?.slice(1), original[2].children?.[0].children?.slice(1));
  assert.deepEqual(current[2].children?.[1], original[2].children?.[1]);
  assert.deepEqual(website.pages[1], portalWebsiteDesign(initial).pages[1]);
  assert.throws(() => apply(initial, { text: "Selected edit", body: "Section edit" }, false, selection));
  assert.equal(apply(initial, {}, false, selection), initial);
});

test("header, footer and announcement scopes keep shared website and account fields intact", () => {
  const initial = {
    ...defaultPortalDesign("Original brand"), announcement: "Account and website announcement",
    footer: "Original footer", supportEmail: "support@example.com",
  };
  initial.website = { ...portalWebsiteDesign(initial), header: { accountLabel: "Portal" }, footer: { showNavigation: true } };
  const selection = { kind: "global", id: "header/brand" } as const;
  const brand = apply(initial, { brandName: "Website header brand", logoUrl: "https://example.com/logo.png" }, true, selection);
  assert.deepEqual(brand.website?.header, {
    accountLabel: "Portal", brandName: "Website header brand", logoUrl: "https://example.com/logo.png",
  });
  assert.equal(brand.brandName, initial.brandName);
  assert.equal(brand.logoUrl, initial.logoUrl);
  assert.deepEqual(brand.website?.footer, initial.website?.footer);
  assert.throws(() => apply(initial, { brandName: "Website header brand", accountLabel: "Other link" }, true, selection));

  const nav = [{ id: "contact", label: "Talk to us", link: "pages/contact", enabled: true }];
  const menus = apply(brand, { navigation: nav }, true, { kind: "global", id: "header/navigation" });
  assert.deepEqual(menus.website?.header?.navigation, nav);
  assert.equal(menus.website?.footer?.navigation, undefined);
  assert.equal(menus.website?.navigation, undefined);

  const announcement = apply(menus, { text: "" }, true, { kind: "global", id: "announcement" });
  assert.equal(announcement.website?.announcement, "");
  assert.equal(announcement.announcement, initial.announcement);
  const footer = apply(announcement, { supportEmail: "site@example.com" }, true, { kind: "global", id: "footer/contact" });
  assert.equal(footer.website?.footer?.supportEmail, "site@example.com");
  assert.equal(footer.supportEmail, initial.supportEmail);
  assert.throws(() => apply(initial, { text: "Footer text" }, true, { kind: "global", id: "footer/contact" }));
});
