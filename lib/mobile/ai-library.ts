import { z } from "zod";
import type { AiPolicy } from "../ai-policy.ts";
import { AiPolicyError, assertAiFeature } from "../ai-policy.ts";
import { assignedAiCustomerIds } from "../ai/customer-access.ts";
import { MAX_CHAT_FILE_BYTES } from "../ai/image-input.ts";
import { withVerifiedMobileMember, type WorkspaceViewer } from "../auth.ts";
import { requireAiFeature } from "../data/ai-settings.ts";
import { DocumentError, documentDownload, getLibraryDocument, listDocuments } from "../data/documents.ts";
import { DOCUMENT_BUCKET, type LibraryDocument } from "../documents.ts";
import { env } from "../env.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { mobileJson } from "./auth.ts";

type Access = { data: AiPolicy["data"]; assigned: Set<string> | null };
const pageSize = 60;
const maxPage = Math.floor(100_000 / pageSize) + 1;
async function libraryAccess(member: WorkspaceViewer): Promise<Access> {
  const policy = await requireAiFeature("chat");
  assertAiFeature(policy, "images");
  const ids = await assignedAiCustomerIds(member, createSupabaseAdmin());
  return { data: policy.data, assigned: ids === null ? null : new Set(ids) };
}

export function attachableDocument(file: LibraryDocument, { data, assigned }: Access) {
  if (file.kind !== "file" || file.deleted_at || file.mime_type === "application/x-filazoo-record" || file.size > MAX_CHAT_FILE_BYTES) return false;
  if (file.source_type && file.source_type !== "invoice" && file.source_type !== "quotation") return false;
  if (file.source_type || file.company_id || file.company || file.purchase_order_id || file.invoice_id) {
    if (!data.customers || (assigned && (!file.company_id || !assigned.has(file.company_id)))) return false;
  }
  if (!data.billing && (file.source_type || file.purchase_order_id || file.invoice_id || ["invoice", "proforma", "payment", "purchase_order", "quotation"].includes(file.category))) return false;
  if (!data.products && (file.product_skus?.length || file.source_type === "quotation" || ["catalog", "datasheet"].includes(file.category))) return false;
  return true;
}

function failure(error: unknown) {
  if (error instanceof DocumentError || error instanceof AiPolicyError) return mobileJson({ error: error.message }, error.status);
  return mobileJson({ error: "Unable to read the workspace library. Try again." }, 503);
}

export async function mobileLibraryPage(request: Request, member: WorkspaceViewer) {
  try {
    const params = new URL(request.url).searchParams;
    const page = z.coerce.number().int().min(1).max(maxPage).safeParse(params.get("page") ?? 1);
    if (!page.success) throw new DocumentError("Choose a valid page.");
    const offset = (page.data - 1) * pageSize;
    const access = await libraryAccess(member);
    const result = await listDocuments(member, new URLSearchParams({
      kind: "file", attachable: "1", offset: String(offset), q: params.get("q")?.slice(0, 200) ?? "",
    }));
    const items = result.documents.filter(file => attachableDocument(file, access)).map(file => ({
      id: file.id, name: file.name, mediaType: file.mime_type, size: file.size,
      ...(file.company && { company: file.company }),
    }));
    return mobileJson({ items, hasMore: page.data < maxPage && offset + pageSize < result.total });
  } catch (error) { return failure(error); }
}

// Only the literal first-party paths emitted by documentDownload are allowed.
// No cookies, bearer tokens, storage credentials or client URLs are forwarded.
async function readFile(request: Request, member: WorkspaceViewer, file: LibraryDocument) {
  const { url } = await documentDownload(member, file.id, true);
  if (file.source_type) {
    const id = z.uuid().parse(file.source_id);
    if (member.role !== "admin") {
      const source = file.source_type === "invoice" ? "invoices" : "catalogs";
      const linked = await createSupabaseAdmin().from(source).select("company_id").eq("id", id).maybeSingle();
      if (linked.error) throw new DocumentError("Unable to verify this file’s customer.", 503);
      if (!file.company_id || linked.data?.company_id !== file.company_id) throw new DocumentError("This file is unavailable for AI chat.", 404);
    }
    const params = { params: Promise.resolve({ id }) };
    return withVerifiedMobileMember(member, async () => {
      if (file.source_type === "invoice" && url === `/api/invoices/${id}/pdf`) {
        const { GET } = await import("../../app/api/invoices/[id]/pdf/route");
        return GET(request, params);
      }
      if (file.source_type === "quotation" && url === `/api/catalogs/${id}/quotation/pdf?download=1`) {
        const { GET } = await import("../../app/api/catalogs/[id]/quotation/pdf/route");
        return GET(request, params);
      }
      if (file.source_type === "quotation" && url === `/api/catalogs/${id}/pdf?download=1`) {
        const { GET } = await import("../../app/api/catalogs/[id]/pdf/route");
        return GET(request, params);
      }
      throw new DocumentError("This library file is unavailable.", 404);
    });
  }
  const signed = new URL(url);
  const storage = new URL(env.NEXT_PUBLIC_SUPABASE_URL!);
  const expectedPath = `${storage.pathname.replace(/\/$/, "")}/storage/v1/object/sign/${DOCUMENT_BUCKET}/${member.workspaceId}/${file.id}`;
  if (signed.origin !== storage.origin || signed.username || signed.password || signed.pathname !== expectedPath) {
    throw new DocumentError("This library file is unavailable.", 404);
  }
  return fetch(signed, { cache: "no-store", redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]) });
}

async function boundedFileBytes(response: Response) {
  if (!response.ok || !response.body) throw new DocumentError("Unable to download this file.", response.status === 403 || response.status === 404 ? response.status : 503);
  const tooLarge = () => new DocumentError("This file exceeds the 3 MB attachment limit.", 413);
  if (Number(response.headers.get("content-length")) > MAX_CHAT_FILE_BYTES) {
    await response.body.cancel();
    throw tooLarge();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_CHAT_FILE_BYTES) { await reader.cancel(); throw tooLarge(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Uint8Array(Buffer.concat(chunks, length));
}

export async function mobileLibraryFile(request: Request, member: WorkspaceViewer, id: string) {
  try {
    const access = await libraryAccess(member);
    const { document } = await getLibraryDocument(member, id);
    if (!attachableDocument(document, access)) throw new DocumentError("This file is unavailable for AI chat.", 404);
    const response = await readFile(request, member, document);
    const bytes = await boundedFileBytes(response);
    const type = response.headers.get("content-type")?.split(";")[0] || document.mime_type;
    return new Response(bytes, { headers: {
      "Content-Type": /^[a-z\d!#$&^_.+-]+\/[a-z\d!#$&^_.+-]+$/i.test(type) ? type : "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.name).replace(/'/g, "%27")}`,
      "Content-Length": String(bytes.byteLength), "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store", Vary: "Authorization, X-Workspace-Id",
    } });
  } catch (error) { return failure(error); }
}
