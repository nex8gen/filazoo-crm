import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load<T>(file: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}): T {
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const jsx = (type: unknown, props: object) => ({ type, props });
  vm.runInNewContext(source, {
    ...globals, exports,
    require: (name: string) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      assert.ok(name in dependencies, name);
      return dependencies[name];
    },
  });
  return exports as T;
}

test("account preferences show recovery only for a transient session failure", async () => {
  class WorkspaceSessionUnavailableError extends Error {}
  let failure: Error = new WorkspaceSessionUnavailableError("Connection dropped");
  const WorkspaceSessionRecovery = Symbol("WorkspaceSessionRecovery");
  const { AccountPreferences } = load<{ AccountPreferences: (props: object) => Promise<{ type: unknown; props: object }> }>(
    "../components/account-preferences.tsx", {
      "@/lib/auth": { getViewer: async () => { throw failure; }, getWorkspaceViewer: async () => null, WorkspaceSessionUnavailableError },
      "@/lib/user-preferences": {},
      "@/lib/table-column-preferences": {},
      "./preferences-provider": {},
      "./workspace-memory": {},
      "./table-columns-provider": {},
      "./workspace-navigation": {},
      "./workspace-error-boundary": { WorkspaceSessionRecovery },
    }, { console: { warn() {} } },
  );
  const recovery = await AccountPreferences({ children: "Private workspace" });
  assert.equal(recovery.type, WorkspaceSessionRecovery);
  assert.equal("children" in recovery.props, false);

  failure = new Error("Unrelated render error");
  await assert.rejects(AccountPreferences({ children: "Private workspace" }), error => error === failure);
});

test("workspace recovery attempts one automatic refresh and allows manual retry", () => {
  let refreshes = 0;
  let transition = false;
  let runTimer: (() => void) | undefined;
  let cleanup: (() => void) | undefined;
  const attempted = { current: false };
  const { WorkspaceSessionRecovery } = load<{ WorkspaceSessionRecovery: () => { props: { retry: () => void } } }>(
    "../components/workspace-error-boundary.tsx", {
      "next/error": { catchError: (fallback: unknown) => fallback },
      "next/navigation": { useRouter: () => ({ refresh() { assert.equal(transition, true); refreshes++; } }) },
      react: {
        useRef: () => attempted,
        useEffect: (effect: () => () => void) => { cleanup?.(); cleanup = effect(); },
        useTransition: () => [false, (callback: () => void) => {
          transition = true;
          try { callback(); } finally { transition = false; }
        }],
      },
    }, { window: {
      setTimeout(callback: () => void) { runTimer = callback; return 1; },
      clearTimeout() { runTimer = undefined; },
    } },
  );
  WorkspaceSessionRecovery();
  assert.equal(refreshes, 0);
  assert.ok(runTimer);
  runTimer();
  assert.equal(refreshes, 1);

  const persistentRecovery = WorkspaceSessionRecovery();
  runTimer();
  assert.equal(refreshes, 1);
  persistentRecovery.props.retry();
  assert.equal(refreshes, 2);
  cleanup?.();
  assert.equal(runTimer, undefined);
});
