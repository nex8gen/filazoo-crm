import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { customerPortalSecret } from "./customer-portal-links";
import { portalRequestHost } from "./portal-domains";
import { workspaceIdSchema } from "./workspaces";

const ticketLifetimeSeconds = 24 * 60 * 60;
const ticketPattern = /^([a-f0-9-]{36})\.(\d{10,12})\.([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/;

function ticketSignature(workspaceId: string, hostname: string, expiresAt: number, nonce: string) {
  return createHmac("sha256", customerPortalSecret())
    .update(JSON.stringify(["website-performance-v1", workspaceId, hostname, expiresAt, nonce]))
    .digest("base64url");
}

/** Issue only while rendering a validated, published workspace website. */
export function mintWebsitePerformanceToken(workspaceId: string, host: string): string {
  const id = workspaceIdSchema.parse(workspaceId).toLowerCase();
  const hostname = portalRequestHost(host);
  if (!hostname) throw new Error("Website performance requires a valid host.");
  const expiresAt = Math.floor(Date.now() / 1000) + ticketLifetimeSeconds;
  const nonce = randomUUID();
  return `${id}.${expiresAt}.${nonce}.${ticketSignature(id, hostname, expiresAt, nonce)}`;
}

export function verifyWebsitePerformanceToken(token: string, host: string) {
  const hostname = portalRequestHost(host);
  const ticket = ticketPattern.exec(token);
  if (!hostname || !ticket) return null;
  const [, workspaceId, expiry, nonce, signature] = ticket;
  const expiresAt = Number(expiry);
  if (expiresAt <= Math.floor(Date.now() / 1000) || !workspaceIdSchema.safeParse(workspaceId).success) return null;
  const expected = ticketSignature(workspaceId, hostname, expiresAt, nonce);
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? { workspaceId, nonce } : null;
}

/** Keep any network address used for throttling out of telemetry storage. */
export function websitePerformanceRateKey(workspaceId: string, source: string): string {
  return createHmac("sha256", customerPortalSecret())
    .update(JSON.stringify(["website-performance-rate-v1", workspaceId, source]))
    .digest("hex");
}
