"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { AppLanguage } from "@/lib/app-language";
import { createAiFailureDiagnostic, localizeAiFailure, readAiFailureDiagnostic } from "@/lib/ai/failure";
import { readResearchResponse, ResearchResponseError, researchStreamType } from "@/lib/ai/research-progress";
import { fetchWithSessionRecovery } from "@/lib/ai/session-recovery-fetch";
import { notifyAiCreditsChanged } from "@/lib/billing/credit-events";
import type { OwnerHomeReport } from "@/lib/ai/owner-home-report";
import type { HomeReportPrompt } from "@/lib/home-prompts";

export type HomeOwnerAnswer = { prompt: HomeReportPrompt } & (
  | { status: "loading"; progress?: string }
  | { status: "ready"; output: string; report?: OwnerHomeReport }
  | { status: "error"; error: string; retryable: boolean }
  | { status: "stopped" }
);

type HomeReportRequest = { prompt: HomeReportPrompt; controller: AbortController };

function answerFailure(reason: unknown, language: AppLanguage) {
  const response = reason instanceof ResearchResponseError ? reason : undefined;
  const body = response?.body;
  const reported = readAiFailureDiagnostic(body && typeof body === "object" && "diagnostic" in body ? body.diagnostic : undefined);
  const diagnostic = localizeAiFailure(reported ?? createAiFailureDiagnostic(
    response?.status === 401 ? "sign_in" : response?.status === 403 ? "access_denied" :
      response?.status === 400 || response?.status === 413 ? "invalid_input" :
      reason instanceof Error && reason.name === "TimeoutError" ? "timeout" :
      response?.status === 200 || reason instanceof SyntaxError ? "incomplete_output" : "network",
  ), language);
  return { error: diagnostic.message, retryable: diagnostic.retryable };
}

export function useHomeOwnerAnswer(assignedCustomerSnapshotAt?: string) {
  const [answer, setAnswer] = useState<HomeOwnerAnswer | null>(null);
  const pending = useRef<HomeReportRequest | null>(null);

  const cancel = useCallback(() => {
    const request = pending.current;
    pending.current = null;
    request?.controller.abort();
    return request;
  }, []);

  const stop = useCallback(() => {
    const request = cancel();
    if (request) setAnswer({ prompt: request.prompt, status: "stopped" });
  }, [cancel]);
  useLayoutEffect(() => () => {
    // Activity preserves hidden pages. Require a fresh report before showing BD customer data again.
    if (assignedCustomerSnapshotAt) {
      cancel();
      setAnswer(null);
    } else stop();
  }, [assignedCustomerSnapshotAt, cancel, stop]);

  function clear() {
    cancel();
    setAnswer(null);
  }

  async function run(prompt: HomeReportPrompt, mode: "chat" | "agent", language: AppLanguage) {
    cancel();
    const request = { prompt, controller: new AbortController() };
    pending.current = request;
    setAnswer({ prompt, status: "loading" });

    function progress(label: string) {
      if (pending.current === request) setAnswer({ prompt, status: "loading", progress: label });
    }

    try {
      const response = await fetchWithSessionRecovery("/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: researchStreamType },
        signal: request.controller.signal,
        body: JSON.stringify({
          ...("role" in prompt ? { bdHome: true } : { ownerHome: true }),
          mode: mode === "agent" ? "work" : "analyze",
          language,
          approvalMode: "ask",
          pathname: "/",
          pageLabel: "Home",
          pageText: "",
          messages: [{ role: "user", content: "group" in prompt && language === "zh-CN" ? prompt.labelZh : prompt.prompt }],
        }),
      }, { onRetry: () => progress("Reconnecting to your workspace… Your request will continue automatically.") });
      if (pending.current !== request) return;
      if (!response.ok) throw new ResearchResponseError(response.status, await response.json().catch(() => null));

      const result = await readResearchResponse<{ output?: unknown; ownerHomeReport?: unknown }>(response, () => {}, steps => {
        const active = steps.findLast(step => step.status === "active");
        if (active) progress(active.label);
      });
      if (typeof result?.output !== "string" || !result.output.trim()) throw new ResearchResponseError(200, result);
      if (pending.current !== request) return;
      const parsedReport = result.ownerHomeReport
        ? await import("@/lib/ai/owner-home-report").then(({ ownerHomeReportSchema }) => ownerHomeReportSchema.safeParse(result.ownerHomeReport)).catch(() => undefined)
        : undefined;
      if (pending.current === request) setAnswer({ prompt, status: "ready", output: result.output, ...(parsedReport?.success ? { report: parsedReport.data } : {}) });
    } catch (reason) {
      if (pending.current === request) setAnswer({ prompt, status: "error", ...answerFailure(reason, language) });
    } finally {
      if (pending.current === request) pending.current = null;
      notifyAiCreditsChanged();
    }
  }

  return { answer, run, stop, clear };
}
