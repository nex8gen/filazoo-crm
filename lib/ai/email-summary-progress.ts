import type { ResearchSource } from "./customer-research.ts";
import type { EmailSummary } from "./email-summary.ts";

export const emailSummaryStreamType = "application/x-ndjson";

export type EmailSummaryProgress = {
  stage: "email" | "company" | "products" | "next-step";
  email?: Pick<EmailSummary, "title" | "summary" | "keyPoints">;
  sources?: ResearchSource[];
  queries?: string[];
  company?: Pick<EmailSummary, "companyFindings" | "research">;
  productMatches?: Pick<EmailSummary, "products" | "productRecommendations" | "productMatchStatus" | "unresolvedProducts">;
};

export type EmailSummaryStreamEvent =
  | { type: "summary-progress"; progress: EmailSummaryProgress }
  | { type: "result"; status: number; data: unknown };

type Report = (progress: EmailSummaryProgress) => void;

/** Cached results and errors raised before analysis begins keep their HTTP status. */
export function withEmailSummaryProgress(
  request: Request,
  run: (report: Report | undefined) => Promise<Response>,
  after: (work: () => Promise<void>) => void,
) {
  if (!request.headers.get("accept")?.includes(emailSummaryStreamType)) return run(undefined);

  const response = Promise.withResolvers<Response>();
  const finished = Promise.withResolvers<void>();
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let started = false;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
    cancel() { cancelled = true; },
  });
  const emit = (event: EmailSummaryStreamEvent) => {
    if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
  };
  const report: Report = progress => {
    if (!started) {
      // Preserve the saved assessment when the reader navigates away mid-stream.
      after(() => finished.promise);
      started = true;
      response.resolve(new Response(stream, { headers: {
        "Content-Type": `${emailSummaryStreamType}; charset=utf-8`,
        "Cache-Control": "private, no-store, no-transform",
        "Content-Encoding": "identity",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
      } }));
    }
    emit({ type: "summary-progress", progress });
  };
  void run(report).then(async result => {
    if (!started) response.resolve(result);
    else if (!cancelled) emit({ type: "result", status: result.status, data: await result.json() });
    if (!cancelled) controller.close();
  }).catch(error => {
    if (!started) response.reject(error);
    else if (!cancelled) controller.error(new Error("The email analysis connection ended. Please retry."));
  }).finally(() => finished.resolve());
  return response.promise;
}
