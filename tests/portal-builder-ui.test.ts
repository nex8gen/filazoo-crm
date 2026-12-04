import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as designTools from "../lib/portal-design.ts";
import { portalPreviewData } from "../lib/portal-preview.ts";
import { formatMoney } from "../lib/invoices.ts";
import * as themeTools from "../lib/portal-themes.ts";
import * as domainTools from "../lib/portal-domains.ts";
import * as websiteTools from "../lib/portal-website-design.ts";
import * as blockTools from "../lib/portal-website-blocks.ts";
import * as failures from "../lib/ai/failure.ts";
import * as websiteImageTools from "../lib/website-image.ts";
import * as websiteBuilderImageTools from "../lib/ai/website-builder-image.ts";
import * as creditEvents from "../lib/billing/credit-events.ts";
import { MAX_IMAGE_PROMPT_LENGTH } from "../lib/ai/image-generation.ts";
import { applyWebsiteBuilderResult, type WebsiteAiSelection } from "../lib/ai/website-builder.ts";
import type { WebsiteAiImageSource } from "../components/portal-ai-sidebar.tsx";
import type { WebsitePerformanceSummary } from "../lib/website-performance.ts";
import { createUiLocalizer } from "../lib/ui-localization.ts";
import { translateUiText } from "../lib/i18n.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test/customer-portal", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "ShadowRoot", "Event", "MouseEvent", "KeyboardEvent"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
Object.defineProperty(globalThis, "getComputedStyle", { configurable: true, value: dom.window.getComputedStyle.bind(dom.window) });
Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: dom.window.requestAnimationFrame.bind(dom.window) });
Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: dom.window.cancelAnimationFrame.bind(dom.window) });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const native = (tag: string) => function NativeControl({ children, ...props }: Record<string, unknown>) {
  const render = props.render as React.ReactElement | undefined;
  delete props.variant; delete props.size; delete props.nativeButton; delete props.render; delete props.fill; delete props.unoptimized;
  if (render) return React.cloneElement(render, props, children as React.ReactNode);
  return React.createElement(tag, props, children as React.ReactNode);
};
const PopoverContext = React.createContext<{ open: boolean; onOpenChange: (open: boolean) => void }>({ open: false, onOpenChange: () => {} });
const controls = {
  "@/components/ui/popover": {
    Popover: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) => React.createElement(PopoverContext.Provider, { value: { open, onOpenChange } }, children),
    PopoverTrigger: ({ render, children }: { render: React.ReactElement; children: React.ReactNode }) => { const context = React.useContext(PopoverContext); return React.cloneElement(render as React.ReactElement<Record<string, unknown>>, { onClick: () => context.onOpenChange(!context.open), "aria-expanded": context.open }, children); },
    PopoverContent: ({ children, className, "aria-label": label }: { children: React.ReactNode; className: string; "aria-label": string }) => React.useContext(PopoverContext).open ? React.createElement("div", { role: "dialog", className, "aria-label": label }, children) : null,
  },
  "@/components/ui/dialog": { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? React.createElement("div", { role: "dialog" }, children) : null, DialogContent: native("div"), DialogHeader: native("header"), DialogFooter: native("footer"), DialogTitle: native("h2"), DialogDescription: native("p") },
  "@/components/ui/card": { Card: native("div"), CardFooter: native("div"), CardHeader: native("div"), CardTitle: native("h2") },
  "@/components/ui/badge": { Badge: native("span") },
  "@/components/ui/label": { Label: native("label") },
  "@/components/ui/notification-toast": { NotificationToast: () => null },
  "@/components/portal-editor-select": { PortalEditorSelect: ({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) => React.createElement("select", { "aria-label": label, value, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value) }, options.map(option => React.createElement("option", { key: option.value, value: option.value }, option.label))) },
  "@/components/ui/button": { Button: native("button") },
  "@/components/ui/input": { Input: native("input") },
  "@/components/ui/textarea": { Textarea: native("textarea") },
  "@/components/ui/switch": { Switch: ({ checked, onCheckedChange, ...props }: { checked: boolean; onCheckedChange: (value: boolean) => void }) => React.createElement("input", { ...props, type: "checkbox", checked, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onCheckedChange(event.target.checked) }) },
};
function load(file: string, deps: Record<string, unknown>, request = fetch) {
  const exports = {} as Record<string, React.ComponentType<Record<string, unknown>>>;
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, window, document, navigator, crypto, console, URL, URLSearchParams, Error, FormData, fetch: request, require: (name: string) => name.endsWith(".css") ? {} : deps[name] ?? controls[name as keyof typeof controls] ?? require(name) });
  return exports;
}
const { PortalLocalTime } = load("components/portal-local-time.tsx", {});
const websitePerformanceStrip = load("components/website-performance-strip.tsx", {
  "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (text: string) => text }) },
  "@/components/ui/select": load("components/ui/select.tsx", {}),
  "@/components/ui/sparkline": load("components/ui/sparkline.tsx", {}),
  "@/lib/website-performance": load("lib/website-performance.ts", {}),
});
const aiFailure = load("components/ui/ai-failure.tsx", {
  cn: { cn: (...values: string[]) => values.filter(Boolean).join(" ") },
  "@/components/language-provider": { useLanguage: () => ({ language: "en" }) },
  "@/lib/ai/failure": failures,
});
const portalAiSidebar = load("components/portal-ai-sidebar.tsx", {
  "next/image": { default: native("img") },
  "next/dynamic": { default: () => function TestMediaPicker({ onAdd, onOpenChange }: {
    onAdd: (urls: string[]) => void; onOpenChange: (open: boolean) => void;
  }) {
    return React.createElement("button", { onClick: () => {
      onAdd(["/api/product-media/ae8e8849-3b64-4192-9f13-7fb5b7c48f22/media.png"]);
      onOpenChange(false);
    } }, "Use company image");
  } },
  "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (text: string) => text }) },
  "@/components/ui/ai-failure": aiFailure,
  "@/lib/ai/image-generation": { MAX_IMAGE_PROMPT_LENGTH },
  "@/lib/website-image": websiteImageTools,
});
const { PortalExperience } = load("components/portal-experience.tsx", {
  "@/components/portal-local-time": { PortalLocalTime },
  "next/link": { default: native("a") },
  "next/image": { default: native("img") },
  "@/components/language-switcher": { LanguageSwitcher: () => React.createElement("button", null, "Language") },
  "@/components/invoice-paper": { InvoicePaper: () => React.createElement("div", null, "Invoice paper preview") },
  "@/lib/invoices": { formatMoney },
  "@/lib/customer-portal": { shipmentLabels: { in_transit: "In transit" } },
  "@/lib/portal-design": designTools,
  "@/lib/portal-themes": themeTools,
});
const websiteElements = load("components/portal-website-elements.tsx", {
  "next/image": { default: native("img") }, "@/lib/portal-website-blocks": blockTools,
});
const editorFields = load("components/portal-editor-fields.tsx", {});
const { PortalElementTree } = load("components/portal-element-tree.tsx", { "@/lib/portal-website-blocks": blockTools });
const { PortalElementSettings } = load("components/portal-element-settings.tsx", { "@/lib/portal-website-blocks": blockTools, "@/components/portal-editor-fields": editorFields });
const { PortalSectionAppearance } = load("components/portal-section-appearance.tsx", { "@/components/portal-editor-fields": editorFields });
const { PortalSectionLibrary } = load("components/portal-section-library.tsx", { "@/lib/portal-website-design": websiteTools, "@/lib/portal-website-blocks": blockTools });
const { PortalWebsite } = load("components/portal-website.tsx", {
  "next/image": { default: native("img") },
  "@/lib/portal-design": designTools,
  "@/lib/portal-website-design": websiteTools,
  "@/lib/portal-website-blocks": blockTools,
  "@/components/portal-website-elements": websiteElements,
});

test("custom domain settings connect, show DNS records, verify HTTPS, and require disconnect confirmation", async () => {
  const calls: string[] = [];
  const notices: string[] = [];
  const copied: string[] = [];
  let removalFails = true;
  const pending: domainTools.PortalDomain = { hostname: "portal.example.com", status: "pending_dns", records: [{ type: "TXT", name: "_filazoo-portal.portal.example.com", value: "proof" }, { type: "CNAME", name: "portal.example.com", value: "tenant.vercel-dns-017.com" }], checkedAt: null, message: null };
  const { PortalDomainSettings } = load("components/portal-domain-settings.tsx", {
    "next/link": { default: native("a") }, "@/lib/portal-domains": domainTools,
    sonner: { toast: { success: (message: string) => notices.push(message) } },
    "@/components/confirm-action-dialog": { ConfirmActionDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) => open ? React.createElement("button", { onClick: onConfirm }, "Confirm disconnect") : null },
    "@/app/customer-portal/domains/actions": { updatePortalDomain: async (action: string) => { calls.push(action); if (action === "disconnect" && removalFails) return { error: "Please retry disconnecting.", domain: { ...pending, status: "disconnecting" } }; return { domain: action === "disconnect" ? null : { ...pending, status: action === "verify" ? "connected" : "pending_dns" } }; } },
  });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } });
  const click = async (text: string) => { const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === text); assert.ok(button, text); await React.act(async () => button.click()); };
  try {
    await React.act(async () => root.render(React.createElement(PortalDomainSettings, { domain: null, hostingReady: true, canWrite: true })));
    const input = host.querySelector<HTMLInputElement>("#portal-custom-domain")!;
    await React.act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, "portal.example.com"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await React.act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(calls, ["connect"]);
    assert.equal(host.querySelectorAll('[aria-label="Required custom domain DNS records"] li').length, 2);
    assert.equal(host.querySelector<HTMLDetailsElement>("details")?.open, true);
    await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Copy TXT value"]')!.click());
    assert.deepEqual(copied, ["proof"]);
    assert.equal(notices.at(-1), "Copied to clipboard.");
    assert.equal(host.textContent?.includes("Copied to clipboard."), false);
    await click("Check connection");
    assert.deepEqual(calls, ["connect", "verify"]);
    assert.equal(host.querySelector('a[href="https://portal.example.com"]')?.textContent, "View website");
    assert.equal(host.querySelector<HTMLDetailsElement>("details")?.open, false);
    await click("Disconnect domain"); assert.equal(calls.length, 2);
    await click("Confirm disconnect"); assert.deepEqual(calls, ["connect", "verify", "disconnect"]); assert.ok(host.textContent?.includes("Disconnecting")); assert.ok(host.querySelector('[role="alert"]'));
    removalFails = false;
    await click("Disconnect domain"); await click("Confirm disconnect"); assert.ok(host.querySelector("#portal-custom-domain"));

    await React.act(async () => root.render(React.createElement(PortalDomainSettings, { key: "settings", domain: { ...pending, status: "connected" }, hostingReady: true, canWrite: false, embedded: true })));
    assert.equal(host.querySelector("h1"), null);
    assert.equal(host.querySelector("h2")?.textContent, "Website domain");
    assert.equal(host.querySelector('a[href="/customer-portal"]')?.textContent, "Manage website");
    for (const name of ["Check connection", "Disconnect domain"]) {
      const action = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === name);
      assert.equal(action?.disabled, true);
    }
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    await React.act(async () => root.unmount());
    host.remove();
  }
});
async function mount(canWrite = true, options: { saveError?: string; aiRequest?: typeof fetch; draft?: designTools.PortalDesign } = {}) {
  let state: designTools.PortalDesignView = { draft: options.draft ?? designTools.defaultPortalDesign(), published: null, revision: 0, updatedAt: null, publishedAt: null };
  const calls: { publish: boolean; design: designTools.PortalDesign; revision: number }[] = [];
  const { PortalBuilder } = load("components/portal-builder.tsx", {
    "next/link": { default: native("a") },
    "@/components/portal-experience": { PortalExperience },
    "@/components/portal-website": { PortalWebsite },
    "@/components/portal-element-tree": { PortalElementTree },
    "@/components/portal-element-settings": { PortalElementSettings },
    "@/components/portal-section-appearance": { PortalSectionAppearance },
    "@/components/portal-section-library": { PortalSectionLibrary },
    "@/components/portal-ai-sidebar": portalAiSidebar,
    "@/components/portal-editor-fields": editorFields,
    "@/lib/portal-website-blocks": blockTools,
    "@/lib/portal-website-design": websiteTools,
    "@/lib/portal-preview": { portalPreviewData },
    "@/lib/portal-design": designTools,
    "@/lib/portal-themes": themeTools,
    "@/lib/ai/failure": failures,
    "@/lib/website-image": websiteImageTools,
    "@/lib/ai/website-builder-image": websiteBuilderImageTools,
    "@/lib/billing/credit-events": creditEvents,
    "@/app/customer-portal/actions": { updatePortalDesign: async (input: typeof calls[number]) => {
      calls.push(structuredClone(input));
      if (options.saveError) return { error: options.saveError };
      state = { draft: input.design, published: input.publish ? input.design : state.published, revision: input.revision + 1, updatedAt: "2026-11-16T08:00:00Z", publishedAt: input.publish ? "2026-11-16T08:00:00Z" : state.publishedAt };
      return { saved: state };
    } },
  }, options.aiRequest);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await React.act(async () => root.render(React.createElement(PortalBuilder, { initial: state, canWrite, workspaceName: "Test workspace", withAi: Boolean(options.aiRequest) })));
  const button = (label: string) => {
    const node = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label || item.getAttribute("aria-label") === label);
    assert.ok(node, label); return node;
  };
  const click = async (label: string) => { await React.act(async () => button(label).click()); };
  return { host, button, click, calls, close: async () => { await React.act(async () => root.unmount()); host.remove(); } };
}
async function addPreset(ui: Awaited<ReturnType<typeof mount>>, type: string) {
  const preset = websiteTools.websiteSectionTypes.find(item => item.value === type)!;
  await ui.click("Add section");
  await ui.click("Add " + preset.label);
}
async function editField(host: HTMLElement, selector: string | HTMLInputElement | HTMLTextAreaElement, value: string) {
  const node = typeof selector === "string" ? host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)! : selector;
  assert.ok(node, String(selector));
  const prototype = node.tagName === "TEXTAREA" ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  await React.act(async () => { Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function selectEditor(host: HTMLElement, label: string, value: string) {
  const node = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  assert.ok(node, label);
  await React.act(async () => { node.value = value; node.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function toggleSetting(host: HTMLElement, text: string) {
  const label = [...host.querySelectorAll<HTMLLabelElement>("label")].find(item => item.textContent === text)!;
  assert.ok(label, text);
  const control = host.querySelector<HTMLInputElement>(`[id="${label.htmlFor}"]`)!;
  assert.ok(control, text);
  await React.act(async () => control.click());
}

test("the image question offers upload, company storage and generation for its original target", async () => {
  const { PortalAiSidebar } = portalAiSidebar;
  const first: WebsiteAiSelection = { kind: "section", pageId: "home", sectionId: "hero" };
  const second: WebsiteAiSelection = { kind: "section", pageId: "home", sectionId: "intro" };
  const requests: { source: WebsiteAiImageSource; target: WebsiteAiSelection; placement: string }[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (selection: WebsiteAiSelection, label: string) => React.act(async () => root.render(React.createElement(PortalAiSidebar, {
    hidden: false, working: false, disabled: false, isLive: true, mention: { selection, label },
    onClearMention() {}, onPreview() {},
    onPrompt: async () => ({ message: "Where should the image come from?", imageQuestion: { selection: first, label: "Hero", placement: "background" } }),
    onImageSource: async (source: WebsiteAiImageSource, target: WebsiteAiSelection, placement: string) => {
      requests.push({ source: { ...source }, target, placement });
      return { message: "Image applied." };
    },
  })));
  const button = (label: string) => {
    const node = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label || item.getAttribute("aria-label") === label);
    assert.ok(node, label);
    return node;
  };
  const click = (label: string) => React.act(async () => button(label).click());
  const ask = async () => {
    await editField(host, "form.pb-ai-composer textarea", "Add a background image");
    await click("Send to AI developer");
    assert.match(host.textContent ?? "", /Where should the image come from/);
    assert.ok(button("Upload from computer"));
    assert.ok(button("Choose company file"));
    assert.ok(button("Generate image"));
  };
  try {
    await render(first, "Hero");
    await ask();
    await render(second, "Introduction");
    await click("Generate image");
    assert.equal(button("Generate image").disabled, true);
    assert.equal(requests.length, 0);
    await editField(host, "form.pb-ai-image-form textarea", "Spools on a workbench");
    await click("Generate image");
    assert.deepEqual(requests[0], { source: { source: "generate", prompt: "Spools on a workbench" }, target: first, placement: "background" });

    await ask();
    await click("Choose company file");
    await click("Use company image");
    assert.equal(requests[1].source.source, "library");
    assert.deepEqual(requests[1].target, first);

    await ask();
    const file = new File(["image"], "hero.png", { type: "image/png" });
    const upload = host.querySelector<HTMLInputElement>('.pb-ai-image-card input[type="file"]')!;
    Object.defineProperty(upload, "files", { configurable: true, value: [file] });
    await React.act(async () => upload.dispatchEvent(new Event("change", { bubbles: true })));
    assert.deepEqual(requests[2], { source: { source: "upload", file }, target: first, placement: "background" });
    assert.equal(host.querySelector(".pb-ai-image-card"), null);
  } finally {
    await React.act(async () => root.unmount());
    host.remove();
  }
});

async function clickElement(host: HTMLElement, section: string, id: string) {
  const button = host.querySelector<HTMLButtonElement>(`.pws-${section} [data-element-id="${id}"] > .pws-element-edit`)!;
  assert.ok(button, `${section} ${id}`);
  await React.act(async () => button.click());
}

async function clickCanvas(host: HTMLElement, selector: string) {
  const target = host.querySelector<HTMLElement>(`.pb-preview ${selector}`);
  assert.ok(target, selector);
  await React.act(async () => target.click());
}

test("a direct background request opens the chooser and applies the image to its original draft section", async () => {
  const imageUrl = "/api/customer/website-image/ae8e8849-3b64-4192-9f13-7fb5b7c48f22/b0d772ec-e268-41d9-a24c-e627573eadf4";
  const imageRequests: FormData[] = [];
  const ui = await mount(true, { aiRequest: async (url, init) => {
    assert.equal(url, "/api/customer-portal/ai/image");
    assert.ok(init?.body instanceof FormData);
    imageRequests.push(init.body);
    return Response.json({ imageUrl });
  } });
  try {
    await clickCanvas(ui.host, ".pws-hero");
    await editField(ui.host, "form.pb-ai-composer textarea", "can you add image on this bg");
    await ui.click("Send to AI developer");
    const chooser = ui.host.querySelector(".pb-ai-image-card");
    assert.match(chooser?.textContent ?? "", /Upload from computer.*Choose company file.*Generate image/);
    assert.equal(imageRequests.length, 0);
    await clickCanvas(ui.host, ".pws-links");
    await ui.click("Generate image");
    await editField(ui.host, "form.pb-ai-image-form textarea", "Filament spools on a workbench");
    await ui.click("Generate image");
    assert.equal(imageRequests[0].get("source"), "generate");
    assert.equal(imageRequests[0].get("placement"), "background");
    assert.equal(imageRequests[0].get("prompt"), "Filament spools on a workbench");
    assert.equal(ui.host.querySelector(".pws-hero .pws-section-image img")?.getAttribute("src"), imageUrl);
    assert.equal(ui.host.querySelector(".pws-links img"), null);
    assert.equal(ui.calls.length, 0);
  } finally {
    await ui.close();
  }
});

test("AI keeps the draft and shows a troubleshooting reference if a follow-up fails", async () => {
  const before = designTools.defaultPortalDesign();
  const website = websiteTools.portalWebsiteDesign(before);
  const heading = "Custom packaging for independent brands";
  const reference = "b66bc611-ba37-4df3-baae-745c7f80ca96";
  const originalHeading = website.pages[0].sections[0].title;
  const draft = {
    ...before,
    website: { ...website, pages: website.pages.map(page => page.id === "home" ? {
      ...page, sections: page.sections.map(section => section.id === "hero" ? { ...section, title: heading } : section),
    } : page) },
  };
  const requests: { prompt: string; design: designTools.PortalDesign; history: { role: string; content: string }[]; pageId: string }[] = [];
  const ui = await mount(true, { aiRequest: async (url, init) => {
    assert.equal(url, "/api/customer-portal/ai");
    requests.push(JSON.parse(String(init?.body)));
    if (requests.length > 1) return Response.json({
      error: "AI could not complete the request.",
      diagnostic: failures.createAiFailureDiagnostic("unknown", reference),
    }, { status: 502 });
    return Response.json({ design: draft, message: "I created a packaging website." });
  } });

  const previewHeading = () => ui.host.querySelector(".pb-preview h1")?.textContent;
  const composer = 'textarea[aria-label="Message the AI developer"]';
  try {
    assert.ok(ui.host.querySelector('.pb-structure [aria-labelledby="pb-ai-developer"]'));
    assert.equal(previewHeading(), originalHeading);
    await editField(ui.host, composer, "Create a packaging website.");
    await ui.click("Send to AI developer");
    assert.equal(requests[0].pageId, "home");
    assert.equal(requests[0].prompt, "Create a packaging website.");
    assert.equal(previewHeading(), heading);
    assert.equal(ui.calls.length, 0);

    await ui.click("Undo edit");
    assert.equal(previewHeading(), originalHeading);
    await ui.click("Redo edit");
    assert.equal(previewHeading(), heading);
    await editField(ui.host, composer, "Make the heading shorter.");
    await ui.click("Send to AI developer");
    assert.equal(requests[1].design.website?.pages[0].sections[0].title, heading);
    assert.equal(requests[1].history.at(-1)?.content, "I created a packaging website.");
    assert.match(ui.host.querySelector('.pb-ai-thread [role="alert"]')?.textContent ?? "", /AI could not complete the request/);
    assert.ok(ui.host.querySelector(".pb-ai-thread details")?.textContent?.includes(reference));
    assert.equal(ui.host.querySelector<HTMLTextAreaElement>(composer)?.value, "Make the heading shorter.");
    await ui.click("Save");
    assert.equal(ui.calls[0].publish, false);
    assert.equal(ui.calls[0].design.website?.pages[0].sections[0].title, heading);
  } finally { await ui.close(); }
});

test("the AI composer scopes requests to the selected section or nested component until the tag is removed", async () => {
  const requests: { design: designTools.PortalDesign; prompt: string; selection?: WebsiteAiSelection }[] = [];
  const ui = await mount(true, { aiRequest: async (_url, init) => {
    const input = JSON.parse(String(init?.body)) as typeof requests[number];
    requests.push(input);
    const patch = input.selection?.kind === "section" ? { title: "Built for independent businesses" }
      : input.selection?.kind === "block" ? { remove: true } : undefined;
    return Response.json(applyWebsiteBuilderResult(JSON.stringify({ message: "Updated the draft.", patch }), input.design, false, input.selection));
  } });
  const composer = 'textarea[aria-label="Message the AI developer"]';
  const tag = () => ui.host.querySelector(".pb-ai-mention > span")?.textContent;
  const originalHeadline = ui.host.querySelector(".pb-preview h1")?.textContent;
  try {
    assert.equal(tag(), undefined);
    assert.equal(ui.host.querySelector(".pb-preview [data-selected=true]"), null);
    await clickCanvas(ui.host, ".pws-hero");
    assert.equal(tag(), `@${originalHeadline}`);
    await editField(ui.host, composer, "Use a more specific headline.");
    await ui.click("Send to AI developer");
    assert.deepEqual(requests[0].selection, { kind: "section", pageId: "home", sectionId: "hero" });
    assert.equal(ui.host.querySelector(".pb-preview h1")?.textContent, "Built for independent businesses");
    assert.equal(tag(), "@Built for independent businesses");
    assert.ok(ui.host.querySelector('.pws-hero[data-selected=true]'));
    assert.ok(ui.host.querySelector(".pb-ai-turn-target")?.textContent?.startsWith("@Welcome"));

    await clickCanvas(ui.host, ".pws-hero .pws-button");
    assert.equal(tag(), "@Button");
    assert.ok(ui.host.querySelector('.pws-hero [data-element-id="button"][data-selected=true]'));
    await clickCanvas(ui.host, ".pws-links h2");
    assert.equal(tag(), "@Heading");
    assert.ok(ui.host.querySelector('.pws-links [data-element-id="heading"][data-selected=true]'));
    assert.equal(ui.host.querySelector('.pws-hero [data-element-id="button"][data-selected=true]'), null);
    await clickCanvas(ui.host, '.pws-links [data-element-id="page-about-heading"] h3');
    assert.equal(tag(), "@Heading");
    assert.ok(ui.host.querySelector('[data-element-id="page-about-heading"][data-selected=true]'));
    await editField(ui.host, composer, "Remove this heading.");
    await ui.click("Send to AI developer");
    assert.deepEqual(requests[1].selection, { kind: "block", pageId: "home", sectionId: "explore", blockId: "page-about-heading" });
    assert.equal(ui.host.querySelector('[data-element-id="page-about-heading"]'), null);
    assert.ok(ui.host.querySelector('[data-element-id="page-about-button"]'));

    await editField(ui.host, composer, "Refresh the whole website.");
    assert.equal(ui.button("Send to AI developer").disabled, true);
    assert.ok(ui.host.querySelector("#pb-ai-scope-status"));
    await ui.click("Remove selected website target");
    assert.equal(tag(), undefined);
    assert.equal(ui.host.querySelector<HTMLTextAreaElement>(composer)?.value, "Refresh the whole website.");
    await ui.click("Send to AI developer");
    assert.equal(requests[2].selection, undefined);

    await ui.click("Edit Header section");
    assert.equal(tag(), "@Header");
    await ui.click("Interact with preview");
    await clickCanvas(ui.host, ".pws-hero .pws-button");
    assert.equal(ui.host.querySelector<HTMLSelectElement>('select[aria-label="Select portal page"]')?.value, "website/pages/contact");
    assert.equal(tag(), undefined);
  } finally { await ui.close(); }
});

test("preview pointer gestures select exactly once after a click", async () => {
  const selected: { id: string; path?: number[] }[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await React.act(async () => root.render(React.createElement(PortalWebsite, {
      design: designTools.defaultPortalDesign(), preview: true,
      onSectionSelect: (id: string) => selected.push({ id }),
      onElementSelect: (id: string, path: number[]) => selected.push({ id, path: [...path] }),
    })));
    const button = host.querySelector<HTMLElement>(".pws-hero .pws-button");
    assert.ok(button);
    await React.act(async () => {
      button.dispatchEvent(new dom.window.PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      button.dispatchEvent(new dom.window.PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
    });
    assert.deepEqual(selected, []);

    await React.act(async () => {
      button.dispatchEvent(new dom.window.PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      button.dispatchEvent(new dom.window.PointerEvent("pointerup", { bubbles: true, pointerType: "mouse" }));
      button.click();
    });
    assert.equal(selected.length, 1);
    assert.equal(selected[0].id, "hero");
    assert.ok(selected[0].path?.length);

    const emptyButtonRow = button.closest<HTMLElement>('[data-element-id="button"]');
    assert.ok(emptyButtonRow);
    await React.act(async () => emptyButtonRow.click());
    assert.deepEqual(selected.slice(1), [{ id: "hero" }]);

    const sectionHandle = host.querySelector<HTMLButtonElement>(".pws-links .pws-edit-handle");
    assert.ok(sectionHandle);
    await React.act(async () => sectionHandle.click());
    assert.deepEqual(selected.slice(2), [{ id: "explore" }]);
  } finally { await React.act(async () => root.unmount()); host.remove(); }
});

test("sidebar expansion, nested actions and the section picker preserve selection and draft content", async () => {
  const ui = await mount();
  try {
    assert.equal(ui.host.querySelector('.pb-global-elements'), null);
    assert.equal(ui.host.querySelector('.pb-section-nested'), null);
    await ui.click("Expand Header elements");
    await ui.click("Logo & brand");
    await ui.click("Collapse Header elements");
    assert.equal(ui.host.querySelector('.pb-global-elements'), null);
    assert.equal(ui.button("Save").disabled, false); // The initial unsaved theme can be saved.
    await ui.click("Expand Explore our business elements");
    const group = [...ui.host.querySelectorAll<HTMLButtonElement>('.pb-section-nested .pb-element-select')].find(button => button.textContent === "Page cards")!;
    assert.ok(group);
    await React.act(async () => group.click());
    const expander = ui.button("Collapse Page cards elements");
    await ui.click("Hide Page cards element");
    assert.equal(expander.getAttribute("aria-expanded"), "true");
    await ui.click("Undo edit");
    await ui.click("Add section");
    await editField(ui.host, '[aria-label="Search sections"]', "spacer");
    await ui.click("Add Spacer");
    assert.equal(ui.host.querySelector('.pb-section-picker'), null);
    assert.ok(ui.host.querySelector('.pws-spacer'));
    await ui.click("Save");
    assert.equal(ui.calls[0].design.website!.pages[0].sections.length, 4);
  } finally { await ui.close(); }
});

test("sidebar delete and visibility actions update the preview, support undo and persist", async () => {
  const ui = await mount();
  try {
    for (const actions of ui.host.querySelectorAll('.pb-section-actions')) assert.equal(actions.querySelectorAll('button').length, 2);
    await ui.click("Hide Explore our business");
    assert.equal(ui.host.querySelector('.pws-links'), null);
    await ui.click("Show Explore our business");
    assert.ok(ui.host.querySelector('.pws-links'));
    await ui.click("Delete Explore our business section");
    assert.equal(ui.host.querySelector('.pws-links'), null);
    assert.equal(ui.host.querySelector('.pb-section-button.is-selected')?.textContent, "Welcome to Filazoo");
    await ui.click("Undo edit");
    assert.ok(ui.host.querySelector('.pws-links'));

    await clickElement(ui.host, "hero", "heading");
    for (const actions of ui.host.querySelectorAll('.pb-element-row-actions')) assert.equal(actions.querySelectorAll('button').length, 2);
    await ui.click("Hide Heading element");
    assert.equal(ui.host.querySelector('.pws-hero h1'), null);
    await ui.click("Show Heading element");
    assert.ok(ui.host.querySelector('.pws-hero h1'));
    await ui.click("Delete Heading element");
    assert.equal(ui.host.querySelector('.pws-hero h1'), null);
    assert.equal(ui.host.querySelector('[aria-label="Element text"]'), null);
    await ui.click("Undo edit");
    assert.ok(ui.host.querySelector('.pws-hero h1'));
    await ui.click("Delete Heading element");
    await ui.click("Delete Explore our business section");
    await ui.click("Save");
    const sections = ui.calls[0].design.website!.pages[0].sections;
    assert.equal(sections.some(section => section.id === "explore"), false);
    assert.equal(sections.find(section => section.id === "hero")!.blocks!.some(element => element.id === "heading"), false);
  } finally { await ui.close(); }
});

test("individual heading edits, typography, section duplication and undo/redo persist independently", async () => {
  const ui = await mount();
  try {
    await clickElement(ui.host, "hero", "heading");
    await editField(ui.host, '[aria-label="Element text"]', "Materials for your business");
    await editField(ui.host, '[aria-label="Font size value"]', "44");
    await editField(ui.host, '[aria-label="Text color hex"]', "#123456");
    assert.equal(ui.host.querySelector(".pws-hero h1")?.textContent, "Materials for your business");
    assert.equal(ui.host.querySelector<HTMLElement>('.pws-hero [data-element-id="heading"]')?.style.fontSize, "44px");
    await ui.click("Back to section");
    await ui.click("Duplicate section");
    assert.equal(ui.host.querySelectorAll(".pws-hero").length, 2);
    await ui.click("Undo edit"); assert.equal(ui.host.querySelectorAll(".pws-hero").length, 1);
    await ui.click("Redo edit"); assert.equal(ui.host.querySelectorAll(".pws-hero").length, 2);
    await ui.click("Undo edit");
    await ui.click("Save");
    const section = ui.calls[0].design.website!.pages[0].sections[0];
    assert.equal(section.blocks?.find(item => item.id === "heading")?.text, "Materials for your business");
    assert.equal(section.blocks?.find(item => item.id === "heading")?.style?.fontSize, 44);
    assert.equal(section.blocks?.find(item => item.id === "heading")?.style?.color, "#123456");
    assert.equal(section.title, "Materials for your business");
    assert.equal(ui.button("Undo edit").disabled, true);
  } finally { await ui.close(); }
});

test("nested groups and their child headings can be added, duplicated and hidden without touching siblings", async () => {
  const ui = await mount();
  try {
    await ui.click("Explore our business");
    await clickElement(ui.host, "links", "page-links");
    await selectEditor(ui.host, "Nested element type", "group");
    await ui.click("Add nested element");
    await selectEditor(ui.host, "Nested element type", "heading");
    await ui.click("Add nested element");
    await editField(ui.host, '[aria-label="Element text"]', "Nested business heading");
    assert.ok(ui.host.querySelector(".pws-links")?.textContent?.includes("Nested business heading"));
    await ui.click("Duplicate element");
    await editField(ui.host, '[aria-label="Element text"]', "Hidden nested heading");
    await toggleSetting(ui.host, "Visible element");
    assert.equal(ui.host.querySelector(".pws-links")?.textContent?.includes("Hidden nested heading"), false);
    assert.ok(ui.host.querySelector(".pws-links")?.textContent?.includes("Nested business heading"));
    assert.ok(ui.host.querySelector(".pws-links")?.textContent?.includes("About us"));
    await ui.click("Save");
    const design = ui.calls[0].design;
    assert.equal(designTools.portalDesignSchema.safeParse(design).success, true);
    assert.ok(JSON.stringify(design).includes("Hidden nested heading"));
    assert.equal(JSON.stringify(websiteTools.publicWebsiteDesign(design)).includes("Hidden nested heading"), false);
  } finally { await ui.close(); }
});

test("section library, FAQ content and slideshow elements update the live preview", async () => {
  const ui = await mount();
  try {
    await ui.click("Add section");
    await editField(ui.host, '[aria-label="Search sections"]', "FAQ");
    assert.equal(ui.host.querySelectorAll(".pb-library-options > button").length, 1);
    await ui.click("Add FAQ / accordion");
    assert.equal(ui.host.querySelectorAll(".pws-faq-item").length, 3);
    await clickElement(ui.host, "faq", "question-1");
    await editField(ui.host, '[aria-label="Element name"]', "What is the minimum order?");
    await editField(ui.host, '[aria-label="Element text"]', "Contact **our team** for details.");
    assert.ok(ui.host.querySelector(".pws-faq-item summary")?.textContent?.includes("What is the minimum order?"));
    assert.equal(ui.host.querySelector(".pws-faq-item strong")?.textContent, "our team");
    await ui.click("Add section");
    await editField(ui.host, '[aria-label="Search sections"]', "Slideshow");
    await ui.click("Add Slideshow");
    assert.equal(ui.host.querySelectorAll('[aria-roledescription="slide"]').length, 2);
    await ui.click("Next slide");
    const slides = [...ui.host.querySelectorAll<HTMLElement>('[aria-roledescription="slide"]')];
    assert.equal(slides[0].hidden, true); assert.equal(slides[1].hidden, false);
    await selectEditor(ui.host, "Nested element type", "heading");
    await ui.click("Add nested element");
    await editField(ui.host, '[aria-label="Element text"]', "Second slide headline");
    assert.ok(slides[1].textContent?.includes("Second slide headline"));
    await ui.click("Save");
    assert.equal(designTools.portalDesignSchema.safeParse(ui.calls[0].design).success, true);
  } finally { await ui.close(); }
});

test("product card media, safe button links and colors are retained by the published renderer", async () => {
  const ui = await mount();
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  try {
    await addPreset(ui, "products");
    await clickElement(ui.host, "products", "card-1-image");
    await editField(ui.host, '[aria-label="Element image URL"]', "https://cdn.example.com/product.png");
    await editField(ui.host, '[aria-label="Image alternative text"]', "Filament spool");
    await selectEditor(ui.host, "Image shape", "natural");
    assert.ok(ui.host.querySelector('.pws-products img[alt="Filament spool"]'));
    await clickElement(ui.host, "products", "card-1-button");
    await editField(ui.host, '[aria-label="Element text"]', "Request a quote");
    await editField(ui.host, '[aria-label="Element link"]', "https://example.com/quote");
    await selectEditor(ui.host, "Element button style", "outline");
    await editField(ui.host, '[aria-label="Background color hex"]', "#123456");
    await editField(ui.host, '[aria-label="Text color hex"]', "#ffffff");
    await toggleSetting(ui.host, "Open in a new tab");
    await ui.click("Save");
    const design = ui.calls[0].design;
    await React.act(async () => root.render(React.createElement(PortalWebsite, { design: websiteTools.publicWebsiteDesign(design) })));
    const link = host.querySelector<HTMLAnchorElement>('.pws-products a[href="https://example.com/quote"]')!;
    assert.equal(link.textContent, "Request a quote");
    assert.equal(link.target, "_blank"); assert.equal(link.rel, "noopener noreferrer");
    assert.equal(link.style.backgroundColor, "rgb(18, 52, 86)"); assert.equal(link.style.color, "rgb(255, 255, 255)");
    assert.ok(host.querySelector('img[alt="Filament spool"]'));
    assert.equal(host.querySelector(".pws-element-edit"), null);
  } finally { await ui.close(); await React.act(async () => root.unmount()); host.remove(); }
});

test("header branding, account link, navigation and footer elements can be changed independently", async () => {
  const ui = await mount();
  try {
    await ui.click("Expand Header elements");
    await ui.click("Logo & brand");
    await toggleSetting(ui.host, "Show brand name");
    assert.equal(ui.host.querySelector(".pws-header strong"), null);
    await toggleSetting(ui.host, "Show brand name");
    await editField(ui.host, '.pb-panel input[type="url"]', "https://cdn.example.com/logo.png");
    assert.ok(ui.host.querySelector('.pws-header img[alt="Filazoo"]'));
    const accountLabel = [...ui.host.querySelectorAll<HTMLLabelElement>(".pb-panel label")].find(label => label.textContent === "Customer account label")!;
    await editField(ui.host, accountLabel.querySelector<HTMLInputElement>("input")!, "My account");
    assert.equal(ui.host.querySelector(".pws-account span")?.textContent, "My account");
    await ui.click("Add menu link");
    await editField(ui.host, '[aria-label="Menu link 4 label"]', "Support");
    await editField(ui.host, '[aria-label="Menu link 4 destination"]', "https://support.example.com");
    assert.ok(ui.host.querySelector('.pws-header nav a[href="https://support.example.com"]'));
    const menu = ui.host.querySelectorAll(".pb-menu-item")[3];
    const hide = [...menu.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Hide link")!;
    await React.act(async () => hide.click());
    assert.equal(ui.host.querySelector('.pws-header nav a[href="https://support.example.com"]'), null);
    await ui.click("Footer");
    await toggleSetting(ui.host, "Footer navigation");
    assert.ok(ui.host.querySelector('.pws-footer nav[aria-label="Footer navigation"]'));
    await toggleSetting(ui.host, "Footer brand name");
    assert.equal(ui.host.querySelector(".pws-footer > strong"), null);
    await ui.click("Save");
    const design = ui.calls[0].design;
    assert.equal(design.website?.header?.accountLabel, "My account");
    assert.equal(design.website?.footer?.showNavigation, true);
    assert.equal(designTools.portalDesignSchema.safeParse(design).success, true);
    assert.equal(JSON.stringify(websiteTools.publicWebsiteDesign(design)).includes("support.example.com"), false);
  } finally { await ui.close(); }
});

test("builder previews styles and devices and saves a draft separately from publishing", async () => {
  const ui = await mount();
  try {
    const inspector = ui.host.querySelector<HTMLSelectElement>('[aria-label="Editor settings"]')!;
    await React.act(async () => { inspector.value = "theme"; inspector.dispatchEvent(new Event("change", { bubbles: true })); });
    const style = [...ui.host.querySelectorAll<HTMLSelectElement>("select")].find(select => [...select.options].some(option => option.value === "soft"))!;
    await React.act(async () => { style.value = "soft"; style.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(ui.host.querySelector(".portal-website")?.getAttribute("data-theme"), "soft");
    await ui.click("Mobile preview");
    assert.ok(ui.host.querySelector(".pb-device-mobile"));
    await ui.click("Save");
    assert.equal(ui.calls.length, 1); assert.equal(ui.calls[0].publish, false); assert.equal(ui.calls[0].design.theme, "soft");
    assert.equal(ui.button("Save").textContent?.trim(), "Saved");
    assert.equal(ui.host.querySelector('.pb-toolbar-commands .sr-only[role="status"]')?.textContent, "Theme saved.");
    await ui.click("Publish");
    assert.equal(ui.calls.length, 1);
    await ui.click("Publish theme");
    assert.equal(ui.calls.length, 2); assert.equal(ui.calls[1].publish, true); assert.equal(ui.calls[1].revision, 1);
    assert.equal(ui.button("Publish").disabled, true);
    assert.equal(ui.button("Publish").textContent?.trim(), "Published");
    assert.equal(ui.host.querySelector('.pb-toolbar-commands .sr-only[role="status"]')?.textContent, "Theme published.");
    assert.equal(ui.host.querySelector(".pb-feedback"), null);
  } finally { await ui.close(); }
});

test("page dropdown, visibility, custom pages and messaging permissions update the actual customer app", async () => {
  const ui = await mount();
  try {
    const pagePicker = ui.host.querySelector<HTMLSelectElement>('[aria-label="Select portal page"]')!;
    await React.act(async () => { pagePicker.value = "billing"; pagePicker.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.ok(ui.host.querySelector(".cpa-invoice-balance"));
    assert.equal(ui.host.querySelector(".cpa-metrics"), null);
    const invoiceToggle = ui.host.querySelector<HTMLInputElement>("#pb-page-visible")!;
    await React.act(async () => invoiceToggle.click());
    assert.equal(ui.host.querySelector(".cpa-invoice-balance"), null);
    assert.ok(ui.host.querySelector(".cpa-unavailable"));
    const settings = ui.host.querySelector<HTMLSelectElement>('[aria-label="Editor settings"]')!;
    await React.act(async () => { settings.value = "pages"; settings.dispatchEvent(new Event("change", { bubbles: true })); });
    await ui.click("Add account page");
    assert.ok(ui.host.querySelector(".cpa-content-page"));
    await ui.click("Remove this page");
    assert.equal(ui.host.querySelector(".cpa-content-page"), null);
    await React.act(async () => { pagePicker.value = "messages"; pagePicker.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.ok(ui.host.querySelector(".cpa-chat"));
    const inspector = ui.host.querySelector<HTMLSelectElement>('[aria-label="Editor settings"]')!;
    await React.act(async () => { inspector.value = "features"; inspector.dispatchEvent(new Event("change", { bubbles: true })); });
    const messageToggle = ui.host.querySelector<HTMLInputElement>("#pb-feature-sendMessages")!;
    await React.act(async () => messageToggle.click());
    assert.equal(ui.host.querySelector(".cpa-demo-composer"), null);
    assert.ok(ui.host.querySelector(".portal-conversation")?.textContent?.includes("Hi Alex!"));
    await ui.click("Save");
    assert.equal(ui.calls[0].design.features.sendMessages, false);
    assert.equal(ui.calls[0].design.sections.find(s => s.type === "invoice")?.enabled, false);
  } finally { await ui.close(); }
});

test("read-only workspace members can inspect the preview without editing or publishing", async () => {
  const ui = await mount(false);
  try {
    assert.equal(ui.button("Save").disabled, true);
    assert.equal(ui.button("Publish").disabled, true);
    assert.equal(ui.host.querySelector('.pb-theme-title [title="Preview access. A workspace admin can edit and publish themes."]')?.textContent, "Read-only access");
    assert.equal(ui.host.querySelector("fieldset")?.disabled, true);
    for (const button of ui.host.querySelectorAll<HTMLButtonElement>('.pb-section-actions button')) assert.equal(button.disabled, true);
    await ui.click("Expand Welcome to Filazoo elements");
    for (const button of ui.host.querySelectorAll<HTMLButtonElement>('.pb-element-row-actions button')) assert.equal(button.disabled, true);
    await ui.click("Mobile preview"); assert.ok(ui.host.querySelector(".pb-device-mobile"));
    assert.equal(ui.calls.length, 0);
  } finally { await ui.close(); }
});

test("website is the starting page and its sections, account pages and saved content stay separate", async () => {
  const ui = await mount();
  const choose = async (label: string, value: string) => {
    const select = ui.host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    await React.act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  const input = async (selector: string, value: string) => {
    const node = ui.host.querySelector<HTMLInputElement>(selector)!;
    await React.act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  try {
    assert.ok(ui.host.querySelector(".portal-website .pws-hero"));
    assert.equal(ui.host.querySelector(".cpa-sidebar"), null);
    const picker = ui.host.querySelector<HTMLSelectElement>('select[aria-label="Select portal page"]')!;
    assert.equal(picker.value, "website/home");
    for (const id of ["website/home", "website/pages/about", "website/pages/contact", "home", "orders", "billing", "messages"]) assert.ok([...picker.options].some(option => option.value === id), id);
    assert.ok(ui.host.querySelector('[aria-label="Portal structure"]')?.textContent?.includes("Template"));
    assert.equal(ui.host.querySelector('[aria-label="Portal structure"]')?.textContent?.includes("Orders"), false);
    await input('[aria-label="Section heading"]', "Made for your next project");
    assert.equal(ui.host.querySelector(".pws-hero h1")?.textContent, "Made for your next project");
    await ui.click("Hide Made for your next project");
    assert.equal(ui.host.querySelector(".pws-hero"), null);
    await ui.click("Show Made for your next project");
    await addPreset(ui, "image");
    assert.ok(ui.host.querySelector(".pws-image"));
    await ui.click("Remove section");
    assert.equal(ui.host.querySelector(".pws-image"), null);
    await ui.click("Page settings");
    await ui.click("Manage website pages");
    await ui.click("Add website page");
    assert.equal(picker.options.length, 8);
    assert.ok(ui.host.querySelector(".portal-website .pws-text"));
    await ui.click("Remove this page");
    assert.equal(picker.value, "website/home");
    await choose("Select portal page", "home");
    assert.ok(ui.host.querySelector(".cpa-sidebar"));
    assert.ok(ui.host.querySelector(".cpa-metrics"));
    assert.equal(ui.host.querySelector(".portal-website"), null);
    await ui.click("Back to website");
    assert.equal(picker.value, "website/home");
    await ui.click("Save");
    assert.equal(ui.calls[0].design.website?.pages[0].sections[0].title, "Made for your next project");
    assert.equal(ui.calls[0].design.heading, "");
    assert.equal(ui.calls[0].design.sections.length, 4);
  } finally { await ui.close(); }
});

test("compact editor views switch between sections, preview and settings without losing the selected page", async () => {
  const previous = dom.window.matchMedia;
  Object.defineProperty(dom.window, "matchMedia", { configurable: true, value: () => ({ matches: true }) });
  const ui = await mount();
  const view = () => ui.host.querySelector(".pb-workbench")?.getAttribute("data-mobile-panel");
  try {
    assert.equal(view(), "preview");
    await ui.click("Sections");
    assert.equal(view(), "sections");
    await ui.click("Header");
    assert.equal(view(), "settings");
    await ui.click("Close editor settings");
    assert.equal(view(), "preview");
    await ui.click("Settings");
    assert.ok(ui.host.querySelector('[aria-label="Theme editor settings"]'));
    assert.equal(view(), "settings");
    await ui.click("Preview");
    await ui.click("Sections");
    assert.equal(view(), "sections");
    await ui.click("Theme settings");
    assert.equal(view(), "settings");
    assert.equal(ui.host.querySelector<HTMLSelectElement>('select[aria-label="Editor settings"]')?.value, "theme");
    assert.equal(ui.host.querySelector<HTMLSelectElement>('select[aria-label="Select portal page"]')?.value, "website/home");
    assert.equal(ui.calls.length, 0);
  } finally {
    await ui.close();
    Object.defineProperty(dom.window, "matchMedia", { configurable: true, value: previous });
  }
});

test("customer app uses separate page links, sidebar navigation, and mobile navigation instead of section tabs", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const design = designTools.defaultPortalDesign();
  try {
    await React.act(async () => root.render(React.createElement(PortalExperience, { data: portalPreviewData(design), invoiceId: "customer-id", page: "home" })));
    assert.ok(host.querySelector('.cpa-sidebar a[href="/customer/invoices/customer-id/orders"]'));
    assert.ok(host.querySelector('.cpa-mobile-nav a[href="/customer/invoices/customer-id/messages"]'));
    assert.equal(host.querySelector('[role="tablist"]'), null);
    assert.equal(host.querySelector(".cpa-chat"), null);
    await React.act(async () => root.render(React.createElement(PortalExperience, { data: portalPreviewData(design), invoiceId: "customer-id", page: "orders" })));
    assert.ok(host.querySelector(".cpa-order-steps"));
    assert.ok(host.textContent?.includes("DEMO-2048"));
    assert.equal(host.querySelector(".cpa-metrics"), null);
    assert.equal(host.querySelector(".cpa-chat"), null);
    assert.ok(host.querySelector('.cpa-sidebar a[aria-current="page"][href$="/orders"]'));
  } finally { await React.act(async () => root.unmount()); host.remove(); }
});

test("theme library separates the live theme, saved drafts and templates and persists additions before editing", async () => {
  let state: designTools.PortalDesignView = { draft: designTools.defaultPortalDesign(), published: null, revision: 0, updatedAt: null, publishedAt: null };
  const adds: string[] = [];
  const publishes: string[] = [];
  const changes: string[] = [];
  const notices: string[] = [];
  const errors: { message: string; action?: { label: string; onClick: () => void } }[] = [];
  let failChange = false;
  let addError = "";
  let refreshes = 0;
  const { PortalThemeArtwork } = load("components/portal-theme-artwork.tsx", { "@/lib/portal-design": designTools, "@/lib/portal-design-defaults": designTools, "@/lib/portal-website-design": websiteTools, "@/lib/portal-website-blocks": blockTools });
  const dialogParts = { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? React.createElement("div", null, children) : null,
    DialogContent: native("div"), DialogHeader: native("header"), DialogFooter: native("footer"), DialogTitle: native("h2"), DialogDescription: native("p") };
  const { PortalThemePreview } = load("components/portal-theme-preview.tsx", {
    "next/dynamic": { default: () => PortalExperience }, "@/components/ui/dialog": dialogParts,
    "@/components/portal-website": { PortalWebsite }, "@/lib/portal-preview": { portalPreviewData }, "@/lib/portal-themes": themeTools, "@/lib/portal-website-design": websiteTools,
  });
  const { PortalLibraryDialog } = load("components/portal-library-dialog.tsx", { "@/components/ui/dialog": dialogParts });
  const menuParts = {
    DropdownMenu: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) => {
      const items = React.Children.toArray(children);
      return React.createElement("div", null, React.cloneElement(items[0] as React.ReactElement<{ onClick: () => void }>, { onClick: () => onOpenChange(!open) }), open ? items.slice(1) : null);
    },
    DropdownMenuTrigger: native("button"), DropdownMenuContent: native("div"), DropdownMenuItem: native("button"), DropdownMenuSeparator: native("hr"),
  };
  const { PortalThemeMenu } = load("components/portal-theme-menu.tsx", { "@/components/ui/dropdown-menu": menuParts });
  const pageHeader = load("components/page-header.tsx", {});
  const { PageHeader, PageHeaderProvider } = pageHeader;
  const { PortalThemeLibrary } = load("components/portal-theme-library.tsx", {
    "next/image": { default: native("img") },
    "next/link": { default: native("a") }, "next/navigation": { useRouter: () => ({ refresh() { refreshes++; } }) }, "next/dynamic": { default: (loader: () => unknown) => loader.toString().includes("portal-website") ? PortalWebsite : loader.toString().includes("portal-library-dialog") ? PortalLibraryDialog : loader.toString().includes("portal-theme-menu") ? PortalThemeMenu : PortalThemePreview }, "@/components/ui/dialog": dialogParts,
    sonner: { toast: { success: (message: string) => notices.push(message), error: (message: string, options?: { action?: { label: string; onClick: () => void } }) => errors.push({ message, action: options?.action }) } },
    "@/components/ui/dropdown-menu": { DropdownMenu: native("div"), DropdownMenuTrigger: native("button"), DropdownMenuContent: native("div"), DropdownMenuItem: native("button"), DropdownMenuSeparator: native("hr") },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (value: string) => value }) },
    "@/components/page-header": pageHeader,
    "@/components/website-performance-strip": websitePerformanceStrip,
    "@/components/portal-local-time": { PortalLocalTime },
    "@/components/ui/grain-backdrop": { GrainBackdrop: () => null },
    "@/components/portal-theme-artwork": { PortalThemeArtwork }, "@/components/portal-experience": { PortalExperience },
    "@/components/portal-website": { PortalWebsite },
    "@/lib/portal-design": designTools, "@/lib/portal-themes": themeTools, "@/lib/portal-theme-model": themeTools, "@/lib/portal-domains": domainTools, "@/lib/portal-domain-status": { portalDomainLabels: domainTools.portalDomainLabels }, "@/lib/portal-preview": { portalPreviewData },
    "@/app/customer-portal/actions": {
      createPortalTheme: async ({ templateId }: { templateId: string }) => {
        if (addError) return { error: addError };
        adds.push(templateId); const id = `saved-${templateId}`;
        const theme = { id, name: themeTools.portalTemplates.find(item => item.id === templateId)!.name, design: themeTools.createPortalTemplate(templateId), updatedAt: null };
        state = { ...state, revision: state.revision + 1, themes: [...themeTools.portalLibraryThemes(state), theme] };
        return { saved: state, themeId: id };
      },
      publishPortalTheme: async ({ themeId }: { themeId: string }) => {
        publishes.push(themeId); const theme = state.themes!.find(item => item.id === themeId)!;
        state = { ...state, revision: state.revision + 1, published: theme.design, liveThemeId: themeId, publishedAt: "2026-11-16T10:00:00Z", updatedAt: "2026-11-17T10:00:00Z" };
        return { saved: state };
      },
      changePortalTheme: async ({ action, themeId, name }: { action: string; themeId: string; name?: string }) => {
        if (failChange) return { error: "Unable to save. Please retry." };
        changes.push(action);
        state = { ...state, revision: state.revision + 1, themes: state.themes!.filter(item => action !== "remove" || item.id !== themeId).map(item => item.id !== themeId ? item : action === "rename" ? { ...item, name: name! } : { ...item, design: state.published! }) };
        return { saved: state };
      },
    },
  });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const publicPath = "/website/11111111-1111-4111-8111-111111111111";
  const WebsiteIcon = native("svg");
  const renderLibrary = (canWrite: boolean, publicWebsitePath?: string, performance?: WebsitePerformanceSummary | null) => React.act(async () => {
    root.render(React.createElement(PageHeaderProvider, null,
      React.createElement(PageHeader, { title: "Website", icon: WebsiteIcon }),
      React.createElement(PortalThemeLibrary, { initial: state, canWrite, publicWebsitePath, performance, workspaceName: "Test brand" }),
    ));
  });
  try {
    await renderLibrary(true, publicPath);
    const header = host.querySelector(".workspace-page-header")!;
    assert.equal(header.querySelector("h1")?.textContent, "Website");
    assert.equal(host.querySelectorAll("h1").length, 1);
    assert.ok(header.querySelector('[data-page-actions] a[href="/customer-portal/domains"]'));
    assert.ok(host.querySelector(".ptl-unpublished"));
    assert.equal(host.querySelector(".ptl-live-card"), null);
    assert.equal(host.querySelectorAll(".ptl-template-card").length, 0);
    assert.equal(host.querySelector(".portal-builder"), null);
    const click = async (label: string, scope: ParentNode = host) => { const button = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === label || item.getAttribute("aria-label") === label); assert.ok(button, label); await React.act(async () => button.click()); };
    assert.ok(host.querySelector('.ptl-builder-intro img[src="/ai-partners/website-builder.webp"]'));
    assert.equal(host.querySelector(".ptl-builder-copy > span")?.textContent, "AI Developer");
    assert.equal(host.querySelector("#ptl-builder-heading")?.textContent, "Hi, I’m Theo!");
    const aiEditorLink = () => host.querySelector('.ptl-builder-intro a[href="/customer-portal/ai"]');
    assert.equal(aiEditorLink()?.textContent, "Create with AI");
    await click("Add theme", header);
    assert.equal(host.querySelectorAll(".ptl-template-card").length, 6);
    const studio = [...host.querySelectorAll(".ptl-template-card")].find(card => card.textContent?.includes("Studio"))!;
    await React.act(async () => studio.querySelector<HTMLButtonElement>(".ptl-template-actions button:last-child")!.click());
    assert.deepEqual(adds, ["studio"]);
    assert.equal(notices.at(-1), "Studio added as a draft.");
    assert.equal(aiEditorLink()?.textContent, "Create with AI");
    const row = [...host.querySelectorAll("ul.ptl-draft-list > li.ptl-draft-row")].find(item => item.querySelector("h3")?.textContent === "Studio")!;
    assert.ok(row);
    assert.equal(row.querySelector('a[href="/customer-portal/themes/saved-studio"]')?.textContent, "Edit theme");
    assert.equal(row.querySelector(".ptl-draft-meta")?.textContent, "Ready to customize");
    await click("Preview Studio", row);
    assert.equal(host.querySelector(".ptl-preview-heading h2")?.textContent, "Studio");
    await click("Close preview");
    await click("Publish Studio", row);
    assert.deepEqual(publishes, []);
    await click("Publish theme");
    assert.deepEqual(publishes, ["saved-studio"]);
    assert.equal(notices.at(-1), "Studio is now published.");
    assert.equal(aiEditorLink()?.textContent, "Change with AI");
    assert.equal(host.querySelector(".ptl-live-details h3")?.textContent, "Studio");
    assert.equal(host.querySelector(".ptl-live-details time")?.getAttribute("datetime"), state.publishedAt);
    assert.equal(host.querySelector('.ptl-live-actions a[href="/customer-portal/themes/saved-studio"]')?.textContent, "Edit theme");
    const previews = [...host.querySelectorAll<HTMLElement>('.ptl-live-site[inert][aria-hidden="true"]')];
    assert.deepEqual(previews.map(site => site.style.width), ["1120px", "390px"]);
    assert.ok(previews.every(site => site.querySelector(".portal-website") && !site.querySelector("#website-content")));
    const localizer = createUiLocalizer(translateUiText);
    const stopLocalization = localizer.observe(document, "zh-CN");
    try {
      assert.equal(header.querySelector("h1")?.textContent, translateUiText("Website", "zh-CN"));
      for (const site of previews) {
        assert.equal(site.querySelector("nav button")?.textContent, "Home");
        assert.equal(site.querySelector("nav")?.getAttribute("aria-label"), "Website pages");
        assert.equal(site.querySelector(".pws-account span")?.textContent, "Customer account");
      }
      assert.equal(row.querySelector(".pta-website nav span")?.textContent, "Home");
    } finally {
      stopLocalization();
      localizer.localize(document.body, "en");
    }
    assert.equal(header.querySelector('[data-page-actions] a[target="_blank"]')?.getAttribute('href'), publicPath);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { copied = value; } } });
    try {
      await click("Copy public website link", header);
      assert.equal(copied, new URL(publicPath, window.location.origin).href);
      assert.equal(notices.at(-1), "Website link copied.");
    }
    finally { if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard"); }
    const performanceValues = () => [...host.querySelectorAll(".ptl-performance-metric dd")].map(element => element.textContent);
    await renderLibrary(true, publicPath, { lcp_ms: 1250, inp_ms: null, cls: 0, sessions: 1_026, trend: [] });
    assert.deepEqual(performanceValues(), ["1.25 s", "—No data", "0", "1,026"]);
    await renderLibrary(true, publicPath, { lcp_ms: null, inp_ms: 140.4, cls: null, sessions: 0, trend: [] });
    assert.deepEqual(performanceValues(), ["—No data", "140 ms", "—No data", "0"]);
    await renderLibrary(true, publicPath, null);
    assert.deepEqual(performanceValues(), Array(4).fill("—Analytics unavailable"));
    assert.equal(host.querySelector(".ptl-update-theme"), null);
    await click("Desktop preview");
    assert.ok(host.querySelector('.ptl-preview-frame[data-device="desktop"] .portal-website #website-content'));
    await click("Close preview");
    await click("Mobile preview");
    assert.ok(host.querySelector('.ptl-preview-frame[data-device="mobile"] .portal-website'));
    await click("Close preview");
    assert.equal(host.querySelector(".ptl-unpublished"), null);
    assert.equal(host.querySelectorAll(".ptl-draft-row").length, 1);
    await click("More actions for Studio");
    await click("Rename");
    await editField(host, ".ptl-name-field input", "Showcase");
    failChange = true;
    await React.act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.ok(host.querySelector('[role="alert"]')?.textContent?.includes("retry"));
    assert.equal(host.querySelector<HTMLInputElement>(".ptl-name-field input")?.value, "Showcase");
    assert.deepEqual(changes, []);
    failChange = false;
    await React.act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(changes, ["rename"]);
    assert.equal(notices.at(-1), "Theme renamed.");
    assert.equal(host.textContent?.includes("Theme renamed."), false);
    assert.equal(host.querySelector(".ptl-live-details h3")?.textContent, "Showcase");
    const savedAt = "2026-11-18T10:00:00Z";
    state = { ...state, revision: state.revision + 1, themes: state.themes!.map(item => item.id === state.liveThemeId ? { ...item, updatedAt: savedAt, design: { ...item.design, heading: "Unpublished" } } : item) };
    await renderLibrary(true, publicPath);
    assert.equal(host.querySelector(".ptl-live-details time")?.getAttribute("datetime"), savedAt);
    assert.equal(host.querySelector<HTMLButtonElement>('.ptl-update-theme')?.disabled, false);
    await click("Update");
    assert.deepEqual(publishes, ["saved-studio"]);
    assert.ok(host.querySelector('form')?.textContent?.includes("Publish theme"));
    await click("Cancel");
    await click("More actions for Showcase");
    await click("Restore published version");
    assert.deepEqual(changes, ["rename"]);
    await React.act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(changes, ["rename", "restore"]);
    assert.equal(host.querySelector(".ptl-update-theme"), null);
    await click("More actions for My website");
    await click("Remove draft");
    assert.deepEqual(changes, ["rename", "restore"]);
    await React.act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(changes, ["rename", "restore", "remove"]);
    assert.equal(host.querySelectorAll(".ptl-draft-row").length, 0);
    assert.ok(host.querySelector(".ptl-empty-drafts"));
    addError = "Someone else updated this theme library. Reload before adding a theme.";
    await click("Duplicate live theme");
    assert.equal(errors.at(-1)?.message, addError);
    const refreshAction = errors.at(-1)?.action;
    assert.equal(refreshAction?.label, "Refresh library");
    await React.act(async () => refreshAction?.onClick());
    assert.equal(refreshes, 1);
    addError = "";
    await click("Browse templates");
    await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Preview Bloom template"]')!.click());
    assert.ok(host.querySelector(".ptl-preview-frame .portal-website"));
    await click("Mobile preview", host.querySelector(".ptl-preview-dialog")!);
    assert.equal(host.querySelector(".ptl-preview-frame")?.getAttribute("data-device"), "mobile");
    assert.equal(host.querySelector(".ptl-preview-frame .cpa-sidebar"), null);
    await React.act(async () => host.querySelector<HTMLButtonElement>(".ptl-preview-frame .pws-account")!.click());
    assert.ok(host.querySelector(".ptl-preview-frame .cpa-metrics"));
    const orderLink = [...host.querySelectorAll<HTMLButtonElement>(".ptl-preview-frame .cpa-sidebar button")].find(button => button.textContent === "Orders")!;
    await React.act(async () => orderLink.click());
    assert.ok(host.querySelector(".ptl-preview-frame .cpa-order-steps"));
    assert.equal(host.querySelector(".ptl-preview-frame .cpa-metrics"), null);
    await click("Close preview");
    assert.equal(host.querySelectorAll(".ptl-template-card").length, 6);
    await renderLibrary(false);
    assert.equal(aiEditorLink(), null);
    assert.equal([...host.querySelectorAll<HTMLButtonElement>("button")].some(button => button.textContent?.trim() === "Publish" || button.textContent?.trim() === "Add theme" || button.textContent?.trim() === "Rename"), false);
    assert.ok(host.textContent?.includes("preview access"));
  } finally { await React.act(async () => root.unmount()); host.remove(); }
});


test("website sessions refresh when the dashboard tab regains focus", async () => {
  const { WebsitePerformanceStrip } = websitePerformanceStrip;
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const initial = { lcp_ms: null, inp_ms: null, cls: null, sessions: 0, trend: [] };
  const visibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
  const browserFetch = Object.getOwnPropertyDescriptor(window, "fetch");
  const requests: string[] = [];
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  Object.defineProperty(window, "fetch", { configurable: true, value: async (url: string) => {
    requests.push(url);
    return Response.json({ ...initial, sessions: 1 });
  } });
  try {
    await React.act(async () => root.render(React.createElement(WebsitePerformanceStrip, { workspaceId, initial, published: true })));
    const sessions = () => host.querySelector(".ptl-performance-metric:last-child dd")?.textContent;
    assert.equal(sessions(), "0");
    await React.act(async () => window.dispatchEvent(new Event("focus")));
    assert.deepEqual(requests, [`/api/customer-portal/website-performance?workspace=${workspaceId}&days=30`]);
    assert.equal(sessions(), "1");
  } finally {
    await React.act(async () => root.unmount());
    host.remove();
    if (visibility) Object.defineProperty(document, "visibilityState", visibility);
    else Reflect.deleteProperty(document, "visibilityState");
    if (browserFetch) Object.defineProperty(window, "fetch", browserFetch);
    else Reflect.deleteProperty(window, "fetch");
  }
});

test("changing the website analytics period refreshes the metrics and mini charts without stale results", async () => {
  const { WebsitePerformanceStrip } = websitePerformanceStrip;
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const firstDay = { lcp_ms: 1000, inp_ms: 120, cls: 0, sessions: 0 };
  const secondDay = { lcp_ms: 1500, inp_ms: 160, cls: 0, sessions: 3 };
  const initial = { ...secondDay, trend: [firstDay, secondDay] };
  const browserFetch = Object.getOwnPropertyDescriptor(window, "fetch");
  const requests: Array<{ url: string; signal?: AbortSignal | null; resolve: (value: Response) => void }> = [];
  Object.defineProperty(window, "fetch", { configurable: true, value: (url: string, init?: RequestInit) => new Promise<Response>(resolve => {
    requests.push({ url, signal: init?.signal, resolve });
  }) });
  const periodTrigger = () => host.querySelector<HTMLButtonElement>('[aria-label="Website analytics period"]')!;
  const periodLabel = () => periodTrigger().querySelector('[data-slot="select-value"]')?.textContent;
  const values = () => [...host.querySelectorAll(".ptl-performance-metric dd")].map(element => element.textContent);
  const trends = () => [...host.querySelectorAll("svg.ptl-performance-sparkline")].map(element => element.getAttribute("aria-label"));
  const selectPeriod = async (label: string) => {
    await React.act(async () => periodTrigger().click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(element => element.textContent?.trim() === label);
    assert.ok(option, `Missing website analytics period option ${label}`);
    await React.act(async () => option.click());
    assert.equal(periodLabel(), label);
  };
  try {
    await React.act(async () => root.render(React.createElement(WebsitePerformanceStrip, { workspaceId, initial, published: true })));
    assert.equal(periodLabel(), "30 days");
    assert.deepEqual(values(), ["1.5 s", "160 ms", "0", "3"]);
    assert.deepEqual(trends(), ["Daily trend for LCP P75", "Daily trend for INP P75", "Daily trend for Cumulative Layout Shift", "Daily trend for Sessions"]);
    assert.deepEqual(requests, []);

    await selectPeriod("7 days");
    assert.match(host.textContent ?? "", /Loading analytics…/);
    assert.deepEqual(trends(), []);
    await selectPeriod("14 days");
    assert.deepEqual(requests.map(request => request.url), [
      `/api/customer-portal/website-performance?workspace=${workspaceId}&days=7`,
      `/api/customer-portal/website-performance?workspace=${workspaceId}&days=14`,
    ]);
    assert.ok(requests[0].signal?.aborted);
    const emptyDay = { lcp_ms: null, inp_ms: null, cls: 0, sessions: 0 };
    await React.act(async () => requests[1].resolve(Response.json({ ...emptyDay, trend: [emptyDay, emptyDay] })));
    assert.deepEqual(values(), ["—No data", "—No data", "0", "0"]);
    assert.deepEqual(trends(), ["Daily trend for Cumulative Layout Shift", "Daily trend for Sessions"]);
    await React.act(async () => requests[0].resolve(Response.json({ ...initial, sessions: 12 })));
    assert.equal(values().at(-1), "0");

    await selectPeriod("30 days");
    assert.equal(requests.at(-1)?.url, `/api/customer-portal/website-performance?workspace=${workspaceId}&days=30`);
    await React.act(async () => requests[2].resolve(Response.json({ ...initial, sessions: 6 })));
    assert.equal(values().at(-1), "6");
  } finally {
    await React.act(async () => root.unmount());
    host.remove();
    if (browserFetch) Object.defineProperty(window, "fetch", browserFetch);
    else Reflect.deleteProperty(window, "fetch");
  }
});

test("public website navigation, nested buttons and inline links stay under the workspace address", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const design = designTools.defaultPortalDesign("Public site");
  design.website = websiteTools.portalWebsiteDesign(design);
  design.website.footer = { showNavigation: true };
  design.website.pages[0].sections[0].blocks = [
    { ...blockTools.createWebsiteBlock("text", "public-text"), text: "[About](pages/about) and [Email](mailto:team@example.com)" },
    { ...blockTools.createWebsiteBlock("group", "public-group"), children: [{ ...blockTools.createWebsiteBlock("button", "public-button"), text: "Contact", link: "pages/contact" }] },
    { ...blockTools.createWebsiteBlock("button", "external-button"), text: "External", link: "https://example.com" },
  ];
  const basePath = "/website/11111111-1111-4111-8111-111111111111";
  try {
    await React.act(async () => root.render(React.createElement(PortalWebsite, { design: websiteTools.publicWebsiteDesign(design), basePath })));
    assert.equal(host.querySelector('.pws-brand')?.getAttribute('href'), basePath);
    assert.ok(host.querySelector(`.pws-header a[href="${basePath}/pages/about"]`));
    assert.ok(host.querySelector(`.pws-footer a[href="${basePath}/pages/about"]`));
    assert.ok(host.querySelector(`.pws-hero a[href="${basePath}/pages/about"]`));
    assert.ok(host.querySelector(`.pws-hero a[href="${basePath}/pages/contact"]`));
    assert.ok(host.querySelector(`.pws-account[href="${basePath}/account"]`));
    assert.ok(host.querySelector('.pws-hero a[href="mailto:team@example.com"]'));
    assert.ok(host.querySelector('.pws-hero a[href="https://example.com"]'));
    assert.equal(host.querySelector('a[href="/pages/about"]'), null);
  } finally { await React.act(async () => root.unmount()); host.remove(); }
});

test("section fields keep working after element edits and copied elements keep independent content", async () => {
  const ui = await mount();
  try {
    await clickElement(ui.host, "hero", "heading");
    await editField(ui.host, '[aria-label="Element text"]', "Original headline");
    await ui.click("Duplicate element");
    await editField(ui.host, '[aria-label="Element text"]', "Independent headline");
    await ui.click("Back to section");
    await editField(ui.host, '[aria-label="Section heading"]', "Revised headline");
    assert.equal(ui.host.querySelector('.pws-hero [data-element-id="heading"] h1')?.textContent, "Revised headline");
    assert.ok(ui.host.querySelector('.pws-hero')?.textContent?.includes("Independent headline"));
    await ui.click("Duplicate section");
    assert.deepEqual([...ui.host.querySelectorAll('.pws-hero h1')].map(node => node.textContent), ["Revised headline", "Independent headline", "Revised headline", "Independent headline"]);
    await editField(ui.host, '[aria-label="Section name"]', "Alternate hero");
    assert.equal(ui.host.querySelectorAll('.pws-hero')[1].querySelector("h1")?.textContent, "Revised headline");
    assert.ok(ui.button("Alternate hero"));
    await ui.click("Save");
    const copied = ui.calls[0].design.website!.pages[0].sections[1];
    assert.equal(copied.name, "Alternate hero");
    assert.equal(copied.title, "Revised headline");
    assert.equal(copied.blocks?.find(block => block.text === "Independent headline")?.binding, undefined);
    await clickElement(ui.host, "hero", "heading");
    await ui.click("Remove element");
    assert.equal(ui.host.querySelector('[aria-label="Section heading"]'), null);
  } finally { await ui.close(); }
});

test("all section presets expose working section content controls and interactive preview follows edited links", async () => {
  const ui = await mount();
  try {
    for (const preset of websiteTools.websiteSectionTypes) {
      await addPreset(ui, preset.value);
      const section = [...ui.host.querySelectorAll<HTMLElement>('.pws-' + preset.value)].at(-1)!;
      assert.ok(section, preset.label);
      const heading = ui.host.querySelector<HTMLInputElement>('[aria-label="Section heading"]');
      if (preset.value === "spacer") assert.equal(heading, null);
      else { assert.ok(heading); await editField(ui.host, heading, "Custom " + preset.label); assert.ok(section.textContent?.includes("Custom " + preset.label)); }
      if (["contact", "links", "columns", "gallery", "faq", "testimonials", "statistics", "logos", "products", "video", "spacer"].includes(preset.value)) assert.equal(ui.host.querySelector('[aria-label="Section button label"]'), null, preset.label);
      if (preset.value === "slideshow") {
        assert.equal(ui.host.querySelector('[aria-label="Section image URL"]'), null);
        await clickElement(ui.host, "slideshow", "slide-2-heading");
        await editField(ui.host, '[aria-label="Element text"]', "Independent slide");
        await ui.click("Back to section");
        await editField(ui.host, '[aria-label="Section heading"]', "First slide headline");
        await editField(ui.host, '[aria-label="Section button label"]', "Read our story");
        await selectEditor(ui.host, "Button destination", "pages/about");
        assert.ok(section.textContent?.includes("First slide headline"));
        assert.ok(section.textContent?.includes("Independent slide"));
      }
    }
    await ui.click("Interact with preview");
    assert.equal(ui.host.querySelector('.pws-element-edit'), null);
    await ui.click("Read our story");
    assert.equal(ui.host.querySelector<HTMLSelectElement>('[aria-label="Select portal page"]')?.value, "website/pages/about");
    await ui.click("Customer account");
    assert.ok(ui.host.querySelector('.cpa-sidebar'));
    await ui.click("Return to editing");
    await selectEditor(ui.host, "Select portal page", "website/home");
    assert.ok(ui.host.querySelector('.pws-element-edit'));
    await ui.click("Save");
    assert.equal(designTools.portalDesignSchema.safeParse(ui.calls[0].design).success, true);
  } finally { await ui.close(); }
});

test("brand, email and page cards stay live after nested edits, with manual content overrides preserved", async () => {
  const ui = await mount();
  const brandInput = () => [...ui.host.querySelectorAll('label')].find(label => label.textContent === "Brand name")!.querySelector<HTMLInputElement>('input')!;
  try {
    await clickElement(ui.host, "hero", "heading"); await editField(ui.host, '[aria-label="Element padding value"]', "4");
    await clickElement(ui.host, "contact", "email"); await editField(ui.host, '[aria-label="Element padding value"]', "8");
    await ui.click("Theme settings");
    await editField(ui.host, brandInput(), "Wholesale Works");
    await editField(ui.host, '.pb-panel input[type="email"]', "team@example.com");
    assert.equal(ui.host.querySelector('.pws-eyebrow')?.textContent, "Wholesale Works · Business to business");
    assert.ok(ui.host.querySelector('.pws-contact [data-element-id="email"]')?.textContent?.includes("team@example.com"));
    await clickElement(ui.host, "hero", "eyebrow"); await editField(ui.host, '[aria-label="Element text"]', "Built for business");
    await clickElement(ui.host, "contact", "email"); await editField(ui.host, '[aria-label="Element text"]', "Contact sales");
    await ui.click("Theme settings"); await editField(ui.host, brandInput(), "Updated brand");
    await editField(ui.host, '.pb-panel input[type="email"]', "new@example.com");
    assert.equal(ui.host.querySelector('.pws-eyebrow')?.textContent, "Built for business");
    assert.ok(ui.host.querySelector('.pws-contact [data-element-id="email"]')?.textContent?.includes("Contact sales"));
    await clickElement(ui.host, "links", "page-about-heading"); await editField(ui.host, '[aria-label="Element padding value"]', "4");
    await selectEditor(ui.host, "Select portal page", "website/pages/about");
    await editField(ui.host, '.pb-panel input[maxlength="80"]', "About wholesale");
    await toggleSetting(ui.host, "Visible in website");
    assert.ok(ui.host.querySelector('.pws-text'), "Hidden pages remain editable in the theme preview");
    await selectEditor(ui.host, "Select portal page", "website/home");
    assert.equal(ui.host.querySelector('.pws-links [data-element-id="page-about"]'), null);
    assert.equal(ui.host.querySelector('.pws-header nav')?.textContent?.includes("About wholesale"), false);
    await clickElement(ui.host, "links", "heading"); await editField(ui.host, '[aria-label="Element padding value"]', "4");
    await selectEditor(ui.host, "Select portal page", "website/pages/about"); await toggleSetting(ui.host, "Visible in website");
    await selectEditor(ui.host, "Select portal page", "website/home");
    assert.equal(ui.host.querySelector('.pws-links [data-element-id="page-about-heading"] h3')?.textContent, "About wholesale");
    await ui.click("Save");
    const publicDesign = websiteTools.publicWebsiteDesign(ui.calls[0].design);
    assert.ok(JSON.stringify(publicDesign).includes("About wholesale"));
    assert.ok(JSON.stringify(publicDesign).includes("Built for business"));
    assert.ok(JSON.stringify(publicDesign).includes("Contact sales"));
  } finally { await ui.close(); }
});

test("FAQ nested layout, responsive overrides and numeric fields apply and survive saving", async () => {
  const ui = await mount();
  try {
    await addPreset(ui, "faq");
    await clickElement(ui.host, "faq", "question-1");
    await selectEditor(ui.host, "Nested element type", "heading"); await ui.click("Add nested element");
    await editField(ui.host, '[aria-label="Font size value"]', "");
    await editField(ui.host, '[aria-label="Font size value"]', "4");
    assert.equal(ui.host.querySelector<HTMLInputElement>('[aria-label="Font size value"]')?.value, "4");
    await editField(ui.host, '[aria-label="Font size value"]', "44");
    const nested = ui.host.querySelector<HTMLElement>('.pws-faq-item .pws-element-children>.pws-element')!;
    assert.equal(nested.style.fontSize, "44px");
    await ui.click("Reset typography"); assert.equal(nested.style.fontSize, "");
    await clickElement(ui.host, "faq", "question-1");
    await editField(ui.host, '[aria-label="Columns value"]', "2");
    await editField(ui.host, '[aria-label="Element mobile columns value"]', "2");
    await editField(ui.host, '[aria-label="Element gap value"]', "12");
    const faq = ui.host.querySelector<HTMLElement>('.pws-faq [data-element-id="question-1"]')!;
    assert.equal(faq.style.getPropertyValue('--pws-block-columns'), "2");
    assert.equal(faq.style.getPropertyValue('--pws-block-mobile-columns'), "2");
    assert.equal(faq.style.getPropertyValue('--pws-element-gap'), "12px");
    assert.ok(faq.querySelector('.pws-faq-item>.pws-element-children') === null);
    assert.ok(faq.querySelector('.pws-faq-item>div>.pws-element-children>.pws-element-heading'));
    await ui.click("Back to section");
    await editField(ui.host, '[aria-label="Mobile section height value"]', "400");
    assert.equal(ui.host.querySelector('.pws-faq')?.getAttribute('data-mobile-height'), "true");
    assert.equal(ui.host.querySelector<HTMLElement>('.pws-faq')?.style.getPropertyValue('--pws-mobile-height'), "400px");
    await ui.click("Save");
    const section = ui.calls[0].design.website!.pages[0].sections.at(-1)!;
    assert.equal(section.style?.mobileHeight, 400);
    assert.equal(section.blocks?.find(block => block.id === "question-1")?.style?.mobileColumns, 2);
  } finally { await ui.close(); }
});

test("slideshow autoplay advances in preview and stops during element editing and when disabled", async () => {
  const timers = new Map<number, () => void>(); let id = 0;
  const originalSet = window.setInterval, originalClear = window.clearInterval;
  window.setInterval = ((callback: () => void, delay: number) => { assert.equal(delay, 5000); timers.set(++id, callback); return id; }) as typeof window.setInterval;
  window.clearInterval = (timer: number) => { timers.delete(timer); };
  const ui = await mount();
  try {
    await addPreset(ui, "slideshow");
    await toggleSetting(ui.host, "Auto-rotate slides"); assert.equal(timers.size, 1);
    await React.act(async () => { [...timers.values()][0](); });
    const slides = [...ui.host.querySelectorAll<HTMLElement>('[aria-roledescription="slide"]')];
    assert.equal(slides[1].hidden, false);
    await clickElement(ui.host, "slideshow", "slide-2-heading"); assert.equal(timers.size, 0);
    await ui.click("Back to section"); assert.equal(timers.size, 1);
    await toggleSetting(ui.host, "Auto-rotate slides"); assert.equal(timers.size, 0);
  } finally { await ui.close(); window.setInterval = originalSet; window.clearInterval = originalClear; }
});

test("a container limit is reported in the element settings that triggered it", async () => {
  const design = designTools.defaultPortalDesign();
  const website = websiteTools.portalWebsiteDesign(design);
  const container = blockTools.createWebsiteBlock("group", "full-group");
  container.children = Array.from({ length: 24 }, (_, index) => blockTools.createWebsiteBlock("text", `text-${index}`));
  website.pages[0].sections[0].blocks = [container];
  const ui = await mount(true, { draft: { ...design, website } });
  try {
    await clickElement(ui.host, "hero", container.id);
    await ui.click("Add nested element");
    assert.equal(ui.host.querySelector('.pb-inspector-mode [role="alert"]')?.textContent, "A container supports up to 24 elements. Add another group for more content.");
    assert.equal(ui.host.querySelectorAll('.portal-builder [role="alert"]').length, 1);
    await ui.click("Back to section");
    assert.equal(ui.host.querySelector('.portal-builder [role="alert"]'), null);
  } finally { await ui.close(); }
});

test("invalid input blocks saving and failed saves preserve editable drafts for retry", async () => {
  const options = { saveError: "Connection interrupted. Try again." };
  const ui = await mount(true, options);
  try {
    await ui.click("Theme settings");
    const themeName = ui.host.querySelector<HTMLInputElement>('input[aria-label="Theme name"]')!;
    const originalName = themeName.value;
    await editField(ui.host, themeName, " ");
    await ui.click("Save");
    assert.equal(ui.calls.length, 0);
    const nameError = ui.host.querySelector('.pb-editor [role="alert"]');
    assert.equal(nameError?.textContent, "Give this theme a name.");
    assert.equal(themeName.getAttribute("aria-invalid"), "true");
    assert.equal(themeName.getAttribute("aria-describedby"), nameError?.id);
    await editField(ui.host, themeName, originalName);
    const brandColor = ui.host.querySelector<HTMLInputElement>('input[aria-label="Brand color hex code"]')!;
    await editField(ui.host, brandColor, "#nope");
    await ui.click("Save");
    assert.equal(ui.calls.length, 0);
    const colorError = ui.host.querySelector('.pb-editor [role="alert"]');
    assert.ok(colorError?.textContent);
    assert.equal(brandColor.getAttribute("aria-invalid"), "true");
    assert.equal(brandColor.getAttribute("aria-describedby"), colorError.id);
    await editField(ui.host, brandColor, "#123456");
    assert.equal(ui.host.querySelector('.pb-editor [role="alert"]'), null);
    await ui.click("Save"); assert.equal(ui.calls.length, 1);
    const saveError = ui.host.querySelector('.pb-toolbar-commands [role="alert"]');
    assert.equal(saveError?.textContent, options.saveError);
    assert.equal(ui.button("Save").getAttribute("aria-describedby"), saveError?.id);
    assert.equal(ui.host.querySelectorAll('[role="alert"]').length, 1);
    assert.equal(ui.button("Save").disabled, false);
    options.saveError = ""; await ui.click("Save"); assert.equal(ui.calls.length, 2);
    assert.equal(ui.calls[1].revision, 0);
    assert.equal(ui.calls[1].design.accent, "#123456");
    assert.equal(ui.host.querySelector('[role="alert"]'), null);
    assert.equal(ui.button("Save").disabled, true);
    assert.equal(ui.button("Discard edits").disabled, true);

    options.saveError = "Publishing was interrupted. Try again.";
    await ui.click("Publish");
    await ui.click("Publish theme");
    assert.equal(ui.calls.length, 3);
    assert.equal(ui.calls[2].publish, true);
    assert.equal(ui.host.querySelector('[role="dialog"] [role="alert"]')?.textContent, options.saveError);
    assert.equal(ui.host.querySelectorAll('[role="alert"]').length, 1);
    await ui.click("Keep editing");
    assert.equal(ui.host.querySelector('[role="alert"]'), null);
    assert.equal(ui.button("Publish").disabled, false);
  } finally { await ui.close(); }
});
