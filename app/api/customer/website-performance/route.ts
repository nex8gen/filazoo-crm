import { isIP } from "node:net";
import { z } from "zod";
import { recordWebsitePerformance } from "@/lib/data/website-performance";
import { verifyWebsitePerformanceToken, websitePerformanceRateKey } from "@/lib/website-performance-token";

const maximumBodyBytes = 1024;
const token = z.string().max(160);
const metricId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const measurement = z.discriminatedUnion("kind", [
  z.strictObject({ token, kind: z.literal("session"), id: z.uuidv4().transform(id => id.toLowerCase()) }),
  z.strictObject({ token, kind: z.enum(["LCP", "INP"]), id: metricId, value: z.number().min(0).max(600_000) }),
  z.strictObject({ token, kind: z.literal("CLS"), id: metricId, value: z.number().min(0).max(100) }),
]);

function respond(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function readPayload(request: Request): Promise<{ data: unknown } | Response> {
  if (Number(request.headers.get("content-length")) > maximumBodyBytes) return respond(413);
  const reader = request.body?.getReader();
  if (!reader) return respond(400);
  const buffer = new Uint8Array(maximumBodyBytes);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maximumBodyBytes) {
        void reader.cancel().catch(() => undefined);
        return respond(413);
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
    return { data: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size))) as unknown };
  } catch {
    return respond(400);
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  const fetchSite = request.headers.get("sec-fetch-site");
  const requestOrigin = `${url.protocol}//${host}`;
  if (!URL.canParse(requestOrigin) || request.headers.get("origin") !== new URL(requestOrigin).origin || (fetchSite && fetchSite !== "same-origin")) return respond(403);
  if (request.headers.get("sec-gpc") === "1" || request.headers.get("dnt") === "1") return respond(204);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return respond(415);

  const body = await readPayload(request);
  if (body instanceof Response) return body;
  const parsed = measurement.safeParse(body.data);
  if (!parsed.success) return respond(400);

  try {
    const { token: ticket, ...event } = parsed.data;
    const grant = verifyWebsitePerformanceToken(ticket, host);
    if (!grant) return respond(403);

    // Vercel supplies the visitor address. On other hosts use the verified grant,
    // not a forwarding header that a visitor can forge.
    const ip = process.env.VERCEL === "1" ? (request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-forwarded-for"))?.trim() : undefined;
    const rateKey = websitePerformanceRateKey(grant.workspaceId, ip && isIP(ip) ? ip : grant.nonce);
    const accepted = await recordWebsitePerformance(grant.workspaceId, event, rateKey);
    return respond(accepted ? 204 : 429);
  } catch {
    return respond(503);
  }
}
