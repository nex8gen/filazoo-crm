import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { ownerHomeReportSchema } from "../lib/ai/owner-home-report.ts";
import type { HomeOwnerReport } from "../components/home-owner-report.tsx";

test("owner report presents comparisons, scores and ranked actions in the same inline view", () => {
  const source = readFileSync(new URL("../components/home-owner-report.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {} as { HomeOwnerReport: typeof HomeOwnerReport };
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "next/link": { default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) },
  };
  vm.runInNewContext(outputText, { exports, require: (name: string) => dependencies[name] });

  const report = ownerHomeReportSchema.parse({
    summary: "Germany contributed to the recent increase.",
    period: "Nov 17–30 compared with Nov 3–16",
    coverage: "Two orders had no destination country.",
    sections: [
      { kind: "metrics", title: "Sales snapshot", items: [{ label: "Confirmed sales", value: "€10,000" }] },
      { kind: "table", title: "Market contribution", columns: ["Market", "Change"], rows: [["Germany", "€2,000"]] },
      { kind: "list", title: "Priority actions", ordered: true, items: [{ title: "Review the account", detail: "Confirm delivery dates.", href: "/companies/test" }] },
      { kind: "text", title: "Watch next", text: "Check demand by product before adjusting the plan." },
    ],
  });
  const dom = new JSDOM(renderToStaticMarkup(React.createElement(exports.HomeOwnerReport, { report })));
  try {
    const { document } = dom.window;
    assert.equal(document.querySelector("[data-no-translate] .home-owner-report-period")?.textContent, report.period);
    assert.equal(document.querySelector(".home-owner-report-summary")?.textContent, report.summary);
    assert.equal(document.querySelector("dl dt")?.textContent, "Confirmed sales");
    assert.equal(document.querySelector("dl dd")?.textContent, "€10,000");
    const tableRegion = document.querySelector("[role=region]");
    assert.equal(tableRegion?.getAttribute("tabindex"), "0");
    assert.equal(document.getElementById(tableRegion?.getAttribute("aria-labelledby") ?? "")?.textContent, "Market contribution");
    assert.equal(document.querySelectorAll("table thead th[scope=col]").length, 2);
    assert.equal(document.querySelector("table tbody th[scope=row]")?.textContent, "Germany");
    assert.equal(document.querySelector("table tbody td")?.textContent, "€2,000");
    assert.equal(document.querySelector("ol li a")?.getAttribute("href"), "/companies/test");
    assert.equal(document.querySelector(".home-owner-report-coverage")?.textContent, report.coverage);
  } finally { dom.window.close(); }
});
