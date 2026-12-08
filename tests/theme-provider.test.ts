import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ts from "typescript";

test("standalone websites and customer accounts ignore the CRM document theme", async () => {
  const dom = new JSDOM("<!doctype html><div id='app'></div>", { url: "https://crm.test", runScripts: "outside-only" });
  const { window } = dom;
  const { document } = window;
  const previousGlobals = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries({ window, document, navigator: window.navigator, localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  Object.defineProperty(window, "matchMedia", { value: () => ({ matches: true, addListener() {}, removeListener() {} }) });

  const { hydrateRoot } = await import("react-dom/client");
  const require = createRequire(import.meta.url);
  const exports = {} as typeof import("../components/theme-provider.tsx");
  const source = readFileSync(new URL("../components/theme-provider.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  let segment = "website";
  vm.runInNewContext(code, { exports, require: (name: string) => {
    if (name === "next/navigation") return { useSelectedLayoutSegment: () => segment };
    if (name === "@/components/ui/sonner") return { Toaster: () => React.createElement("aside", { "data-crm-notifications": true }) };
    return require(name);
  } });
  const host = document.querySelector("#app")!;
  const screen = () => React.createElement(exports.ThemeProvider, null, React.createElement("main", null, "Website"));
  let root: ReturnType<typeof hydrateRoot> | undefined;

  try {
    window.localStorage.setItem("theme", "dark");
    host.innerHTML = renderToStaticMarkup(screen());
    const bootstrap = host.querySelector("script")?.textContent;
    assert.ok(bootstrap);
    window.eval(bootstrap);
    assert.equal(document.documentElement.style.colorScheme, "light");
    assert.equal(document.documentElement.classList.contains("dark"), false);

    await React.act(async () => { root = hydrateRoot(host, screen()); });
    for (const route of ["customer-portal", "website", "customer", "settings"]) {
      const customerSurface = route === "website" || route === "customer";
      segment = route;
      await React.act(async () => root!.render(screen()));
      assert.equal(document.documentElement.style.colorScheme, customerSurface ? "light" : "dark", route);
      assert.equal(document.documentElement.classList.contains("dark"), !customerSurface, route);
      assert.equal(Boolean(host.querySelector("[data-crm-notifications]")), !customerSurface, route);
      assert.equal(window.localStorage.getItem("theme"), "dark", route);
    }
  } finally {
    await React.act(async () => root?.unmount());
    // next-themes removes its transition stylesheet on the next timer tick.
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.window.close();
    for (const key of ["window", "document", "navigator", "localStorage", "IS_REACT_ACT_ENVIRONMENT"] as const) {
      const descriptor = previousGlobals[key];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
