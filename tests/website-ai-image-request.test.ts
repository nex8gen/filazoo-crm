import assert from "node:assert/strict";
import test from "node:test";
import { applyWebsiteImage, explicitWebsiteImageRequest, resolveWebsiteImageQuestion } from "../lib/ai/website-builder-image.ts";
import { defaultPortalDesign, websiteImageUrlSchema } from "../lib/portal-design.ts";
import { portalWebsiteDesign, publicWebsiteDesign } from "../lib/portal-website-design.ts";
import { websiteImagePath } from "../lib/website-image.ts";

const owner = "29ff5b92-60b9-46c6-918c-8d05daa4299f";
const image = "8ea56beb-c88f-45aa-8cff-456edf417080";
const imageUrl = websiteImagePath(owner, image);
const initial = defaultPortalDesign("Shore Studio");
const design = { ...initial, website: portalWebsiteDesign(initial) };
const hero = { kind: "section", pageId: "home", sectionId: "hero" } as const;
const explore = { kind: "section", pageId: "home", sectionId: "explore" } as const;

test("image clarification recognizes the background request and preserves the user's selected target", () => {
  assert.equal(explicitWebsiteImageRequest("and also add a image to the bg"), "background");
  assert.equal(explicitWebsiteImageRequest("Add a photo to the background of this section"), "background");
  assert.equal(explicitWebsiteImageRequest("Don't change the background image"), undefined);
  assert.equal(explicitWebsiteImageRequest("Add an image to the background and rewrite the heading"), undefined);
  assert.equal(explicitWebsiteImageRequest("Set the background image to https://example.com/photo.jpg"), undefined);
  assert.deepEqual(resolveWebsiteImageQuestion(design, "background", explore)?.selection, explore);
  assert.deepEqual(resolveWebsiteImageQuestion(design, "background")?.selection, hero);
  assert.equal(resolveWebsiteImageQuestion(design, "background", { ...explore, sectionId: "deleted" }), undefined);
});

test("an acquired image changes only its intended section or component", () => {
  const withHeroImage = applyWebsiteImage(design, hero, "background", imageUrl, () => "image-block");
  assert.equal(withHeroImage.website?.pages[0].sections[0].imageUrl, imageUrl);
  assert.deepEqual(withHeroImage.website?.pages[0].sections.slice(1), design.website.pages[0].sections.slice(1));
  assert.deepEqual(withHeroImage.website?.pages.slice(1), design.website.pages.slice(1));

  const generalBackground = applyWebsiteImage(withHeroImage, explore, "background", imageUrl, () => "image-block");
  assert.equal(publicWebsiteDesign(generalBackground).website?.pages[0].sections[1].style?.backgroundImageUrl, imageUrl);
  assert.equal(generalBackground.website?.pages[0].sections[0].imageUrl, imageUrl);
  assert.equal(generalBackground.website?.pages[0].sections[1].imageUrl, "");

  const withInlineImage = applyWebsiteImage(generalBackground, explore, "image", imageUrl, () => "image-block");
  assert.equal(withInlineImage.website?.pages[0].sections[1].blocks?.at(-1)?.id, "image-block");
  assert.equal(withInlineImage.website?.pages[0].sections[1].blocks?.at(-1)?.imageUrl, imageUrl);
  assert.throws(() => applyWebsiteImage(design, { ...hero, kind: "block", blockId: "button" }, "background", imageUrl, () => "image-block"));
  assert.equal(design.website.pages[0].sections[0].imageUrl, "");
});

test("website image fields accept the dedicated asset route and HTTPS images", () => {
  assert.ok(websiteImageUrlSchema.safeParse(imageUrl).success);
  assert.ok(websiteImageUrlSchema.safeParse("https://example.com/photo.jpg").success);
  for (const path of ["/api/documents/private-file", `${imageUrl}/more`, `${imageUrl}?x=y`, "data:image/png,test", "http://example.com/photo.jpg"]) {
    assert.equal(websiteImageUrlSchema.safeParse(path).success, false, path);
  }
});
