"use client";

import { catchError, type ErrorInfo } from "next/error";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

function WorkspaceUnavailable({ retry, retrying = false }: { retry: () => void; retrying?: boolean }) {
  return (
    <main className="grid min-h-svh place-items-center bg-background p-6 text-foreground">
      <div role="alert" className="max-w-sm space-y-4 text-center">
        <h1 className="text-xl font-semibold">Workspace temporarily unavailable</h1>
        <p className="text-sm text-muted-foreground">We could not load your workspace. Check your connection and try again.</p>
        <button type="button" onClick={retry} disabled={retrying} className="rounded-md bg-action px-4 py-2 text-sm font-medium text-action-foreground hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action-ring">{retrying ? "Reconnecting…" : "Try again"}</button>
      </div>
    </main>
  );
}

function WorkspaceErrorFallback(_props: object, { retry }: ErrorInfo) {
  return <WorkspaceUnavailable retry={retry} />;
}

export const WorkspaceErrorBoundary = catchError(WorkspaceErrorFallback);

export function WorkspaceSessionRecovery() {
  const router = useRouter();
  const [retrying, startTransition] = useTransition();
  // A refresh that still fails reuses this component, so it gets one automatic try.
  const attempted = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (attempted.current) return;
      attempted.current = true;
      startTransition(() => router.refresh());
    }, 1_000);
    return () => window.clearTimeout(timer);
  }, [router]);

  function retry() {
    attempted.current = true;
    startTransition(() => router.refresh());
  }

  return <WorkspaceUnavailable retry={retry} retrying={retrying} />;
}
