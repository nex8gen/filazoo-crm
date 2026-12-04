"use client";

import { useCallback, useEffect, useRef } from "react";
import { useReportWebVitals } from "next/web-vitals";

const sessionIdleMs = 30 * 60 * 1000;
const activityIntervalMs = 60 * 1000;
const sessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type WebsitePerformanceKind = "session" | "LCP" | "INP" | "CLS";
type VisitorPreferences = Navigator & { globalPrivacyControl?: boolean };
type Visit = { token: string; seen: boolean };

function optedOut() {
  return navigator.doNotTrack === "1" || (navigator as VisitorPreferences).globalPrivacyControl === true;
}

function readSession(value: string | null, now: number) {
  try {
    const stored = JSON.parse(value ?? "null") as { id?: unknown; activeAt?: unknown } | null;
    if (typeof stored?.id === "string" && sessionIdPattern.test(stored.id) && typeof stored.activeAt === "number"
      && stored.activeAt <= now && now - stored.activeAt < sessionIdleMs) return stored.id;
  } catch { /* Reset a corrupted session. */ }
  return null;
}

function touchSession(workspaceId: string, now: number) {
  const key = `filazoo:website-session:${workspaceId.toLowerCase()}`;
  for (const type of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[type];
      const id = readSession(storage.getItem(key), now) ?? crypto.randomUUID();
      storage.setItem(key, JSON.stringify({ id, activeAt: now }));
      return id;
    } catch { /* Try the next storage option when the browser blocks storage. */ }
  }
  return null;
}

function send(token: string, kind: WebsitePerformanceKind, id: string, value?: number) {
  return fetch("/api/customer/website-performance", {
    method: "POST",
    mode: "same-origin",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    referrerPolicy: "no-referrer",
    keepalive: true,
    body: JSON.stringify({ token, kind, id, value }),
  }).then(response => response.ok).catch(() => false);
}

export function WebsitePerformanceReporter({ workspaceId, token }: { workspaceId: string; token: string }) {
  const visit = useRef<Visit | null>(null);

  useEffect(() => {
    if (optedOut()) return;
    const current: Visit = { token, seen: false };
    visit.current = current;
    let lastActivity = 0;
    let reportedSession: string | null = null;

    function activity() {
      if (document.visibilityState !== "visible" || optedOut()) return;
      current.seen = true;
      const now = Date.now();
      if (now >= lastActivity && now - lastActivity < activityIntervalMs) return;
      lastActivity = now;
      const id = touchSession(workspaceId, now);
      if (!id || id === reportedSession) return;
      reportedSession = id;
      void send(token, "session", id).then(ok => {
        if (!ok && reportedSession === id) reportedSession = null;
      });
    }

    // Published navigation uses document links. Interactions and returning to a
    // tab keep the same anonymous session alive while the visitor uses it.
    activity();
    document.addEventListener("visibilitychange", activity);
    document.addEventListener("click", activity, { capture: true, passive: true });
    document.addEventListener("keydown", activity, { capture: true, passive: true });
    return () => {
      visit.current = null;
      document.removeEventListener("visibilitychange", activity);
      document.removeEventListener("click", activity, true);
      document.removeEventListener("keydown", activity, true);
    };
  }, [token, workspaceId]);

  const report = useCallback<Parameters<typeof useReportWebVitals>[0]>(({ name, id, value }) => {
    const current = visit.current;
    if (!current?.seen || optedOut() || !Number.isFinite(value) || value < 0) return;
    if (name === "LCP" || name === "INP" || name === "CLS") void send(current.token, name, id, value);
  }, []);
  useReportWebVitals(report);
  return null;
}
