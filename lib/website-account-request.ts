import "server-only";
import { PortalError } from "./data/customer-portal";

export function checkWebsiteAccountOrigin(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  const origin = URL.parse(`${url.protocol}//${host}`)?.origin;
  const site = request.headers.get("sec-fetch-site");
  if (!origin || request.headers.get("origin") !== origin || (site && site !== "same-origin")) {
    throw new PortalError("Invalid request origin.", 403);
  }
}

export function readWebsiteAccountBody(request: Request) {
  return readWebsiteJsonBody(request, { maxBytes: 4096, invalid: "Enter valid account details.", tooLong: "Account details are too long." });
}

export async function readWebsiteJsonBody(request: Request, { maxBytes, invalid, tooLong }: { maxBytes: number; invalid: string; tooLong: string }) {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json" || !request.body) {
    throw new PortalError(invalid);
  }
  if (Number(request.headers.get("content-length")) > maxBytes) throw new PortalError(tooLong, 413);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new PortalError(tooLong, 413);
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown;
  } catch (error) {
    if (error instanceof PortalError) throw error;
    throw new PortalError(invalid);
  } finally {
    reader.releaseLock();
  }
}
