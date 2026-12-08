import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import * as React from "react";
import ts from "typescript";

test("guest chat waits for a session, retries a message safely, and shows replies", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://store.example.test/chat", pretendToBeVisual: true });
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
  });
  const { createRoot } = await import("react-dom/client");
  const require = createRequire(import.meta.url);
  const posts: Array<{ workspaceId: string; id: string; body: string }> = [];
  const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const created_at = "2026-12-08T08:00:00Z";
  let refresh: (() => Promise<void>) | undefined;
  let reply = false;
  const text = "Do you ship to Canada?";
  const replyText = "Yes, we ship to Canada.";
  function transcript() {
    if (!posts[1]) return [];
    const sent = { id: posts[1].id, body: posts[1].body, sender: "customer", created_at };
    return reply ? [sent, { id: "reply", body: replyText, sender: "staff", created_at }] : [sent];
  }
  const request: typeof fetch = async (input, options) => {
    if (options?.method === "POST") {
      assert.equal(input, "/api/customer/website-chat");
      posts.push(JSON.parse(String(options.body)));
      if (posts.length === 1) return Response.json({ error: "Temporary failure" }, { status: 503 });
    } else {
      assert.equal(input, `/api/customer/website-chat?workspaceId=${workspaceId}`);
    }
    return Response.json({ messages: transcript() });
  };
  const code = ts.transpileModule(readFileSync("components/website-chat.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {} as typeof import("../components/website-chat.tsx");
  const dependencies: Record<string, unknown> = {
    "@/components/use-background-refresh": { useBackgroundRefresh: (callback: () => Promise<void>, enabled: boolean) => { refresh = enabled ? callback : undefined; } },
    "@/components/ui/button": { Button: (props: React.ComponentProps<"button">) => React.createElement("button", props) },
    "@/components/ui/textarea": { Textarea: (props: React.ComponentProps<"textarea">) => React.createElement("textarea", props) },
    "@/components/portal-local-time": { PortalLocalTime: ({ value }: { value: string }) => React.createElement("time", { dateTime: value }) },
  };
  vm.runInNewContext(code, { exports, window, fetch: request, AbortController, URLSearchParams, crypto,
    require: (name: string) => dependencies[name] ?? require(name) });

  const host = document.querySelector("#root")!;
  const root = createRoot(host);
  const render = (preview: boolean) => React.act(async () => {
    root.render(React.createElement(exports.WebsiteChat, { workspaceId, language: "en", preview, key: String(preview) }));
  });
  const submit = () => React.act(async () => {
    host.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  });

  try {
    await render(true);
    assert.equal(refresh, undefined);
    assert.equal(host.querySelector("textarea")?.disabled, true);
    await submit();
    assert.deepEqual(posts, []);

    await render(false);
    const textarea = host.querySelector("textarea")!;
    const send = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, text);
      textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    assert.equal(send.disabled, true);
    await React.act(async () => { await refresh?.(); });
    assert.equal(send.disabled, false);

    await submit();
    assert.equal(textarea.value, text);
    assert.match(host.querySelector('[role="alert"]')?.textContent ?? "", /could not be sent/);
    await submit();
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[0], posts[1]);
    assert.deepEqual(posts[1], { workspaceId, id: posts[1].id, body: text });
    assert.equal(textarea.value, "");
    assert.ok(host.querySelector('[role="log"]')?.textContent?.includes(text));

    reply = true;
    await React.act(async () => { await refresh?.(); });
    assert.ok(host.querySelector('[role="log"]')?.textContent?.includes(replyText));
  } finally {
    await React.act(async () => root.unmount());
    dom.window.close();
  }
});
