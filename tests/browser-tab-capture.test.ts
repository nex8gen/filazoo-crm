import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { captureBrowserTab } from "../lib/ai/browser-tab-capture.ts";

function installGlobals(t: TestContext, globals: Record<string, unknown>) {
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
}

function mockCapture(t: TestContext, { surface = "browser", pickerPending = false, framePending = false } = {}) {
  const events: string[] = [];
  const videoTrack = Object.assign(new EventTarget(), {
    readyState: "live",
    getSettings: () => ({ displaySurface: surface }),
    stop: () => events.push("video stopped"),
  });
  const stream = {
    getVideoTracks: () => [videoTrack],
    getTracks: () => [videoTrack, { stop: () => events.push("other track stopped") }],
  };

  let options: DisplayMediaStreamOptions | undefined;
  let finishPicker!: (stream: unknown) => void;
  const picker = new Promise(resolve => { finishPicker = resolve; });
  let beginPlayback!: () => void;
  const playback = new Promise<void>(resolve => { beginPlayback = resolve; });
  const video = Object.assign(new EventTarget(), {
    videoWidth: 3_000,
    videoHeight: 1_500,
    srcObject: null,
    play: async () => {
      events.push("play");
      beginPlayback();
      if (!framePending) video.dispatchEvent(new Event("loadeddata"));
    },
  });
  const draws: unknown[][] = [];
  const canvas = {
    getContext: () => ({ drawImage: (...args: unknown[]) => { draws.push(args); events.push("draw"); } }),
    toBlob: (callback: (image: Blob) => void, type: string) => {
      events.push("encode");
      callback(new Blob(["mock image"], { type }));
    },
  };

  installGlobals(t, {
    document: { createElement: (tag: string) => tag === "video" ? video : canvas },
    navigator: {
      mediaDevices: {
        getDisplayMedia: async (value: DisplayMediaStreamOptions) => {
          options = value;
          return pickerPending ? picker : stream;
        },
      },
    },
  });
  return { video, events, draws, playback, options: () => options, releasePicker: () => finishPicker(stream) };
}

test("takes one local frame from the chosen tab and stops sharing before encoding it", async t => {
  const capture = mockCapture(t);
  const image = await captureBrowserTab(new AbortController().signal);

  assert.deepEqual(capture.options(), {
    video: { displaySurface: "browser" }, audio: false,
    monitorTypeSurfaces: "exclude", selfBrowserSurface: "exclude", surfaceSwitching: "exclude",
  });
  assert.deepEqual(capture.draws, [[capture.video, 0, 0, 2_000, 1_000]]);
  assert.deepEqual(capture.events, ["play", "draw", "video stopped", "other track stopped", "encode"]);
  assert.equal(capture.video.srcObject, null);
  assert.equal(image.type, "image/jpeg");
  assert.equal(image.name, "browser-tab.jpg");
});

for (const surface of ["window", "monitor", ""]) test(`never reads frames from a ${surface || "unverified"} surface`, async t => {
  const capture = mockCapture(t, { surface });
  await assert.rejects(captureBrowserTab(new AbortController().signal), /Choose a browser tab/);
  assert.deepEqual(capture.events, ["video stopped", "other track stopped"]);
  assert.deepEqual(capture.draws, []);
});

test("releases a stream returned after the dialog has already closed", async t => {
  const capture = mockCapture(t, { pickerPending: true });
  const controller = new AbortController();
  const result = captureBrowserTab(controller.signal);
  controller.abort();
  capture.releasePicker();
  await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(capture.events, ["video stopped", "other track stopped"]);
});

test("canceling while waiting for a frame disconnects video and drops the snapshot", async t => {
  const capture = mockCapture(t, { framePending: true });
  const controller = new AbortController();
  const result = captureBrowserTab(controller.signal);
  await capture.playback;
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(capture.events, ["play", "video stopped", "other track stopped"]);
  assert.equal(capture.video.srcObject, null);
  assert.deepEqual(capture.draws, []);
});

test("the inline clipboard fallback previews a pasted image without sending the composer", async t => {
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  const { window } = dom;
  installGlobals(t, { window, document: window.document, navigator: window.navigator, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import("react-dom/client");
  const require = createRequire(import.meta.url);
  const source = readFileSync(new URL("../components/ui/ai-browser-tab-attachment.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: { AiBrowserTabPanel?: React.ComponentType<{ onClose: () => void; onAdd: (files: File[]) => Promise<boolean> }> } = {};
  const button = ({ type, disabled, onClick, children }: React.ComponentProps<"button">) => React.createElement("button", { type, disabled, onClick }, children);
  const revoked: string[] = [];
  vm.runInNewContext(code, {
    exports, navigator: window.navigator, URL: { createObjectURL: () => "blob:tab-preview", revokeObjectURL: (url: string) => revoked.push(url) },
    require: (name: string) => {
      if (name === "@/components/ui/button") return { Button: button };
      if (name === "@/lib/ai/browser-tab-capture") return { captureBrowserTab };
      return require(name);
    },
  });
  const root = createRoot(window.document.getElementById("root")!);
  const added: File[][] = [];
  let closed = false;
  let submissions = 0;
  let composerPastes = 0;
  await React.act(async () => root.render(React.createElement("form", {
    onPaste: () => { composerPastes++; },
    onSubmit: event => { event.preventDefault(); submissions++; },
  }, React.createElement(exports.AiBrowserTabPanel!, {
    onClose: () => { closed = true; },
    onAdd: async files => { added.push(files); return true; },
  }))));

  try {
    const panel = window.document.querySelector("form section")!;
    const target = panel.querySelector("textarea")!;
    assert.equal(target.readOnly, false);
    const screenshot = new File(["image"], "snapshot.png", { type: "image/png" });
    const paste = new window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: {
      files: [], items: [{ kind: "file", type: "image/png", getAsFile: () => screenshot }],
    } });
    await React.act(async () => target.dispatchEvent(paste));

    assert.equal(paste.defaultPrevented, true);
    assert.equal(composerPastes, 0);
    assert.equal(panel.querySelector("img")?.getAttribute("src"), "blob:tab-preview");
    assert.equal(added.length, 0);
    assert.equal(closed, false);

    const attach = Array.from(panel.querySelectorAll("button")).find(button => button.textContent === "Attach screenshot")!;
    await React.act(async () => attach.click());
    assert.equal(added.length, 1);
    assert.equal(added[0].length, 1);
    assert.equal(added[0][0], screenshot);
    assert.equal(closed, true);
    assert.equal(submissions, 0);
  } finally {
    await React.act(async () => root.unmount());
    window.close();
  }
  assert.deepEqual(revoked, ["blob:tab-preview"]);
});
