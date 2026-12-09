"use client";

import { LoaderCircle, X } from "lucide-react";

export function EmailAiDraftSkeleton() {
  return (
    <div aria-hidden="true" className="email-ai-draft-skeleton space-y-2.5">
      <div className="h-2.5 w-1/3" />
      <div className="h-2.5 w-full" />
      <div className="h-2.5 w-11/12" />
      <div className="h-2.5 w-2/3" />
    </div>
  );
}

/** Progress and recoverable errors belong beside the draft they describe. */
export function EmailReplyStatus({ progress, error, onCancel, onRetry, onDismiss }: {
  progress: string | null;
  error: string | null;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  if (!progress && !error) return null;
  if (progress) return (
    <div className="min-h-40 py-4">
      <div className="flex items-center gap-2.5 text-xs text-ai-foreground">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
        <p role="status" className="min-w-0 flex-1 break-words font-medium leading-5">{progress}</p>
        <button type="button" onClick={onCancel} className="shrink-0 rounded-md px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground">Cancel</button>
      </div>
      <div className="mt-4 max-w-lg">
        <EmailAiDraftSkeleton />
      </div>
    </div>
  );
  return (
    <div className="mt-2 flex items-start gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
      <p role="alert" className="min-w-0 flex-1 break-words leading-5 text-destructive">{error}</p>
      <button type="button" onClick={onRetry} className="shrink-0 rounded px-1 py-0.5 font-medium hover:bg-muted">Try again</button>
      <button type="button" onClick={onDismiss} aria-label="Dismiss reply error" className="shrink-0 rounded p-1 hover:bg-muted"><X aria-hidden="true" className="size-3.5" /></button>
    </div>
  );
}
