import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { JSDOM } from "jsdom";
import * as React from "react";
import ts from "typescript";
import { HistoryHttpError, requestHistoryJson } from "../lib/ai/history-http.ts";
import * as projects from "../lib/ai/projects.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test" });
const { document } = dom.window;
for (const [key, value] of Object.entries({ window: dom.window, document, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { configurable: true, value });
}
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const ui = {
  "@/components/ui/button": { Button: (props: React.ComponentProps<"button">) => React.createElement("button", { ...props, variant: undefined, size: undefined }) },
  "@/components/ui/input": { Input: "input" },
  "@/components/language-provider": { useLanguage: () => ({ t: (value: string) => value }) },
};

function load<T>(path: string, dependencies: Record<string, unknown>) {
  const exports = {} as T;
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  runInNewContext(outputText, { exports, AbortController, require: (name: string) => dependencies[name] ?? require(name) });
  return exports;
}

const requestMocks = (fetcher: typeof fetch) => ({ HistoryHttpError, requestHistoryJson: (url: string, init?: RequestInit) => requestHistoryJson(url, init, fetcher) });
const project = { id: "a0943685-2b93-4e1d-9544-5c4b91699810", name: "Spring launch" };
const secondProject = { id: "16efbe36-ffb0-4e46-b7c0-9aa12245911b", name: "Summer launch" };

test("closing Projects during creation leaves the current chat alone even if the server succeeds", async () => {
  const pending = Promise.withResolvers<Response>();
  const selections: projects.AiProject[] = [];
  const requests: RequestInit[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    assert.equal(url, "/api/ai/projects");
    assert.equal(init?.method, "POST");
    requests.push(init);
    return requests.length === 1 ? pending.promise : Response.json({ project }, { status: 201 });
  };
  const { AiProjectPicker } = load<typeof import("../components/ui/ai-project-picker")>("../components/ui/ai-project-picker.tsx", {
    ...ui,
    "@/lib/ai/history-http": requestMocks(fetcher),
    "@/lib/ai/projects": projects,
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const list = { projects: [], loading: false, error: null, hasMore: false, retry() {}, loadMore() {}, refresh() {}, remember() {} };
  const picker = React.createElement(AiProjectPicker, { list, selected: null, createOnly: true, onSelect: () => {}, onCreated: project => selections.push(project), onClose: () => {} });
  async function submit() {
    const input = host.querySelector("input")!;
    const button = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await React.act(() => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, ` ${project.name} `);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await React.act(() => { button.click(); });
  }

  try {
    await React.act(() => { root.render(picker); });
    assert.equal(document.activeElement, host.querySelector("input"));
    await submit();
    assert.equal(requests.length, 1);
    assert.deepEqual(JSON.parse(String(requests[0].body)), { name: project.name });
    assert.equal(requests[0].signal?.aborted, false);
    await React.act(() => { root.render(null); });
    assert.equal(requests[0].signal?.aborted, true);
    await React.act(() => { pending.resolve(Response.json({ project }, { status: 201 })); });
    assert.deepEqual(selections, []);

    await React.act(() => { root.render(picker); });
    await submit();
    assert.equal(requests.length, 2);
    assert.deepEqual(selections, [project]);
  } finally {
    await React.act(() => { root.unmount(); });
    host.remove();
  }
});

test("the Projects rail retries loading, paginates without duplicates, and opens settings independently of selection", async () => {
  const requests: string[] = [];
  const fetcher: typeof fetch = async url => {
    requests.push(String(url));
    if (requests.length < 3) return Response.json({ error: "Unable to load your projects." }, { status: 503 });
    if (String(url).endsWith("offset=0")) return Response.json({ projects: [project], nextOffset: 1 });
    return Response.json({ projects: [project, secondProject], nextOffset: null });
  };
  const { useAiProjects } = load<typeof import("../components/use-ai-projects")>("../components/use-ai-projects.ts", { "@/lib/ai/history-http": requestMocks(fetcher) });
  const { AiProjectRail } = load<typeof import("../components/ui/ai-project-rail")>("../components/ui/ai-project-rail.tsx", ui);
  const settings: projects.AiProject[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Surface() {
    const list = useAiProjects(true);
    const [expanded, setExpanded] = React.useState(true);
    const [selected, setSelected] = React.useState<projects.AiProject | null>(null);
    return React.createElement(AiProjectRail, { list, selected, expanded, disabled: false, createOpen: false, panelId: "tools",
      onToggle: () => setExpanded(value => !value), onSelect: setSelected, onAdd: () => {}, onSettings: project => settings.push(project) });
  }
  function button(text: string) {
    return [...host.querySelectorAll("button")].find(element => element.textContent === text || element.getAttribute("aria-label") === text)!;
  }
  try {
    await React.act(() => { root.render(React.createElement(Surface)); });
    assert.equal(host.querySelector('[role="alert"]')?.textContent, "Unable to load your projects.");
    await React.act(() => { button("Retry").click(); });
    assert.ok(button(project.name));
    await React.act(() => { button("Load more projects").click(); });
    assert.equal(host.querySelectorAll(`button[title="${project.name}"]`).length, 1);
    assert.ok(button(secondProject.name));
    assert.deepEqual(requests, [0, 0, 0, 1].map(offset => `/api/ai/projects?offset=${offset}`));

    await React.act(() => { button(project.name).click(); });
    await React.act(() => { button(`Project settings (${secondProject.name})`).click(); });
    assert.equal(button(project.name).getAttribute("aria-current"), "true");
    assert.ok(!button(secondProject.name).hasAttribute("aria-current"));
    assert.deepEqual(settings, [secondProject]);
    await React.act(() => { button("Projects").click(); });
    assert.equal(button("Projects").getAttribute("aria-expanded"), "false");
    assert.ok(button(project.name).closest("[hidden]"));
    assert.ok(!button("Create project").closest("[hidden]"));
  } finally {
    await React.act(() => { root.unmount(); });
    host.remove();
  }
});
