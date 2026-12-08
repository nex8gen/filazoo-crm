import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { createUiLocalizer } from "../lib/ui-localization.ts";
import { translateUiText } from "../lib/i18n.ts";
import { CUSTOMER_PORTAL_LANGUAGE_STORAGE_KEY, LANGUAGE_STORAGE_KEY } from "../lib/app-language.ts";

const dom = new JSDOM("<!doctype html><html lang='en'><body></body></html>", { url: "https://crm.test" });
for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "Event"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const h = React.createElement;

async function mount(saved = "en", delayed = false, segments = ["settings"]) {
  document.documentElement.lang = "en";
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, saved);
  window.localStorage.removeItem(CUSTOMER_PORTAL_LANGUAGE_STORAGE_KEY);
  let release = () => {};
  const download = delayed ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve();
  const exports = {} as typeof import("../components/language-provider.tsx");
  const code = ts.transpileModule(readFileSync("components/language-provider.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  // CommonJS transpilation defers require for dynamic import as a microtask.
  vm.runInNewContext(code, { exports, document, window, Event, require: (name: string) => {
    if (name === "next/navigation") return { useSelectedLayoutSegments: () => segments };
    if (name === "@/lib/app-language") return { CUSTOMER_PORTAL_LANGUAGE_STORAGE_KEY, LANGUAGE_STORAGE_KEY };
    if (name === "@/lib/ui-localization") return { createUiLocalizer };
    if (name === "@/lib/i18n") return download.then(() => ({ translateUiText }));
    return require(name);
  } });
  let controls: ReturnType<typeof exports.useLanguage>;
  function Screen({ folder }: { folder: string }) {
    controls = exports.useLanguage();
    return h("div", null, h("button", { title: folder }, folder), h("span", { "data-testid": "explicit" }, controls.t("Today's priorities")), h("input", { placeholder: "Search variants", defaultValue: "买家 Products", "data-no-translate": true }));
  }
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const render = async (folder = "Inbox", route = segments) => {
    segments = route;
    await React.act(async () => { root.render(h(exports.LanguageProvider, null, h(Screen, { folder }))); });
  };
  await render();
  return { host, render, release, switch: async (language: "en" | "zh-CN") => { await React.act(async () => controls!.setLanguage(language)); }, close: async () => { await React.act(async () => root.unmount()); host.remove(); } };
}

test("React labels and explicitly translated copy survive repeated language changes and rerenders", async () => {
  const ui = await mount();
  try {
    for (let index = 0; index < 3; index++) {
      await ui.switch("zh-CN");
      assert.equal(ui.host.querySelector("button")!.textContent, index ? "已发送" : "收件箱");
      assert.equal(ui.host.querySelector("[data-testid=explicit]")!.textContent, translateUiText("Today's priorities", "zh-CN"));
      await ui.render("Sent");
      assert.equal(ui.host.querySelector("button")!.textContent, "已发送");
      await ui.switch("en");
      assert.equal(ui.host.querySelector("button")!.textContent, "Sent");
      assert.equal(ui.host.querySelector("button")!.title, "Sent");
      assert.equal(ui.host.querySelector("[data-testid=explicit]")!.textContent, "Today's priorities");
      assert.equal(ui.host.querySelector("input")!.value, "买家 Products");
    }
  } finally { await ui.close(); }
});

test("a delayed Chinese download cannot override a more recent English selection", async () => {
  const ui = await mount("en", true);
  try {
    await ui.switch("zh-CN");
    assert.equal(window.localStorage.getItem(LANGUAGE_STORAGE_KEY), "en");
    await ui.switch("en");
    await React.act(async () => ui.release());
    assert.equal(window.localStorage.getItem(LANGUAGE_STORAGE_KEY), "en");
    assert.equal(document.documentElement.lang, "en");
    assert.equal(ui.host.querySelector("button")!.textContent, "Inbox");
  } finally { await ui.close(); }
});

test("a saved Chinese preference is restored on a fresh mount", async () => {
  const ui = await mount("zh-CN");
  try {
    assert.equal(ui.host.querySelector("button")!.textContent, "收件箱");
    assert.equal(document.documentElement.lang, "zh-CN");
    assert.equal(document.documentElement.dataset.language, "zh-CN");
  } finally { await ui.close(); }
});

test("customer portal and CRM language selections use independent browser preferences", async () => {
  const invoice = ["customer", "invoices", "invoice-id"];
  const ui = await mount("zh-CN", false, invoice);
  try {
    assert.equal(document.documentElement.lang, "en");
    assert.equal(ui.host.querySelector("button")!.textContent, "Inbox");

    await ui.render("Inbox", ["settings"]);
    assert.equal(ui.host.querySelector("button")!.textContent, "收件箱");
    await ui.switch("en");

    await ui.render("Inbox", invoice);
    await ui.switch("zh-CN");
    assert.equal(document.documentElement.lang, "zh-CN");
    assert.equal(ui.host.querySelector("button")!.textContent, "收件箱");
    assert.equal(window.localStorage.getItem(CUSTOMER_PORTAL_LANGUAGE_STORAGE_KEY), "zh-CN");
    assert.equal(window.localStorage.getItem(LANGUAGE_STORAGE_KEY), "en");

    await ui.render("Contact", ["customer", "domain", "account"]);
    assert.equal(document.documentElement.lang, "en");
    assert.equal(ui.host.querySelector("button")!.textContent, "Contact");
    await ui.render("Inbox", ["settings"]);
    assert.equal(ui.host.querySelector("button")!.textContent, "Inbox");
    await ui.render("Inbox", [...invoice, "messages"]);
    assert.equal(ui.host.querySelector("button")!.textContent, "收件箱");
  } finally { await ui.close(); }
});

test("public website documents keep their language with a saved Chinese CRM preference", async () => {
  for (const segments of [["website", "workspace-id"], ["customer", "domain", "account"]]) {
    document.title = "Website · Filazoo";
    const ui = await mount("zh-CN", false, segments);
    try {
      await ui.render("Contact");
      assert.equal(ui.host.querySelector("button")!.textContent, "Contact");
      assert.equal(ui.host.querySelector("button")!.title, "Contact");
      assert.equal(document.title, "Website · Filazoo");
      assert.equal(document.documentElement.lang, "en");
      assert.equal(window.localStorage.getItem(LANGUAGE_STORAGE_KEY), "zh-CN");

      await ui.render("Inbox", ["settings"]);
      assert.equal(ui.host.querySelector("button")!.textContent, "收件箱");
      assert.equal(document.title, "网站 · Filazoo");
      assert.equal(document.documentElement.lang, "zh-CN");

      await ui.render("Contact", segments);
      assert.equal(ui.host.querySelector("button")!.textContent, "Contact");
      assert.equal(document.title, "Website · Filazoo");
      assert.equal(document.documentElement.lang, "en");
    } finally {
      await ui.close();
      document.title = "";
    }
  }
});
