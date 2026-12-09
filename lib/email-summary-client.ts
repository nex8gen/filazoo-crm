import { parseEmailSummary } from "./ai/email-summary.ts";
import { emailSummaryStreamType, type EmailSummaryProgress, type EmailSummaryStreamEvent } from "./ai/email-summary-progress.ts";
import { ResearchResponseError } from "./ai/research-progress.ts";
import { notifyAiCreditsChanged } from "./billing/credit-events.ts";

type EmailSummaryPayload = { ok?: boolean; pending?: boolean; output?: string; cached?: boolean; generatedAt?: string };

async function readEmailSummaryResponse(response: Response, onProgress?: (progress: EmailSummaryProgress) => void) {
  if (!response.headers.get("content-type")?.includes(emailSummaryStreamType)) {
    return { status: response.status, data: await response.json().catch(() => null) as EmailSummaryPayload | null };
  }
  const interrupted = () => new Error("The analysis connection ended before the answer was complete. Please retry.");
  if (!response.body) throw interrupted();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const consume = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as EmailSummaryStreamEvent;
    if (event.type === "summary-progress") onProgress?.(event.progress);
    if (event.type === "result") return { status: event.status, data: event.data as EmailSummaryPayload | null };
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const result = consume(buffer.slice(0, newline));
        if (result) return result;
        buffer = buffer.slice(newline + 1);
      }
      if (buffer.length > 1_000_000) throw new Error("The analysis response was too large. Please retry.");
      if (done) {
        const result = consume(buffer);
        if (result) return result;
        throw interrupted();
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Every reopen rechecks current server access. The server shares an in-flight generation. */
export async function requestEmailSummary(body: string, refresh = false, fetcher: typeof fetch = fetch, onProgress?: (progress: EmailSummaryProgress) => void) {
  const input = JSON.parse(body);
  try {
    const signal = AbortSignal.timeout(120_000);
    let refreshSummary = refresh;
    while (true) {
      const response = await fetcher("/api/email/assist", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: emailSummaryStreamType },
        body: JSON.stringify({ ...input, refreshSummary }), signal,
      });
      const { status, data } = await readEmailSummaryResponse(response, onProgress);
      if (status === 202 && data?.pending) {
        // Another server owns the generation. Poll for its saved result only.
        refreshSummary = false;
        await new Promise<void>((resolve, reject) => {
          signal.throwIfAborted();
          const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
          const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, 2000);
          signal.addEventListener("abort", onAbort, { once: true });
        });
        continue;
      }
      if (status < 200 || status >= 300 || !data?.ok || typeof data.output !== "string") {
        throw new ResearchResponseError(status, data ?? { error: "Unable to load the analysis. Check your connection and sign in again if your session expired." });
      }
      return { summary: parseEmailSummary(data.output), cached: data.cached === true, generatedAt: data.generatedAt };
    }
  } finally {
    notifyAiCreditsChanged();
  }
}
