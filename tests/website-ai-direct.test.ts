import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDirectWebsiteEdit } from "../lib/ai/website-builder-direct.ts";
import { defaultPortalDesign } from "../lib/portal-design.ts";
import { portalWebsiteDesign } from "../lib/portal-website-design.ts";

const initial = defaultPortalDesign("Shore Studio");
const design = { ...initial, website: portalWebsiteDesign(initial) };
const hero = { kind: "section", pageId: "home", sectionId: "hero" } as const;
const button = { ...hero, kind: "block", blockId: "button" } as const;

test("the misspelled section height request adjusts only the selected section", () => {
  const result = applyDirectWebsiteEdit({ design, selection: hero, prompt: "can you increace the height of this seciton", language: "en" });
  assert.equal(result?.design.website?.pages[0].sections[0].height, 560);
  assert.deepEqual(result?.design.website?.pages[0].sections.slice(1), design.website.pages[0].sections.slice(1));
  assert.deepEqual(result?.design.website?.pages.slice(1), design.website.pages.slice(1));
  assert.deepEqual(result?.design.sections, design.sections);
  assert.equal(result?.message, "Changed this section’s minimum height from 480 to 560 px.");
});

test("direct height edits support clear absolute and relative sizes with existing bounds", () => {
  for (const [prompt, expected] of [
    ["Set this section's height to 600 pixels.", 600],
    ["Increase the height by 60px.", 540],
    ["Make this section 30 px shorter", 450],
    ["Lower the height to 400px, please!", 400],
  ] as const) {
    const result = applyDirectWebsiteEdit({ design, selection: hero, prompt, language: "zh-CN" });
    assert.equal(result?.design.website?.pages[0].sections[0].height, expected, prompt);
    assert.match(result?.message ?? "", /区块/);
  }
  const outOfRange = applyDirectWebsiteEdit({ design, selection: hero, prompt: "Set this section's height to 1200px", language: "en" });
  assert.equal(outOfRange?.design, design);
  assert.match(outOfRange?.message ?? "", /160 and 900 px/);
  const atMaximum = applyDirectWebsiteEdit({ design: {
    ...design, website: { ...design.website, pages: design.website.pages.map(page => page.id === "home" ? {
      ...page, sections: page.sections.map(section => section.id === "hero" ? { ...section, height: 900 } : section),
    } : page) },
  }, selection: hero, prompt: "make this section taller", language: "en" });
  assert.match(atMaximum?.message ?? "", /already has a minimum height of 900 px/);
});

test("common exact layout changes preserve the rest of the selected section settings", () => {
  const result = applyDirectWebsiteEdit({ design, selection: hero, prompt: "Set the top padding of this section to 40 px", language: "en" });
  assert.equal(result?.design.website?.pages[0].sections[0].style?.paddingTop, 40);
  assert.equal(result?.design.website?.pages[0].sections[0].height, 480);
  assert.equal(applyDirectWebsiteEdit({ design, selection: hero, prompt: "Center this section", language: "en" })?.design.website?.pages[0].sections[0].alignment, "center");
  assert.equal(applyDirectWebsiteEdit({ design, selection: hero, prompt: "Hide the selected section", language: "en" })?.design.website?.pages[0].sections[0].enabled, false);
});

test("an explicit mobile resize updates only the mobile minimum height", () => {
  const selected = { ...hero, sectionId: "explore" };
  const result = applyDirectWebsiteEdit({ design, selection: selected, prompt: "Set the mobile height of this section to 500px", language: "en" });
  assert.equal(result?.design.website?.pages[0].sections[1].style?.mobileHeight, 500);
  assert.equal(result?.design.website?.pages[0].sections[1].height, 480);
  assert.match(result?.message ?? "", /mobile minimum height/);
  const next = applyDirectWebsiteEdit({ design: result!.design, selection: selected, prompt: "make it 30px taller on mobile", language: "en" });
  assert.equal(next?.design.website?.pages[0].sections[1].style?.mobileHeight, 530);
  assert.equal(next?.design.website?.pages[0].sections[1].height, 480);
});

test("simple button edits affect only the selected button and keep its link", () => {
  const result = applyDirectWebsiteEdit({ design, selection: button, prompt: "can you change the button color to blue", language: "en" });
  const edited = result?.design.website?.pages[0].sections[0].blocks?.find(block => block.id === "button");
  assert.equal(edited?.style?.background, "#0000ff");
  assert.equal(edited?.style?.color, "#ffffff");
  assert.equal(edited?.link, "pages/contact");
  assert.equal(edited?.text, "Contact us");

  const renamed = applyDirectWebsiteEdit({ design, selection: button, prompt: 'Change this button label to "Talk to Sales"', language: "en" });
  assert.equal(renamed?.design.website?.pages[0].sections[0].blocks?.find(block => block.id === "button")?.text, "Talk to Sales");
});

test("compound, contradictory, creative and out-of-scope edits still use the model", () => {
  for (const prompt of [
    "Make this section taller and change the headline.",
    "Increase the height to 400px.",
    "Rewrite this headline using our catalog.",
    "Increase the height of every section.",
    "Do not make this section taller.",
    "Set this section's height to 80vh.",
  ]) {
    assert.equal(applyDirectWebsiteEdit({ design, selection: hero, prompt, language: "en" }), undefined, prompt);
  }
  assert.equal(applyDirectWebsiteEdit({ design, prompt: "make this section taller", language: "en" }), undefined);
  assert.equal(applyDirectWebsiteEdit({ design, selection: { ...hero, sectionId: "explore" }, prompt: "make this section taller", language: "en" }), undefined);
  assert.equal(applyDirectWebsiteEdit({ design, selection: { ...button, blockId: "heading" }, prompt: "change the button color to red", language: "en" }), undefined);
});
