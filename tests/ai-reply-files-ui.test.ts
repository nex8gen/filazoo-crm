import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import * as React from "react";
import ts from "typescript";
import { replyFileName } from "../lib/ai/reply-files.ts";
import type { ReplyPdfPreview } from "../components/ui/ai-reply-files";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test" });
const { document } = dom.window;
for (const [key, value] of Object.entries({ window: dom.window, document, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const code = ts.transpileModule(readFileSync(new URL("../components/ui/ai-reply-files.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

const conversationId = "ed04f383-3d6e-42aa-bda3-1555d36025b4";
const requestId = "37cbe92a-6a8a-42fc-a842-92b79570b0c4";

async function mount(props: React.ComponentProps<typeof import("../components/ui/ai-reply-files")["AiReplyFiles"]>, fetch: typeof globalThis.fetch = async () => { throw new Error("Unexpected network request"); }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const files: Blob[] = [];
  const names: string[] = [];
  const revoke: string[] = [];
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function () { names.push(this.download); };
  const exports = {} as typeof import("../components/ui/ai-reply-files");
  vm.runInNewContext(code, {
    exports, Blob, atob, AbortController, AbortSignal, URLSearchParams, fetch, document,
    window: { setTimeout: (callback: () => void) => callback() },
    URL: { createObjectURL: (file: Blob) => { files.push(file); return "blob:download"; }, revokeObjectURL: (url: string) => { revoke.push(url); } },
    require: (name: string) => {
      if (name === "@/components/language-provider") return { useLanguage: () => ({ t: (value: string) => value }) };
      if (name === "@/components/ui/button") return { Button: (buttonProps: React.ComponentProps<"button">) => React.createElement("button", { ...buttonProps, variant: undefined }) };
      if (name === "@/lib/ai/reply-files") return { replyFileName };
      return require(name);
    },
  });
  await React.act(() => { root.render(React.createElement(exports.AiReplyFiles, props)); });
  return { host, files, names, revoke, close: async () => {
    await React.act(() => { root.unmount(); });
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
    host.remove();
  } };
}

test("a saved PDF has independent preview and download actions", async () => {
  const pending = Promise.withResolvers<Response>();
  const endpoint = `/api/ai/history/${conversationId}/files?requestId=${requestId}&format=pdf`;
  const previews: ReplyPdfPreview[] = [];
  let previewTrigger: HTMLButtonElement | undefined;
  let downloadRequests = 0;
  const ui = await mount({ conversationId, files: { title: "Task report", requestId, formats: ["pdf"] }, onPreviewPdf: (preview, trigger) => { previews.push({ ...preview }); previewTrigger = trigger; } }, async (url, init) => {
    assert.equal(url, endpoint);
    assert.equal(init?.cache, "no-store");
    downloadRequests += 1;
    return pending.promise;
  });
  try {
    const preview = ui.host.querySelector<HTMLButtonElement>('[aria-label="Preview task-report.pdf"]')!;
    const button = ui.host.querySelector<HTMLButtonElement>('[aria-label="Download task-report.pdf"]')!;
    assert.match(preview.textContent, /task-report\.pdf/);
    await React.act(() => { preview.click(); });
    assert.deepEqual(previews, [{ title: "Task report", name: "task-report.pdf", path: endpoint, inlineFile: undefined }]);
    assert.equal(previewTrigger, preview);
    assert.equal(downloadRequests, 0);
    assert.deepEqual(ui.names, []);
    await React.act(() => { button.click(); });
    assert.equal(previews.length, 1);
    assert.equal(downloadRequests, 1);
    assert.ok(button.disabled);
    assert.match(ui.host.querySelector('[role="status"]')?.textContent ?? "", /Preparing file download/);
    await React.act(async () => { pending.resolve(new Response("%PDF-content", { headers: { "Content-Type": "application/pdf" } })); });
    assert.deepEqual(ui.names, ["task-report.pdf"]);
    assert.deepEqual(ui.revoke, ["blob:download"]);
    assert.equal(await ui.files[0]?.text(), "%PDF-content");
    assert.equal(ui.host.querySelector('[role="status"]')?.textContent, "Download started.");
  } finally { await ui.close(); }
});

test("an inline PDF passes only its supplied bytes to preview", async () => {
  const inlineFile = Buffer.from("%PDF-inline").toString("base64");
  const previews: ReplyPdfPreview[] = [];
  const ui = await mount({ files: { title: "Task report", formats: ["pdf"] }, inlineFiles: { pdf: inlineFile }, onPreviewPdf: preview => previews.push({ ...preview }) });
  try {
    const preview = ui.host.querySelector<HTMLButtonElement>('[aria-label="Preview task-report.pdf"]')!;
    await React.act(() => { preview.click(); });
    assert.deepEqual(previews, [{ title: "Task report", name: "task-report.pdf", path: undefined, inlineFile }]);
    assert.deepEqual(ui.names, []);
  } finally { await ui.close(); }
});

test("a denied saved download shows an accessible error and never opens a file", async () => {
  let rechecked = false;
  const ui = await mount({ conversationId, files: { title: "Task report", requestId, formats: ["csv"] }, onAccessLost: () => { rechecked = true; } }, async () => new Response(null, { status: 403 }));
  try {
    const button = ui.host.querySelector("button")!;
    await React.act(async () => { button.click(); });
    assert.ok(button.disabled);
    assert.equal(ui.host.querySelector('[role="alert"]')?.textContent, "This file is no longer available.");
    assert.ok(rechecked);
    assert.deepEqual(ui.names, []);
  } finally { await ui.close(); }
});

test("a stateless reply offers only the formats delivered with the same response", async () => {
  const csv = "\uFEFF\"Task\"\r\n\"Review\"";
  const ui = await mount({ files: { title: "Task report", formats: ["pdf", "csv"] }, inlineFiles: { csv: Buffer.from(csv).toString("base64") } });
  try {
    assert.equal(ui.host.querySelectorAll("button").length, 1);
    const button = ui.host.querySelector("button")!;
    assert.equal(button.getAttribute("aria-label"), "Download task-report.csv");
    await React.act(async () => { button.click(); });
    assert.equal(ui.files[0]?.type, "text/csv");
    assert.equal(Buffer.from(await ui.files[0].arrayBuffer()).toString(), csv);
  } finally { await ui.close(); }
});

test("closing the reply aborts a pending download even if the response arrives afterward", async () => {
  const pending = Promise.withResolvers<Response>();
  let signal: AbortSignal | null | undefined;
  const ui = await mount({ conversationId, files: { title: "Task report", requestId, formats: ["csv"] } }, async (_url, init) => {
    signal = init?.signal;
    return pending.promise;
  });
  await React.act(() => { ui.host.querySelector("button")!.click(); });
  await ui.close();
  assert.ok(signal?.aborted);
  await React.act(async () => { pending.resolve(new Response("Task\r\nReview", { headers: { "Content-Type": "text/csv; charset=utf-8" } })); });
  assert.deepEqual(ui.names, []);
});
