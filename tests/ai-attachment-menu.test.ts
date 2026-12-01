import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as imageInput from "../lib/ai/image-input.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test", pretendToBeVisual: true });
Object.defineProperties(dom.window.document.documentElement, {
  clientWidth: { value: 1000 },
  clientHeight: { value: 800 },
});
for (const key of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "MutationObserver", "ShadowRoot", "HTMLInputElement"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);

const zIndex = (element: Element) => Math.max(0, ...Array.from(element.classList).map(name => Number(/^z-(?:\[(\d+)\]|(\d+))$/.exec(name)?.slice(1).find(Boolean) ?? 0)));
const sidebarSource = readFileSync(new URL("../components/workspace-ai-assistant.tsx", import.meta.url), "utf8");
const sidebarLayer = Number(/fixed inset-y-0 right-0 z-\[(\d+)\]/.exec(sidebarSource)?.[1]);

async function mount(attachmentCount = 0, { anchorToComposer = false, basicMenu = false } = {}) {
  const libraryFiles = Array.from({ length: 6 }, (_, index) => ({ id: `file-${index}`, name: `notes-${index}.txt`, mime_type: "text/plain", size: 5 }));
  const fileDialogFilters: string[] = [];
  const uploaded: File[] = [];
  const added: unknown[] = [];
  const requested: string[] = [];
  const searchChanges: boolean[] = [];
  let projectOpens = 0;
  const modules = new Map<string, Record<string, unknown>>();
  const load = (file: string): Record<string, unknown> => {
    if (modules.has(file)) return modules.get(file)!;
    const exports: Record<string, unknown> = {};
    modules.set(file, exports);
    const code = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    vm.runInNewContext(code, { exports, document, window: dom.window, AbortController, URLSearchParams, setTimeout, clearTimeout,
      fetch: async (url: string) => { requested.push(url); return Response.json({ documents: libraryFiles, total: libraryFiles.length }); },
      require: (name: string) => {
        if (name === "next/dynamic") return { default: (loader: () => Promise<{ default: React.ComponentType } | React.ComponentType>) => {
          const LazyComponent = React.lazy(async () => {
            const component = await loader();
            return typeof component === "function" ? { default: component } : component;
          });
          return (props: object) => React.createElement(React.Suspense, null, React.createElement(LazyComponent, props));
        } };
        if (name === "@/lib/ai/image-input") return imageInput;
        if (name.startsWith("@/lib/ai/")) return {};
        if (name === "@/components/ui/notification-toast") return { NotificationToast: () => null };
        if (name.startsWith("@/components/ui/")) return load(`${name.slice(2)}.tsx`);
        return require(name);
      },
    });
    return exports;
  };
  const { AiImagePicker, AiImageModeChip, AiAttachmentToolPanel } = load("components/ui/ai-image-attachments.tsx");
  const host = document.createElement(anchorToComposer ? "form" : "aside"); host.className = `fixed z-[${sidebarLayer}]`; document.body.append(host);
  let composerMeasurements = 0;
  if (anchorToComposer) host.getBoundingClientRect = () => { composerMeasurements++; return new dom.window.DOMRect(24, 100, 640, 46); };
  const root = createRoot(host);
  function Composer() {
    const [enabled, setEnabled] = React.useState(false);
    const [tool, setTool] = React.useState<"library" | "browser-tab" | null>(null);
    const [imageMode, setImageMode] = React.useState(false);
    const attachments = {
      images: Array(attachmentCount).fill({}), files: [], processing: false,
      add: async (files: File[]) => { uploaded.push(...files); return true; },
      addLibrary: async (files: unknown[]) => { added.push(...files); return true; },
    };
    return React.createElement(React.Fragment, null,
      imageMode && React.createElement(AiImageModeChip as React.ComponentType<unknown>, { onRemove: () => setImageMode(false) }),
      React.createElement(AiImagePicker as React.ComponentType<unknown>, {
        attachments,
        webSearch: basicMenu ? undefined : { enabled, onChange: (next: boolean) => { searchChanges.push(next); setEnabled(next); } },
        onOpenProjects: basicMenu ? undefined : () => { projectOpens++; },
        onOpenAttachmentTool: basicMenu ? undefined : setTool,
        onCreateImage: () => setImageMode(true),
        menuAnchor: anchorToComposer ? () => host : undefined,
      }),
      tool && React.createElement(AiAttachmentToolPanel as React.ComponentType<unknown>, { tool, attachments, onClose: () => setTool(null) }),
    );
  }
  await React.act(async () => root.render(React.createElement(Composer)));
  const picker = host.querySelector<HTMLInputElement>("input[type=file]")!;
  picker.addEventListener("click", event => { event.preventDefault(); fileDialogFilters.push(picker.accept); });
  const open = async () => {
    const trigger = host.querySelector<HTMLButtonElement>("[aria-label='Add files and tools']")!;
    if (basicMenu) trigger.getBoundingClientRect = () => new dom.window.DOMRect(32, 200, 32, 32);
    await React.act(async () => trigger.click());
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    const menu = document.querySelector("[data-slot=dropdown-menu-content]")!;
    assert.ok(menu, "the real menu is mounted after clicking Add files");
    assert.ok(zIndex(menu.parentElement!) > sidebarLayer, "the portalled menu must appear above the AI sidebar");
    return menu;
  };
  const choose = async (menu: Element, text: string) => {
    const item = [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]")].find(node => node.textContent === text);
    assert.ok(item, text); await React.act(async () => item.click());
  };
  return { open, choose, host, added, requested, fileDialogFilters, picker, uploaded, searchChanges, composerMeasurements: () => composerMeasurements, projectOpens: () => projectOpens, close: async () => { await React.act(async () => root.unmount()); host.remove(); } };
}

test("the Home menu measures the composer and shows descriptions", async () => {
  const ui = await mount(0, { anchorToComposer: true });
  try {
    const menu = await ui.open();
    assert.ok(ui.composerMeasurements() > 0, "the menu is positioned against the full composer form");
    assert.equal(menu.getAttribute("data-side"), "bottom");
    assert.ok(menu.classList.contains("workspace-ai-tools-menu"));
    const descriptions = [...menu.querySelectorAll("[role^=menuitem] span[aria-hidden=true]")].map(element => element.textContent);
    assert.deepEqual(descriptions.filter(Boolean), ["Upload from computer", "Browse your workspace library", "Generate an image from a prompt", "Attach a snapshot of an open tab", "Research companies online", "Keep related chats together"]);
  } finally { await ui.close(); }
});

test("the compact Chat menu opens from the plus button with upload and image creation", async () => {
  const ui = await mount(0, { anchorToComposer: true, basicMenu: true });
  try {
    assert.ok(ui.host.querySelector("button .lucide-plus"));
    const menu = await ui.open();
    assert.equal(ui.composerMeasurements(), 0);
    assert.equal(menu.getAttribute("data-side"), "top");
    assert.deepEqual([...menu.querySelectorAll("[role^=menuitem]")].map(item => item.textContent), ["Add photos & files", "Create image"]);
  } finally { await ui.close(); }
});

test("the composer shows one native upload for mixed photos and files alongside its tools", async () => {
  const ui = await mount();
  try {
    const menu = await ui.open();
    assert.deepEqual([...menu.querySelectorAll("[role^=menuitem]")].map(item => item.textContent), ["Add photos & files", "Add from library", "Create image", "Add browser tabs", "Web search", "Work in a project"]);
    await ui.choose(menu, "Add photos & files");
    assert.deepEqual(ui.fileDialogFilters, [""]);
    assert.equal(ui.picker.multiple, true);
    const selection = [new dom.window.File(["image"], "photo.png", { type: "image/png" }), new dom.window.File(["file"], "notes.pdf", { type: "application/pdf" })];
    Object.defineProperty(ui.picker, "files", { value: selection, configurable: true });
    await React.act(async () => ui.picker.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
    assert.deepEqual(ui.uploaded, selection);
  } finally { await ui.close(); }
});

test("the menu can change Web search and open projects when attachments are full", async () => {
  const ui = await mount(imageInput.MAX_CHAT_ATTACHMENTS);
  try {
    const menu = await ui.open();
    const checkbox = menu.querySelector("[role=menuitemcheckbox]")!;
    assert.equal(checkbox.getAttribute("aria-checked"), "false");
    const options = [...menu.querySelectorAll("[role=menuitem]")];
    assert.deepEqual(options.filter(item => item.getAttribute("aria-disabled") === "true").map(item => item.textContent), ["Add photos & files", "Add from library", "Add browser tabs"]);
    await ui.choose(menu, "Web search");
    assert.deepEqual(ui.searchChanges, [true]);
    const stillOpen = menu.getAttribute("data-open") !== null;
    const nextMenu = stillOpen ? menu : await ui.open();
    assert.equal(nextMenu.querySelector("[role=menuitemcheckbox]")?.getAttribute("aria-checked"), "true");
    await ui.choose(nextMenu, "Work in a project");
    assert.equal(ui.projectOpens(), 1);
  } finally { await ui.close(); }
});

test("Create image adds a removable @image mode to the composer without opening a dialog", async () => {
  const ui = await mount();
  try {
    await ui.choose(await ui.open(), "Create image");
    const chip = ui.host.querySelector<HTMLButtonElement>("[aria-label='Remove image mode']")!;
    assert.equal(chip.textContent, "@image");
    assert.equal(document.querySelector("[role=dialog]"), null);
    await React.act(async () => chip.click());
    assert.equal(ui.host.querySelector("[aria-label='Remove image mode']"), null);
  } finally { await ui.close(); }
});

test("Add browser tabs opens the snapshot controls inline", async () => {
  const ui = await mount();
  try {
    await ui.choose(await ui.open(), "Add browser tabs");
    assert.ok(ui.host.querySelector("textarea[aria-label='Paste a tab screenshot']"));
    assert.equal(document.querySelector("[role=dialog]"), null);
  } finally { await ui.close(); }
});

test("the inline library loads files and attaches up to five selections", async () => {
  const ui = await mount();
  try {
    await ui.choose(await ui.open(), "Add from library");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    const panel = ui.host.querySelector("section")!;
    assert.ok(panel);
    assert.equal(document.querySelector("[role=dialog]"), null);
    assert.match(ui.requested[0], /attachable=1/);
    const choices = [...panel.querySelectorAll<HTMLButtonElement>("[role=checkbox]")];
    assert.equal(choices.length, 6);
    for (const choice of choices.slice(0, 5)) await React.act(async () => choice.click());
    assert.equal(choices[5].disabled, true);
    const add = [...panel.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Add (5)")!;
    await React.act(async () => add.click());
    assert.equal(ui.added.length, 5); assert.equal(ui.host.querySelector("section"), null);
  } finally { await ui.close(); }
});
