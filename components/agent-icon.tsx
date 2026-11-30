import type { ComponentPropsWithoutRef } from "react";
import { cn } from "cn";

/** Agent glyph sized for controls, filters, and badges. */
export function AgentIcon({ className, ...props }: ComponentPropsWithoutRef<"svg">) {
  return (
    <svg
      {...props}
      aria-hidden="true"
      className={cn("size-4 shrink-0 align-middle text-ai-foreground", className)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <rect x="3.5" y="5" width="17" height="14" rx="5" />
      <path d="M9 10.5v3m6-3v3" />
    </svg>
  );
}
