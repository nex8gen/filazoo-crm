import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import * as policyRules from "../lib/ai-policy.ts";
import type { mobileLibraryFile, mobileLibraryPage } from "../lib/mobile/ai-library.ts";
import type { WorkspaceViewer } from "../lib/auth.ts";

test("library lists only usable workspace files and rechecks scope and actual bytes on download", async () => {
  const member: WorkspaceViewer = { id: "staff", workspaceId: "workspace", workspaceName: "CRM", role: "operator", displayName: null, email: null, ownerId: "owner", subscriptionActive: true };
  const base = { id: "0366c41a-c2c6-42a9-a1c1-8c880e32b733", name: "notes.txt", company_id: "mine", company: "Fable Paper", mime_type: "text/plain", size: 8, kind: "file", source_id: null as string | null, source_type: null as string | null };
  let selected = base;
  let allowedIds: string[] = ["mine"];
  const policy = policyRules.defaultAiPolicy();
  let calls = 0;
  let bytes = 8;
  const origin = "https://workspace.supabase.test";
  const valid = `${origin}/storage/v1/object/sign/workspace-documents/workspace/${base.id}?token=test`;
  let signed = valid;
  class DocumentError extends Error {
    status: number;
    constructor(message: string, status = 400) { super(message); this.status = status; }
  }
  const bindings: Record<string, unknown> = {
    zod: { z }, "../ai-policy.ts": policyRules, "../ai/image-input.ts": { MAX_CHAT_FILE_BYTES: 3_000_000 },
    "../data/ai-settings.ts": { requireAiFeature: async () => { policyRules.assertAiFeature(policy, "chat"); return policy; } },
    "../ai/customer-access.ts": { assignedAiCustomerIds: async () => allowedIds },
    "../supabase/admin.ts": { createSupabaseAdmin: () => ({ from: (table: string) => {
      assert.equal(table, "invoices");
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { company_id: "reassigned" } }) }) }) };
    } }) }, "../documents.ts": { DOCUMENT_BUCKET: "workspace-documents" },
    "../env.ts": { env: { NEXT_PUBLIC_SUPABASE_URL: origin } }, "../auth.ts": {},
    "./auth.ts": { mobileJson: (body: unknown, status = 200) => Response.json(body, { status }) },
    "../data/documents.ts": {
      DocumentError, getLibraryDocument: async () => ({ document: selected }), documentDownload: async () => ({ url: signed }),
      listDocuments: async (_member: WorkspaceViewer, params: URLSearchParams) => {
        assert.deepEqual(Object.fromEntries(params), { attachable: "1", kind: "file", q: "notes", offset: "60" });
        return { total: 180, documents: [base, { ...base, id: "shared", company: "", company_id: null }, { ...base, company_id: "other", company: "Private customer" }, { ...base, company: "Unverified", company_id: null },
          { ...base, kind: "template" }, { ...base, size: 3_000_001 }, { ...base, deleted_at: "2026-01-01" }] };
      },
    },
  };
  const source = readFileSync(new URL("../lib/mobile/ai-library.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const handlers = {} as { mobileLibraryFile: typeof mobileLibraryFile; mobileLibraryPage: typeof mobileLibraryPage };
  vm.runInNewContext(compiled, { exports: handlers, require: (name: string) => bindings[name], URL, URLSearchParams, Response, Buffer, Uint8Array, AbortSignal,
    fetch: async (url: URL, init: RequestInit) => {
      assert.equal(url.href, valid); assert.equal(init.redirect, "error"); calls++;
      return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "text/plain" } });
    },
  });
  const req = new Request("https://crm.test/api/mobile/v1/ai/library?q=notes&page=2&view=trash");
  const list = () => handlers.mobileLibraryPage(req, member);
  const download = () => handlers.mobileLibraryFile(req, member, base.id);
  assert.deepEqual(await (await list()).json(), { items: [
    { id: base.id, name: "notes.txt", company: "Fable Paper", mediaType: "text/plain", size: 8 },
    { id: "shared", name: "notes.txt", mediaType: "text/plain", size: 8 },
  ], hasMore: true });
  allowedIds = [];
  assert.equal((await download()).status, 404);
  allowedIds = ["mine"];
  signed = "https://outside.test/document";
  assert.equal((await download()).status, 404);
  signed = valid.replace("/workspace/", "/other-workspace/");
  assert.equal((await download()).status, 404);
  assert.equal(calls, 0);
  signed = valid;
  const file = await download();
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "text/plain");
  assert.equal((await file.arrayBuffer()).byteLength, 8);
  selected = { ...base, source_type: "invoice", source_id: base.id };
  assert.equal((await download()).status, 404);
  selected = base;
  bytes = 3_000_001;
  assert.equal((await download()).status, 413);
  selected = { ...base, size: 3_000_001 };
  assert.equal((await download()).status, 404);
  policy.features.images = false;
  assert.equal((await download()).status, 403);
  assert.equal((await list()).status, 403);
});
