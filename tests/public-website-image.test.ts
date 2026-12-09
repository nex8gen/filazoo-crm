import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import sharp from "sharp";
import ts from "typescript";
import { DOCUMENT_BUCKET } from "../lib/documents.ts";
import { detectEmailFileType } from "../lib/email-files.ts";
import * as portalDesign from "../lib/portal-design.ts";
import * as portalThemes from "../lib/portal-themes.ts";
import * as portalWebsiteBlocks from "../lib/portal-website-blocks.ts";
import { createWebsiteSection, portalWebsiteDesign, publicWebsiteDesign } from "../lib/portal-website-design.ts";
import * as websiteImage from "../lib/website-image.ts";
import * as workspaceContext from "../lib/workspace-context.ts";

function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  vm.runInNewContext(outputText, { exports, require: (name: string) => dependencies[name], Request, Response, URL });
  return exports as T;
}

test("draft media stays in its workspace and only appears anonymously after publication", async () => {
  const workspaceId = "29ff5b92-60b9-46c6-918c-8d05daa4299f";
  const otherWorkspace = "56666e19-3094-46ca-853b-13340881b920";
  const imageId = "843265ed-1c73-4be0-9f87-a47554e087ef";
  const imageUrl = websiteImage.websiteImagePath(workspaceId, imageId);
  const objectPath = `${workspaceId}/website-images/${imageId}.webp`;
  const imageBytes = new Uint8Array(await sharp({ create: { width: 16, height: 12, channels: 3, background: "#136377" } }).webp().toBuffer());
  const faviconId = `${imageId}-favicon`;
  const faviconUrl = websiteImage.websiteImagePath(workspaceId, faviconId);
  const faviconPath = `${workspaceId}/website-images/${imageId}.png`;
  const faviconBytes = new Uint8Array(await sharp(imageBytes).png().toBuffer());
  const downloads: string[] = [];
  const images = load<typeof import("../lib/data/website-images")>("lib/data/website-images.ts", {
    "server-only": {}, "node:crypto": {}, sharp,
    "@/lib/documents": { DOCUMENT_BUCKET }, "@/lib/email-files": { detectEmailFileType },
    "@/lib/website-image": websiteImage, "@/lib/portal-website-blocks": portalWebsiteBlocks,
    "@/lib/data/public-website": { workspaceWebsitePath: async (id: string) => `/website/${id}` },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ storage: { from: (bucket: string) => {
      assert.equal(bucket, DOCUMENT_BUCKET);
      return { download: async (path: string) => {
        downloads.push(path);
        return { data: new Blob([path === faviconPath ? faviconBytes : imageBytes]), error: null };
      } };
    } } }) },
  });
  const draft = portalDesign.defaultPortalDesign("Filazoo");
  draft.website = portalWebsiteDesign(draft);
  draft.website.pages[0].sections[0].imageUrl = imageUrl;
  let published = false;
  let signedIn = false;
  let memberWorkspace = workspaceId;
  let role = "admin";
  let saved = false;
  const { GET } = load<typeof import("../app/api/customer/website-image/[workspaceId]/[imageId]/route")>("app/api/customer/website-image/[workspaceId]/[imageId]/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => signedIn ? {
      id: "website-member", workspaceId: memberWorkspace, workspaceName: "Filazoo", role, subscriptionActive: true,
    } : null },
    "@/lib/billing/feature-access": { workspaceHasFeature: async () => true },
    "@/lib/data/portal-domain-routing": { assertPortalWorkspaceHost: async () => {} },
    "@/lib/data/portal-design": { getPortalDesign: async () => ({ draft: saved ? draft : portalDesign.defaultPortalDesign("Filazoo"), themes: [] }) },
    "@/lib/data/public-website": { getPublicWebsite: async () => published ? publicWebsiteDesign(draft) : null },
    "@/lib/data/website-images": images, "@/lib/portal-design": portalDesign, "@/lib/portal-themes": portalThemes,
    "@/lib/portal-domains": { isPlatformHost: (host: string) => host === "localhost", portalRequestHost: (host: string) => host.split(":")[0] },
    "@/lib/website-image": websiteImage, "@/lib/workspace-context": workspaceContext,
  });
  const get = (origin = "http://localhost:3000") => GET(new Request(`${origin}${imageUrl}`), { params: Promise.resolve({ workspaceId, imageId }) });
  assert.equal((await get()).status, 404);
  signedIn = true;
  assert.equal((await get()).status, 200);
  memberWorkspace = otherWorkspace;
  assert.equal((await get()).status, 404);
  memberWorkspace = workspaceId;
  role = "viewer";
  assert.equal((await get()).status, 404);
  saved = true;
  assert.equal((await get()).status, 200);
  assert.equal((await get("https://shop.example")).status, 404);
  signedIn = false;
  published = true;
  const response = await get("https://shop.example");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), imageBytes);
  assert.deepEqual(downloads, [objectPath, objectPath, objectPath]);
  draft.website.pages[0].sections[0].enabled = false;
  assert.equal((await get("https://shop.example")).status, 404);
  draft.website.pages[0].sections[2].imageUrl = imageUrl;
  assert.equal((await get("https://shop.example")).status, 404);
  draft.website.pages[0].sections[2].style = { backgroundImageUrl: imageUrl };
  assert.equal((await get("https://shop.example")).status, 200);

  delete draft.website.pages[0].sections[2].style;
  draft.website.header = { logoUrl: imageUrl, showLogo: false };
  assert.equal((await get("https://shop.example")).status, 404);
  draft.website.header = { logoUrl: imageUrl, enabled: false };
  assert.equal((await get("https://shop.example")).status, 404);
  draft.website.header = { logoUrl: imageUrl };
  assert.equal((await get("https://shop.example")).status, 200);
  draft.website.header = { mobileLogoUrl: imageUrl };
  assert.equal((await get("https://shop.example")).status, 200, "A published mobile logo uses the same image route.");
  draft.website.header.enabled = false;
  assert.equal((await get("https://shop.example")).status, 404);

  draft.logoUrl = imageUrl;
  draft.website.header = { enabled: false };
  assert.equal((await get("https://shop.example")).status, 200, "Account branding uses the theme logo.");
  published = false;
  assert.equal((await get("https://shop.example")).status, 404);
  signedIn = true;
  assert.equal((await get()).status, 200, "A workspace viewer can see a saved theme logo.");

  const getFavicon = (origin = "http://localhost:3000") => GET(new Request(`${origin}${faviconUrl}`), {
    params: Promise.resolve({ workspaceId, imageId: faviconId }),
  });
  draft.faviconUrl = faviconUrl;
  assert.equal((await getFavicon()).status, 200, "A workspace viewer can see a saved favicon.");
  memberWorkspace = otherWorkspace;
  assert.equal((await getFavicon()).status, 404);
  signedIn = false;
  assert.equal((await getFavicon()).status, 404, "A draft favicon is private.");
  published = true;
  const favicon = await getFavicon("https://shop.example");
  assert.equal(favicon.status, 200);
  assert.equal(favicon.headers.get("content-type"), "image/png");
  assert.equal(favicon.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await favicon.arrayBuffer()), faviconBytes);
  assert.equal(downloads.at(-1), faviconPath);
  delete draft.faviconUrl;
  assert.equal((await getFavicon("https://shop.example")).status, 404, "Removing the published favicon revokes public access.");

  draft.logoUrl = "";
  draft.website.pageTemplates = [{ id: "page-template-story", name: "Story", layout: "default", sections: [
    { ...draft.website.pages[0].sections[0], enabled: true, imageUrl },
  ] }];
  assert.equal((await get("https://shop.example")).status, 404, "Images in unused templates stay private.");
  signedIn = true;
  memberWorkspace = workspaceId;
  assert.equal((await get()).status, 200, "A workspace viewer can see a saved template image before assignment.");
  memberWorkspace = otherWorkspace;
  assert.equal((await get()).status, 404);
  signedIn = false;
  draft.website.pages[1].templateId = "page-template-story";
  assert.equal((await get("https://shop.example")).status, 200, "An assigned template image is available on the published site.");

  delete draft.website.pages[1].templateId;
  const catalog = createWebsiteSection("products", "catalog");
  draft.website.pages[0].sections.push(catalog);
  draft.website.productTemplates = [{ id: "product-template-spools", name: "Spools", sections: [
    { ...createWebsiteSection("image", "spool-image"), imageUrl },
  ] }];
  assert.equal((await get("https://shop.example")).status, 404, "Images in unassigned product templates stay private.");
  signedIn = true;
  memberWorkspace = workspaceId;
  assert.equal((await get()).status, 200, "A workspace viewer can see an image in a saved product template.");
  signedIn = false;
  draft.website.productTemplateAssignments = { "~UExBLTE": "product-template-spools" };
  assert.equal((await get("https://shop.example")).status, 200, "An assigned product template image is publicly available.");
  draft.website.productTemplates[0].sections[0].enabled = false;
  assert.equal((await get("https://shop.example")).status, 404, "A hidden product template image stays private.");
  draft.website.productTemplates[0].sections[0].enabled = true;
  catalog.enabled = false;
  assert.equal((await get("https://shop.example")).status, 404, "Disabling the published catalog revokes product template images.");
});
