"use client";

import { useState } from "react";
import { CircleAlert, Copy, RotateCcw } from "lucide-react";
import { cn } from "cn";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { createAiFailureDiagnostic, localizeAiFailure, readAiFailureDiagnostic, type AiFailureDiagnostic } from "@/lib/ai/failure";

export function AiFailure({ diagnostic, onRetry, retryDisabled, signInHref, note, className }: {
  diagnostic: AiFailureDiagnostic;
  onRetry?: () => void;
  retryDisabled?: boolean;
  signInHref?: string;
  note?: string;
  className?: string;
}) {
  const { language } = useLanguage();
  const { message, action, code, reference, retryable } = localizeAiFailure(readAiFailureDiagnostic(diagnostic) ?? createAiFailureDiagnostic("unknown"), language);
  const zh = language === "zh-CN";
  const [copyStatus, setCopyStatus] = useState<"copied" | "manual" | null>(null);

  async function copyDetails() {
    const details = reference ? `AI error code: ${code}\nReference: ${reference}` : `AI error code: ${code}`;
    try {
      await navigator.clipboard.writeText(details);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  }

  return <div className={cn("min-w-0 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground", className)}>
    <div className="flex items-start gap-2" role="alert" data-no-translate>
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="font-medium">{message}</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{action}</p>
        {note ? <p className="mt-1 text-xs leading-5 text-muted-foreground">{note}</p> : null}
      </div>
    </div>
    {signInHref || (retryable && onRetry) ? <div className="mt-2 flex flex-wrap items-center gap-2" data-no-translate>
      {signInHref ? <a className="text-xs font-medium text-ai-foreground underline underline-offset-2" href={signInHref} target="_blank" rel="noopener noreferrer">{zh ? "登录后继续" : "Sign in to continue"}</a> : null}
      {retryable && onRetry ? <Button type="button" variant="outline" size="xs" disabled={retryDisabled} onClick={onRetry}><RotateCcw aria-hidden="true" />{zh ? "重试请求" : "Retry request"}</Button> : null}
    </div> : null}
    <details className="mt-2 text-xs" data-no-translate>
      <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{zh ? "诊断详情" : "Troubleshooting details"}</summary>
      <dl className="mt-2 space-y-1 text-muted-foreground">
        <div className="flex flex-wrap items-baseline gap-x-2"><dt>{zh ? "错误代码" : "Error code"}</dt><dd className="select-text font-mono [overflow-wrap:anywhere]">{code}</dd></div>
        {reference ? <div className="flex flex-wrap items-baseline gap-x-2"><dt>{zh ? "参考编号" : "Reference"}</dt><dd className="select-text font-mono [overflow-wrap:anywhere]">{reference}</dd></div> : null}
      </dl>
      <Button type="button" variant="outline" size="xs" className="mt-2" onClick={() => void copyDetails()}><Copy aria-hidden="true" />{zh ? "复制诊断详情" : "Copy details"}</Button>
      <p role="status" className={cn("mt-1 text-muted-foreground", !copyStatus && "sr-only")}>{copyStatus === "copied" ? (zh ? "诊断详情已复制" : "Details copied") : copyStatus === "manual" ? (zh ? "无法访问剪贴板，请选中上方详情并手动复制。" : "Clipboard unavailable. Select and copy the details above.") : ""}</p>
    </details>
  </div>;
}
