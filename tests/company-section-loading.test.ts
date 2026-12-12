import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as React from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as companyTabs from "../lib/company-tabs.ts";
import type { CompanyDetails } from "../lib/types.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";

const require = createRequire(import.meta.url);
function load<T>(file: string, dependencies: Record<string, unknown>): T {
  const exports = {};
  const source = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(source, { exports, require: (name: string) => dependencies[name] ?? require(name) });
  return exports as T;
}
const skeletons = load<typeof import("../components/company-section-skeleton.tsx")>("components/company-section-skeleton.tsx", {
  "@/components/ui/skeleton": { Skeleton: (props: React.ComponentProps<"div">) => React.createElement("div", { "data-slot": "skeleton", ...props }) },
  "@/components/workspace-skeletons": { CompanyBillingSkeleton: () => React.createElement("div", { role: "status", "aria-label": "Loading customer billing" }) },
});

for (const [tab, label, part] of [
  ["analyse", "Loading purchase analysis", "charts"],
  ["conversations", "Loading customer conversations", "channels"],
  ["history", "Loading activity history", "timeline"],
] as const) test(`${tab} loads its own accessible content shape`, () => {
  const dom = new JSDOM(renderToStaticMarkup(React.createElement(skeletons.CompanySectionSkeleton, { tab })));
  const region = dom.window.document.querySelector('[role="status"]')!;
  assert.equal(region.getAttribute("aria-label"), label);
  assert.equal(region.getAttribute("aria-busy"), "true");
  assert.equal(region.getAttribute("data-company-loading"), tab);
  assert.ok(region.querySelector(`[data-loading-part="${part}"]`));
  assert.equal(region.querySelectorAll("input, button, a, select, textarea").length, 0, "loading controls cannot be accidentally submitted");
  assert.ok(!region.textContent!.includes("customer billing"));
});

test("the invoice portal still has an accessible loading state inside purchase orders", () => {
  const dom = new JSDOM(renderToStaticMarkup(React.createElement(skeletons.CompanyPortalSkeleton)));
  const region = dom.window.document.querySelector('[role="status"]')!;
  assert.equal(region.getAttribute("aria-label"), "Loading customer portal");
  assert.equal(region.getAttribute("data-company-loading"), "purchase-orders");
  assert.ok(region.querySelector('[data-loading-part="portal"]'));
});

test("dynamic code loading reuses the same per-tab skeleton as server streaming", () => {
  const views = load<Record<string, React.ComponentType>>("components/company-section-views.tsx", {
    "next/dynamic": { default: (_loader: unknown, options: { loading: React.ComponentType }) => options.loading },
    "@/components/company-section-skeleton": skeletons,
  });
  for (const [name, tab] of [["CompanyAnalysisDashboard", "analyse"], ["CompanyPortalWorkspace", "purchase-orders"], ["EmailInboxWorkspace", "conversations"]]) {
    const dom = new JSDOM(renderToStaticMarkup(React.createElement(views[name])));
    assert.equal(dom.window.document.querySelector('[role="status"]')?.getAttribute("data-company-loading"), tab);
  }
});

test("company navigation exposes a single Conversations tab alongside purchase orders", () => {
  const Container = ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children);
  const { CompanyWorkspace } = load<typeof import("../components/company-workspace.tsx")>("components/company-workspace.tsx", {
    "./company-workspace.css": {},
    "next/navigation": { useRouter: () => ({}), useSearchParams: () => new URLSearchParams("tab=conversations") },
    "@/lib/company-tabs": companyTabs,
    "@/components/company-section-skeleton": skeletons,
    "@/components/ui/tabs": {
      Tabs: Container, TabsContent: Container, TabsList: Container, TabsIndicator: () => null,
      TabsTrigger: ({ "aria-label": label }: { "aria-label": string }) => React.createElement("button", { role: "tab", "aria-label": label }),
    },
  });
  const dom = new JSDOM(renderToStaticMarkup(React.createElement(CompanyWorkspace, {
    companyId: "company", initialTab: "conversations", toolbar: null, profile: null, section: "Conversation workspace",
  })));
  const labels = Array.from(dom.window.document.querySelectorAll('[role="tab"]'), element => element.getAttribute("aria-label"));
  assert.deepEqual(labels, ["Overview", "Conversations", "Purchase orders", "Analyse", "Activity history"]);
});

test("company Overview displays the five sections using saved evidence and role-appropriate actions", async () => {
  const Container = ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children);
  const details = { company: { id: "company", ownerId: "owner", email: "buyer@example.test", customerTags: ["New Inquiries"], fitScore: 7, tags: ["PLA"], paidOrderCount: 0 }, contacts: [], activity: [] } as CompanyDetails;
  let reads = 0;
  const { CompanyOverview } = load<typeof import("../components/company-overview.tsx")>("components/company-overview.tsx", {
    "next/link": { default: ({ href, children }: React.ComponentProps<"a">) => React.createElement("a", { href }, children) },
    "@/components/ui/card": { Card: Container, CardHeader: Container, CardContent: Container },
    "@/components/ui/skeleton": { Skeleton: Container },
    "@/components/company-overview-panel": { CompanyOverviewPanel: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, React.createElement("h3", null, "Basic information"), children) },
    "@/components/company-overview-actions": { CompanyOverviewActions: ({ canWrite, canGenerateDraft }: { canWrite: boolean; canGenerateDraft: boolean }) =>
      canWrite ? React.createElement("button", { "data-generate": String(canGenerateDraft) }, "Draft email") : null },
    "@/lib/ai/provider-credentials": { hasAiProvider: () => true },
    "@/lib/data/ai-settings": { requireAiFeature: async () => ({ actions: { emailDrafts: "review" } }) },
    "@/lib/data/company-overview-activity": { getCompanyOverviewActivity: async () => {
      reads++;
      return { emails: null, inquiries: 1, recent: [{ id: "event", title: "Shopify inquiry received", createdAt: "2026-12-06T08:00:00Z" }] };
    } },
  });
  async function overview(id: string, role: WorkspaceViewer["role"], active = true) {
    const viewer = { id, role } as WorkspaceViewer;
    const stream = await renderToReadableStream(React.createElement(CompanyOverview, { details, viewer, active }));
    await stream.allReady;
    return new JSDOM(await new Response(stream).text()).window.document;
  }

  const view = await overview("owner", "operator");
  assert.deepEqual([...view.querySelectorAll("h3")].map(heading => heading.textContent), ["Basic information", "Overall assessment", "Past performance", "Future potential", "Development recommendations"]);
  for (const text of ["New inquiry to qualify", "Shopify inquiry received", "7 / 10", "Unavailable", "1Form inquiries", "0Paid orders"]) assert.ok(view.body.textContent?.includes(text), text);
  assert.equal(view.querySelector("button")?.dataset.generate, "true");
  assert.equal((await overview("other", "operator")).querySelector("button")?.dataset.generate, "false");
  assert.equal((await overview("owner", "viewer")).querySelector("button"), null);
  await overview("owner", "operator", false);
  assert.equal(reads, 3, "other tabs must not load Overview activity");
});
