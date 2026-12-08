import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import ts from "typescript";
import { z } from "zod";
import * as imageGeneration from "../lib/ai/image-generation.ts";
import { aiFailureResponse } from "../lib/ai/failure-server.ts";
import * as aiPolicy from "../lib/ai-policy.ts";
import { DOCUMENT_BUCKET } from "../lib/documents.ts";
import { detectEmailFileType } from "../lib/email-files.ts";
import * as portalDesign from "../lib/portal-design.ts";
import * as portalWebsiteBlocks from "../lib/portal-website-blocks.ts";
import * as productMedia from "../lib/product-media.ts";
import * as websiteImage from "../lib/website-image.ts";
import * as workspaceContext from "../lib/workspace-context.ts";

function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  vm.runInNewContext(outputText, { exports, require: (name: string) => dependencies[name], Request, Response, File, FormData, URL, AbortSignal, Buffer });
  return exports as T;
}

const workspaceId = "29ff5b92-60b9-46c6-918c-8d05daa4299f";
const imageId = "843265ed-1c73-4be0-9f87-a47554e087ef";
const imageUrl = websiteImage.websiteImagePath(workspaceId, imageId);
const libraryImageUrl = productMedia.productLibraryMediaUrl(imageId, "image/png")!;
const viewer = { id: "website-admin", workspaceId, workspaceName: "Filazoo", role: "admin", subscriptionActive: true };
const png = await sharp({ create: { width: 16, height: 12, channels: 3, background: "#136377" } }).png().toBuffer();

function privateImageStore(storageError?: { body: object; status: number }) {
  const uploads: { path: string; data: Buffer; headers: Headers }[] = [];
  const admin = createClient("https://storage.example", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const prefix = `/storage/v1/object/${DOCUMENT_BUCKET}/`;
      assert.equal(url.origin, "https://storage.example");
      assert.ok(url.pathname.startsWith(prefix));
      const path = url.pathname.slice(prefix.length);
      assert.equal(request.method, "POST");
      uploads.push({ path, data: Buffer.from(await request.arrayBuffer()), headers: request.headers });
      if (storageError) return Response.json(storageError.body, { status: storageError.status });
      return Response.json({ Id: imageId, Key: `${DOCUMENT_BUCKET}/${path}` });
    } },
  });
  const images = load<typeof import("../lib/data/website-images")>("lib/data/website-images.ts", {
    "server-only": {},
    "node:crypto": { randomUUID: () => imageId },
    sharp,
    "@/lib/documents": { DOCUMENT_BUCKET },
    "@/lib/email-files": { detectEmailFileType },
    "@/lib/website-image": websiteImage,
    "@/lib/portal-website-blocks": portalWebsiteBlocks,
    "@/lib/data/public-website": { workspaceWebsitePath: async (id: string) => `/website/${id === "legacy" ? workspaceId : id}` },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => admin },
  });
  const imageUpload = load<typeof import("../lib/data/website-image-upload")>("lib/data/website-image-upload.ts", {
    "server-only": {}, "@/lib/data/website-images": images, "@/lib/website-image": websiteImage,
  });
  return { images, imageUpload, uploads };
}

test("website images are decoded and stored in a private per-workspace path", async () => {
  const { images, uploads } = privateImageStore();
  assert.equal(await images.storeWebsiteImage(workspaceId, png), imageUrl);
  assert.equal(uploads[0].path, `${workspaceId}/website-images/${imageId}.webp`);
  assert.equal(uploads[0].headers.get("content-type"), "image/webp");
  assert.equal(uploads[0].headers.get("x-upsert"), "false");
  assert.equal((await sharp(uploads[0].data).metadata()).format, "webp");
  await assert.rejects(images.storeWebsiteImage(workspaceId, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>')), /Choose a valid/);
  assert.equal(uploads.length, 1);
});

function loadPost({ allowGeneration = true, paidGeneration = false, storageError }: {
  allowGeneration?: boolean;
  paidGeneration?: boolean;
  storageError?: Parameters<typeof privateImageStore>[0];
} = {}) {
  const { images, imageUpload, uploads } = privateImageStore(storageError);
  let libraryReads = 0;
  let generations = 0;
  const policy = aiPolicy.defaultAiPolicy();
  policy.features.images = allowGeneration;
  const { POST } = load<{ POST: (request: Request) => Promise<Response> }>("app/api/customer-portal/ai/image/route.ts", {
    zod: { z }, "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/portal-design": portalDesign, "@/lib/product-media": productMedia, "@/lib/website-image": websiteImage,
    "@/lib/workspace-context": workspaceContext, "@/lib/ai-policy": aiPolicy, "@/lib/ai/image-generation": imageGeneration,
    "@/lib/data/website-images": images, "@/lib/data/documents": { DocumentError: class extends Error {} },
    "@/lib/data/website-image-upload": imageUpload,
    "@/lib/data/ai-settings": { requireAiFeature: async (feature: string) => { assert.equal(feature, "chat"); return policy; } },
    "@/lib/data/product-media": { readProductLibraryImage: async (url: string, userId: string) => {
      libraryReads++;
      assert.equal(url, libraryImageUrl);
      assert.equal(userId, viewer.id);
      assert.equal(workspaceContext.currentWorkspaceContext()?.workspaceId, workspaceId);
      return new Blob([png], { type: "image/png" });
    } },
    "@/lib/billing/feature-access": {
      WorkspaceFeatureUnavailableError: class extends Error {},
      requireWorkspaceFeature: async (id: string, feature: string) => { assert.equal(id, workspaceId); assert.equal(feature, "website"); },
    },
    "@/lib/ai/failure-server": { aiFailureResponse },
    "@/lib/ai/provider-credentials": { resolveGatewayTokenAsync: async () => { assert.ok(paidGeneration); return "synthetic"; } },
    "@/lib/ai/budget-server": {
      IMAGE_GENERATION_MODEL: "bfl/flux-kontext-pro",
      budgetedAiImageFetch: (userId: string, _fetch: unknown, ratio: string) => {
        assert.equal(userId, viewer.id);
        assert.equal(ratio, "16:9");
        return fetch;
      },
    },
    ai: { createGateway: () => ({ image: (id: string) => id }), NoImageGeneratedError: { isInstance: () => false },
      generateImage: async (options: { model: string; aspectRatio: string; n: number; prompt: string }) => {
        generations++;
        assert.ok(paidGeneration);
        assert.deepEqual([options.model, options.aspectRatio, options.n], ["bfl/flux-kontext-pro", "16:9", 1]);
        assert.match(options.prompt, /a workshop at sunset/);
        return { image: { mediaType: "image/png", uint8Array: png } };
      },
    },
  });
  const submit = (form: FormData, options: RequestInit = {}) => POST(new Request("http://localhost:3000/api/customer-portal/ai/image", {
    method: "POST", headers: { Origin: "http://localhost:3000" }, body: form, ...options,
  }));
  return { submit, uploads, libraryReads: () => libraryReads, generations: () => generations };
}

function loadWebsiteImageUpload(activeViewer: typeof viewer | null = viewer, hasWebsite = true) {
  const { images, imageUpload, uploads } = privateImageStore();
  class WorkspaceFeatureUnavailableError extends Error {}
  const { POST } = load<typeof import("../app/api/customer-portal/website-image/route")>("app/api/customer-portal/website-image/route.ts", {
    "@/lib/auth": { getWorkspaceViewer: async () => activeViewer },
    "@/lib/billing/feature-access": { WorkspaceFeatureUnavailableError, requireWorkspaceFeature: async (id: string, feature: string) => {
      assert.equal(id, activeViewer?.workspaceId);
      assert.equal(feature, "website");
      assert.equal(workspaceContext.currentWorkspaceContext()?.workspaceId, id);
      if (!hasWebsite) throw new WorkspaceFeatureUnavailableError("The current plan does not include the website.");
    } },
    "@/lib/data/website-images": images, "@/lib/data/website-image-upload": imageUpload,
    "@/lib/portal-design": portalDesign, "@/lib/workspace-context": workspaceContext,
  });
  const submit = (file: File, origin = "http://localhost:3000", kind?: "favicon") => {
    const form = new FormData();
    form.set("file", file);
    if (kind) form.set("kind", kind);
    return POST(new Request("http://localhost:3000/api/customer-portal/website-image", {
      method: "POST", headers: { Origin: origin }, body: form,
    }));
  };
  return { submit, uploads };
}

test("Theme settings uploads an image independently of AI and validates image content and size", async () => {
  const { submit, uploads } = loadWebsiteImageUpload({ ...viewer, workspaceId: "legacy" });
  const logo = new File([png], "logo.png", { type: "image/png" });
  const result = await submit(logo);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { imageUrl });
  assert.equal(uploads[0].path, `${workspaceId}/website-images/${imageId}.webp`);
  assert.equal((await submit(logo, "https://untrusted.example")).status, 403);
  assert.equal((await submit(new File(["not a PNG"], "logo.png", { type: "image/png" }))).status, 400);
  const tooLarge = new File([new Uint8Array(websiteImage.maxWebsiteImageUploadBytes + 1)], "large.png", { type: "image/png" });
  assert.equal((await submit(tooLarge)).status, 413);
  assert.equal(uploads.length, 1);
});

test("Theme settings stores a favicon as a square PNG with transparent padding", async () => {
  const { submit, uploads } = loadWebsiteImageUpload();
  const file = new File([png], "favicon.png", { type: "image/png" });
  const response = await submit(file, undefined, "favicon");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { imageUrl: `${imageUrl}-favicon` });
  assert.equal(uploads[0].path, `${workspaceId}/website-images/${imageId}.png`);
  assert.equal(uploads[0].headers.get("content-type"), "image/png");
  const image = sharp(uploads[0].data);
  const { format, width, height } = await image.metadata();
  assert.deepEqual([format, width, height], ["png", 48, 48]);
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.equal(data[3], 0, "the first corner is transparent");
  assert.equal(data[(24 * info.width + 24) * info.channels + 3], 255, "the center retains the uploaded image");
  const invalid = new File(["not an image"], "favicon.png", { type: "image/png" });
  assert.equal((await submit(invalid, undefined, "favicon")).status, 400);
  assert.equal(uploads.length, 1);
});

test("Theme settings image uploads require an active workspace administrator with the website feature", async () => {
  const logo = new File([png], "logo.png", { type: "image/png" });
  const cases = [
    { ...loadWebsiteImageUpload(null), status: 401 },
    { ...loadWebsiteImageUpload({ ...viewer, role: "operator" }), status: 403 },
    { ...loadWebsiteImageUpload({ ...viewer, subscriptionActive: false }), status: 403 },
    { ...loadWebsiteImageUpload(viewer, false), status: 403 },
  ];
  for (const { submit, uploads, status } of cases) {
    assert.equal((await submit(logo)).status, status);
    assert.equal(uploads.length, 0);
  }
});

test("computer and company image choices use the same private storage and do not call generation", async () => {
  const { submit, uploads, libraryReads, generations } = loadPost();
  const upload = new FormData();
  upload.set("source", "upload");
  upload.set("file", new File([png], "image.png", { type: "image/png" }));
  const library = new FormData();
  library.set("source", "library");
  library.set("url", libraryImageUrl);
  for (const form of [upload, library]) {
    const response = await submit(form);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.deepEqual(body, { imageUrl });
  }
  assert.equal((await submit(upload, { headers: { Origin: "https://untrusted.example" } })).status, 403);
  assert.equal(uploads.length, 2);
  assert.equal(libraryReads(), 1);
  assert.equal(generations(), 0);
});

test("website image uploads distinguish a full workspace from storage failures", async () => {
  const form = new FormData();
  form.set("source", "upload");
  form.set("file", new File([png], "image.png", { type: "image/png" }));

  const quota = loadPost({ storageError: { status: 500, body: { code: "DatabaseError", message: "Plan limit reached: document storage. Remove unused files or add capacity." } } });
  const limitResponse = await quota.submit(form);
  assert.equal(limitResponse.status, 409);
  assert.match((await limitResponse.json()).error, /Remove unused files or add capacity/);

  const size = loadPost({ storageError: { status: 400, body: { statusCode: "413", message: "Maximum file size exceeded" } } });
  const sizeResponse = await size.submit(form);
  assert.equal(sizeResponse.status, 413);
  assert.match((await sizeResponse.json()).error, /Choose a smaller image/);

  const failure = loadPost({ storageError: { status: 500, body: { code: "DatabaseError", message: "Document upload size is required" } } });
  const storageResponse = await failure.submit(form);
  const result = await storageResponse.json();
  assert.equal(storageResponse.status, 503);
  assert.equal(result.diagnostic.code, "website_image_storage");
  assert.match(result.diagnostic.reference, /^[0-9a-f-]{36}$/);
  assert.doesNotMatch(JSON.stringify(result), /Document upload size is required|DatabaseError/);
});

test("image generation is explicitly permissioned and uses the billable wide image model", async () => {
  const form = new FormData();
  form.set("source", "generate");
  form.set("prompt", "a workshop at sunset");
  const disabled = loadPost({ allowGeneration: false });
  assert.equal((await disabled.submit(form)).status, 403);
  assert.equal(disabled.generations(), 0);
  assert.equal(disabled.uploads.length, 0);
  const enabled = loadPost({ paidGeneration: true });
  assert.deepEqual(await (await enabled.submit(form)).json(), { imageUrl });
  assert.equal(enabled.generations(), 1);
  assert.equal(enabled.uploads.length, 1);
});

