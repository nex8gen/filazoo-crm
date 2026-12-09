import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as features from "../lib/billing/features.ts";

const require = createRequire(import.meta.url);
const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX };

function load<T>(file: string, dependencies: Record<string, unknown>): T {
  const exports = {};
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions }).outputText, {
    exports,
    require: (name: string) => name in dependencies ? dependencies[name] : require(name),
  });
  return exports as T;
}

type Access = typeof import("../lib/billing/feature-access.ts");
type PlanSnapshot = Pick<Awaited<ReturnType<typeof import("../lib/billing/data.ts").workspaceSubscription>>, "activePlan" | "grandfathered">;

function accessFor(workspaceSubscriptions: Record<string, PlanSnapshot>) {
  return load<Access>("../lib/billing/feature-access.ts", {
    "server-only": {},
    "./features.ts": features,
    "./data.ts": {
      workspaceSubscription: async (workspaceId: string) => {
        const subscription = workspaceSubscriptions[workspaceId];
        if (!subscription) throw new Error("Unable to load your subscription.");
        return subscription;
      },
    },
  });
}

test("feature access uses the current workspace subscription and preserves paid and grandfathered access", async () => {
  const access = accessFor({
    starter: { activePlan: "starter", grandfathered: false },
    pro: { activePlan: "pro", grandfathered: false },
    business: { activePlan: "business", grandfathered: false },
    legacyTeam: { activePlan: "team", grandfathered: false },
    beta: { activePlan: undefined, grandfathered: true },
    inactive: { activePlan: undefined, grandfathered: false },
  });
  const scopedFeatures = Object.keys(features.workspaceFeatures) as features.WorkspaceFeature[];
  for (const feature of scopedFeatures) {
    for (const workspaceId of ["pro", "business", "legacyTeam", "beta", "legacy"]) {
      assert.equal(await access.workspaceHasFeature(workspaceId, feature), true);
    }
    for (const workspaceId of ["starter", "inactive"]) {
      await assert.rejects(access.requireWorkspaceFeature(workspaceId, feature), {
        name: "WorkspaceFeatureUnavailableError", status: 403,
      });
    }
    await assert.rejects(access.workspaceHasFeature("unavailable", feature), /Unable to load your subscription/);
  }
});

test("Starter feature pages render an upgrade link for the selected workspace before loading feature data", async () => {
  const workspaceId = "e9fa9cff-739e-4bb6-b6fa-1266fb994640";
  const access = accessFor({ [workspaceId]: { activePlan: "starter", grandfathered: false } });
  const readFeatureData = () => assert.fail("Starter must stop before loading feature data");
  const banner = load<{ PlanUpgradeBanner: (props: { feature: features.WorkspaceFeature; workspaceId: string }) => ReactElement }>(
    "../components/plan-upgrade-banner.tsx", {
      "next/link": { default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) },
      "@/components/ui/button": { buttonVariants: () => "" },
    },
  );
  const dependencies = {
    "@/lib/auth": { requireWorkspaceMember: async () => ({ id: "member", workspaceId, role: "admin" }) },
    "@/lib/billing/feature-access": access,
    "@/components/plan-upgrade-banner": banner,
  };
  const pages = [
    { file: "../app/email/campaigns/page.tsx", message: /schedule and track marketing campaigns/, imports: {
      "@/components/email-campaigns-workspace": {}, "@/lib/marketing-assets": {}, "@/lib/data/crm": { listProducts: readFeatureData },
    } },
    { file: "../app/customer-portal/page.tsx", message: /publish a website/, imports: {
      "@/components/portal-theme-library": {}, "@/lib/portal-design": {}, "@/lib/data/portal-design": { getPortalDesign: readFeatureData },
      "@/lib/data/portal-domains": {}, "@/lib/data/public-website": {}, "@/lib/workspace-context": {},
      "@/lib/data/website-performance": { readWebsitePerformance: readFeatureData },
      "@/lib/data/website-catalog": { readWebsiteCatalog: readFeatureData },
      "@/lib/data/workspace-logo": { getWorkspaceLogo: readFeatureData },
    } },
    { file: "../app/workflow/page.tsx", message: /automate follow-ups/, imports: {
      "next/link": {}, "@/components/ui/notification-toast": {}, "@/components/flow-builder": {}, "@/lib/data/workspace-settings": { getWorkspaceSettings: readFeatureData },
      "@/lib/data/flows": {}, "@/lib/data/mailboxes": {}, "@/lib/flow-mailboxes": {}, "@/lib/data/segments": {}, "@/lib/segment-flows": {}, "@/lib/env": {},
    } },
  ];
  for (const { file, message, imports } of pages) {
    const page = load<{ default: (props: { searchParams: Promise<unknown> }) => Promise<ReactElement> }>(file, { ...dependencies, ...imports });
    const html = renderToStaticMarkup(await page.default({ searchParams: Promise.resolve({}) }));
    assert.match(html, /<h1[^>]*>Upgrade to Pro<\/h1>/);
    assert.match(html, message);
    assert.ok(html.includes(`href="/subscribe?workspace=${workspaceId}"`));
  }
});
