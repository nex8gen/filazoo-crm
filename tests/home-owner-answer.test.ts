import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { workspaceAssistantSchema } from "../lib/ai/workspace-assistant.ts";
import * as failure from "../lib/ai/failure.ts";
import * as researchProgress from "../lib/ai/research-progress.ts";
import { bdHomePrompts, ownerHomePrompts } from "../lib/home-prompts.ts";
import { ownerHomeReportSchema, type OwnerHomeReport } from "../lib/ai/owner-home-report.ts";
import type { useHomeOwnerAnswer } from "../components/use-home-owner-answer.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test/" });
Object.defineProperties(globalThis, {
  window: { configurable: true, value: dom.window },
  document: { configurable: true, value: dom.window.document },
  IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
});
const { createRoot } = await import("react-dom/client");
const compiled = ts.transpileModule(readFileSync(new URL("../components/use-home-owner-answer.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

async function mount(assignedCustomerSnapshotAt?: string) {
  const requests: { url: string; init: RequestInit; resolve: (response: Response) => void }[] = [];
  const exports = {} as { useHomeOwnerAnswer: typeof useHomeOwnerAnswer };
  const dependencies: Record<string, unknown> = {
    react: React,
    "@/lib/ai/failure": failure,
    "@/lib/ai/research-progress": researchProgress,
    "@/lib/ai/owner-home-report": { ownerHomeReportSchema },
    "@/lib/ai/session-recovery-fetch": { fetchWithSessionRecovery: (url: string, init: RequestInit) => new Promise<Response>(resolve => { requests.push({ url, init, resolve }); }) },
    "@/lib/billing/credit-events": { notifyAiCreditsChanged() {} },
  };
  vm.runInNewContext(compiled, { exports, AbortController, require: (name: string) => dependencies[name] });
  const root = createRoot(document.createElement("div"));
  let current: ReturnType<typeof useHomeOwnerAnswer>;
  function Probe({ snapshotAt }: { snapshotAt?: string }) { current = exports.useHomeOwnerAnswer(snapshotAt); return null; }
  const show = (mode: "visible" | "hidden", snapshotAt = assignedCustomerSnapshotAt) => React.act(async () => root.render(React.createElement(React.Activity, { mode }, React.createElement(Probe, { snapshotAt }))));
  await show("visible");
  const unmount = () => React.act(async () => root.unmount());
  return { requests, get current() { return current; }, show, unmount };
}

test("Home owner answer submits a foreground read-only prompt and displays streamed output", async () => {
  const view = await mount();
  const prompt = ownerHomePrompts[0];
  const encoder = new TextEncoder();
  try {
    let result: Promise<void>;
    await React.act(async () => { result = view.current.run(prompt, "agent", "zh-CN"); });
    assert.equal(view.current.answer?.status, "loading");
    const [{ url, init, resolve }] = view.requests;
    assert.equal(url, "/api/ai/assistant");
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).has(researchProgress.backgroundTurnRequestHeader), false);
    assert.deepEqual(workspaceAssistantSchema.parse(JSON.parse(String(init.body))), {
      ownerHome: true, language: "zh-CN", mode: "work", approvalMode: "ask", completedActionIds: [],
      pathname: "/", pageLabel: "Home", pageText: "", messages: [{ role: "user", content: prompt.labelZh }],
    });

    let stream: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    await React.act(async () => {
      resolve(new Response(body, { headers: { "Content-Type": researchProgress.researchStreamType } }));
      stream.enqueue(encoder.encode(JSON.stringify({ type: "activity", activity: [{ id: "activity-0", status: "active", label: "Looking up saved records" }] }) + "\n"));
    });
    assert.ok(view.current.answer?.status === "loading");
    assert.equal(view.current.answer.progress, "Looking up saved records");

    const output = "Confirmed sales fell in one market.\n\n## Evidence\n\n- Germany";
    await React.act(async () => {
      stream.enqueue(encoder.encode(JSON.stringify({ type: "result", status: 200, data: { output, actions: [] } }) + "\n"));
      stream.close();
      await result;
    });
    assert.ok(view.current.answer?.status === "ready");
    assert.equal(view.current.answer.output, output);
  } finally { await view.unmount(); }
});

test("BD manager Home requests are role-specific and display validated structured reports", async () => {
  const view = await mount();
  const prompt = bdHomePrompts[7];
  const output = "Two assigned German customers requested the same product.";
  const report: OwnerHomeReport = {
    summary: output,
    sections: [{ kind: "table", title: "Product interest", columns: ["Product", "Accounts"], rows: [["PETG-CF", "2"]] }],
  };
  try {
    let done: Promise<void>;
    await React.act(async () => { done = view.current.run(prompt, "chat", "en"); });
    assert.deepEqual(workspaceAssistantSchema.parse(JSON.parse(String(view.requests[0].init.body))), {
      bdHome: true, language: "en", mode: "analyze", approvalMode: "ask", completedActionIds: [],
      pathname: "/", pageLabel: "Home", pageText: "", messages: [{ role: "user", content: prompt.prompt }],
    });
    await React.act(async () => {
      view.requests[0].resolve(Response.json({ output, ownerHomeReport: report }));
      await done;
    });
    assert.ok(view.current.answer?.status === "ready");
    assert.deepEqual(view.current.answer.report, report);

    await React.act(async () => { done = view.current.run(prompt, "chat", "en"); });
    await React.act(async () => {
      view.requests[1].resolve(Response.json({ output, ownerHomeReport: { ...report, sections: [{ kind: "list", title: "Sources", items: [{ title: "Source", detail: "Review", href: "https://external.example" }] }] } }));
      await done;
    });
    assert.ok(view.current.answer?.status === "ready");
    assert.equal(view.current.answer.output, output);
    assert.equal(view.current.answer.report, undefined);
  } finally { await view.unmount(); }
});

test("A newer Home question, Stop and dismissal all prevent late answers from replacing current state", async () => {
  const view = await mount();
  const [first, second] = ownerHomePrompts;
  try {
    let original: Promise<void>, replacement: Promise<void>;
    await React.act(async () => {
      original = view.current.run(first, "chat", "en");
      replacement = view.current.run(second, "chat", "en");
    });
    assert.ok(view.requests[0].init.signal?.aborted);
    await React.act(async () => {
      view.requests[0].resolve(Response.json({ output: "Late first answer" }));
      await original;
    });
    assert.equal(view.current.answer?.status, "loading");
    assert.equal(view.current.answer?.prompt, second);

    await React.act(async () => view.current.stop());
    assert.ok(view.requests[1].init.signal?.aborted);
    await React.act(async () => {
      view.requests[1].resolve(Response.json({ output: "Late stopped answer" }));
      await replacement;
    });
    assert.equal(view.current.answer?.status, "stopped");
    await React.act(async () => view.current.clear());
    assert.equal(view.current.answer, null);
  } finally { await view.unmount(); }
});

test("Home shows a localized safe diagnostic for a denied report", async () => {
  const view = await mount();
  try {
    let result: Promise<void>;
    await React.act(async () => { result = view.current.run(ownerHomePrompts[0], "chat", "zh-CN"); });
    const diagnostic = failure.createAiFailureDiagnostic("access_denied");
    await React.act(async () => {
      view.requests[0].resolve(Response.json({ error: "internal policy explanation", diagnostic }, { status: 403 }));
      await result;
    });
    assert.ok(view.current.answer?.status === "error");
    assert.equal(view.current.answer.error, failure.localizeAiFailure(diagnostic, "zh-CN").message);
    assert.equal(view.current.answer.retryable, false);
  } finally { await view.unmount(); }
});

test("Leaving and restoring a retained Home view stops unfinished work", async () => {
  const view = await mount();
  try {
    let result: Promise<void>;
    await React.act(async () => { result = view.current.run(ownerHomePrompts[0], "chat", "en"); });
    await view.show("hidden");
    assert.ok(view.requests[0].init.signal?.aborted);
    await React.act(async () => {
      view.requests[0].resolve(Response.json({ output: "Late hidden answer" }));
      await result;
    });
    await view.show("visible");
    assert.equal(view.current.answer?.status, "stopped");
  } finally { await view.unmount(); }
});

test("BD results are cleared when Home hides or its server snapshot changes", async () => {
  const view = await mount("2026-12-02T04:00:00Z");
  async function finish(nextIndex: number) {
    let result: Promise<void>;
    await React.act(async () => { result = view.current.run(bdHomePrompts[0], "chat", "en"); });
    await React.act(async () => {
      view.requests[nextIndex].resolve(Response.json({ output: "Customer follow-ups for today." }));
      await result;
    });
    assert.equal(view.current.answer?.status, "ready");
  }
  try {
    await finish(0);
    await view.show("hidden");
    await view.show("visible");
    assert.equal(view.current.answer, null);

    await finish(1);
    await view.show("visible", "2026-12-02T05:00:00Z");
    assert.equal(view.current.answer, null);
  } finally { await view.unmount(); }
});
