import "server-only";
import { PortalError } from "./data/customer-portal";

const maxBodyBytes = 4096;

export function checkWebsiteAccountOrigin(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  const origin = URL.parse(`${url.protocol}//${host}`)?.origin;
  const site = request.headers.get("sec-fetch-site");
  if (!origin || request.headers.get("origin") !== origin || (site && site !== "same-origin")) {
    throw new PortalError("Invalid request origin.", 403);
  }
}

export async function readWebsiteAccountBody(request: Request) {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json" || !request.body) {
    throw new PortalError("Enter valid account details.");
  }
  if (Number(request.headers.get("content-length")) > maxBodyBytes) throw new PortalError("Account details are too long.", 413);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        throw new PortalError("Account details are too long.", 413);
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown;
  } catch (error) {
    if (error instanceof PortalError) throw error;
    throw new PortalError("Enter valid account details.");
  } finally {
    reader.releaseLock();
  }
}
