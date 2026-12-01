import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import { AiPolicyError, defaultAiPolicy, restrictedAiContext } from "../lib/ai-policy.ts";
import type { ResponseSection } from "../lib/ai/response-presentation.ts";
import { replyCsv } from "../lib/ai/reply-csv.ts";
import * as replyFiles from "../lib/ai/reply-files.ts";
import { InvalidReplyPdfImage } from "../lib/ai/reply-pdf.ts";
import * as replyPdfDocument from "../lib/ai/reply-pdf-document.ts";

const conversationId = "15693adc-0bdf-4617-b214-000000000001";
const requestId = "15693adc-0bdf-4617-b214-000000000002";
const otherRequest = "15693adc-0bdf-4617-b214-000000000003";
const viewer = { id: "user", role: "bd_manager", workspaceId: "workspace" };
const title = "Task report";
const output = "Review the quote and check availability.";
const section: ResponseSection = {
  id: "tasks", title, description: "Tasks assigned to you", emptyMessage: "No tasks", metrics: [],
  columns: [{ key: "task", label: "Task" }],
  rows: [{ id: "task-1", title: "Review quote", subtitle: "Assigned to you", status: "Open", tone: "neutral", cells: { task: "Review quote" } }],
};
const presentation = { version: 1, capturedAt: "2026-12-01T09:00:00.000Z", sections: [section] };
const defaultReply: { output: string; presentation: typeof presentation; replyFiles: replyFiles.ReplyFiles } = {
  output, presentation, replyFiles: { requestId, title, formats: ["pdf", "csv"] },
};
const routeCode = ts.transpileModule(readFileSync(new URL("../app/api/ai/history/[id]/files/route.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

class HistoryError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

function fixture({ signedIn = true, accessRevoked = false, restricted = false, exportsDenied = false, mode = "agent", reply = defaultReply, status = "completed" } = {}) {
  let activeViewer: typeof viewer | undefined;
  const features: string[] = [];
  const filters: Record<string, string>[] = [];
  const csvInputs: Array<{ text: string; section?: ResponseSection }> = [];
  const pdfInputs: Array<{ title: string; text: string }> = [];
  const richPdfInputs: Array<{ document: replyPdfDocument.ReplyPdfDocument; title: string }> = [];
  const dependencies: Record<string, unknown> = {
    zod: { z },
    "@/lib/auth": { getWorkspaceViewer: async () => signedIn ? viewer : null },
    "@/lib/workspace-context": { withWorkspaceViewer: async (actor: typeof viewer, work: () => Promise<Response>) => {
      activeViewer = actor;
      try { return await work(); }
      finally { activeViewer = undefined; }
    } },
    "@/lib/ai/chat-history-server": { HistoryError, ownedConversation: async (id: string, actor: typeof viewer) => {
      assert.equal(activeViewer, viewer);
      assert.equal(actor, viewer);
      if (accessRevoked || id !== conversationId) throw new HistoryError("Conversation unavailable for your current account and role.", 404);
      return { id, mode };
    } },
    "@/lib/data/ai-settings": { requireAiFeature: async (feature: string) => {
      assert.equal(activeViewer, viewer);
      features.push(feature);
      const policy = defaultAiPolicy();
      if (restricted) policy.data.customers = false;
      if (exportsDenied) policy.actions.exports = "deny";
      return policy;
    } },
    "@/lib/ai-policy": { AiPolicyError, restrictedAiContext },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({ from(table: string) {
      assert.equal(activeViewer, viewer);
      assert.equal(table, "ai_chat_turns");
      const selected: Record<string, string> = {};
      filters.push(selected);
      return {
        select(columns: string) { assert.equal(columns, "response"); return this; },
        eq(column: string, value: string) { selected[column] = value; return this; },
        async maybeSingle() {
          const matches = selected.conversation_id === conversationId && selected.request_id === requestId && selected.status === status;
          return { data: matches ? { response: reply } : null, error: null };
        },
      };
    } }) },
    "@/lib/ai/reply-files": replyFiles,
    "@/lib/ai/reply-pdf-document": replyPdfDocument,
    "@/lib/ai/reply-csv": { replyCsv: (text: string, source?: ResponseSection) => { csvInputs.push({ text, section: source }); return replyCsv(text, source); } },
    "@/lib/ai/reply-pdf": { InvalidReplyPdfImage, renderReplyPdf: async (input: { title: string; text: string }) => {
      pdfInputs.push(input);
      return new TextEncoder().encode("%PDF-1.7");
    }, renderReplyPdfDocument: async (document: replyPdfDocument.ReplyPdfDocument, title: string) => {
      richPdfInputs.push({ document, title });
      return new TextEncoder().encode("%PDF-1.7");
    } },
  };
  type Route = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  const exports = {} as Record<"GET" | "POST", Route>;
  vm.runInNewContext(routeCode, { exports, Response, URL, Uint8Array, TextDecoder, require: (name: string) => {
    if (!(name in dependencies)) throw new Error(`Unexpected import: ${name}`);
    return dependencies[name];
  } });
  const get = (id = conversationId, turn = requestId, format = "pdf", source?: string) => {
    const query = new URLSearchParams({ requestId: turn, format, ...(source ? { source } : {}) });
    return exports.GET(new Request(`https://crm.test/api/ai/history/${id}/files?${query}`), { params: Promise.resolve({ id }) });
  };
  const post = (body: unknown, { id = conversationId, turn = requestId, format = "pdf", origin = "https://crm.test" } = {}) => {
    const query = new URLSearchParams({ requestId: turn, format });
    const request = new Request(`https://crm.test/api/ai/history/${id}/files?${query}`, {
      method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return exports.POST(request, { params: Promise.resolve({ id }) });
  };
  return { features, filters, csvInputs, pdfInputs, richPdfInputs, get, post };
}

test("reply files reject unsigned users and invalid identifiers or formats", async () => {
  const unsigned = fixture({ signedIn: false });
  assert.equal((await unsigned.get()).status, 401);
  assert.deepEqual(unsigned.filters, []);

  const invalid = fixture();
  assert.equal((await invalid.get("bad-id")).status, 400);
  assert.equal((await invalid.get(conversationId, "bad-request")).status, 400);
  assert.equal((await invalid.get(conversationId, requestId, "html")).status, 400);
  assert.deepEqual(invalid.filters, []);
});

test("reply files fail closed when assignments or AI policy change", async () => {
  for (const [options, status] of [[{ accessRevoked: true }, 404], [{ mode: "customer" }, 404], [{ restricted: true }, 403], [{ exportsDenied: true }, 403]] as const) {
    const mock = fixture(options);
    const response = await mock.get();
    assert.equal(response.status, status);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(mock.filters, []);
    assert.deepEqual(mock.pdfInputs, []);
  }
});

test("reply downloads must match a completed turn and its own file manifest", async () => {
  assert.equal((await fixture().get(conversationId, otherRequest)).status, 404);
  assert.equal((await fixture({ status: "pending" }).get()).status, 404);
  assert.equal((await fixture({ reply: { ...defaultReply, replyFiles: { requestId: otherRequest, title, formats: ["pdf"] } } }).get()).status, 404);
  assert.equal((await fixture({ reply: { ...defaultReply, replyFiles: { requestId, title, formats: ["csv"] } } }).get()).status, 404);
});

test("authorized Chat and Agent replies deliver real attachment types", async () => {
  const chat = fixture({ mode: "chat" });
  const csv = await chat.get(conversationId, requestId, "csv");
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get("Content-Type"), "text/csv; charset=utf-8");
  assert.equal(csv.headers.get("Content-Disposition"), 'attachment; filename="task-report.csv"');
  assert.equal(await csv.text(), '"Task"\r\n"Review quote"');
  assert.deepEqual(chat.features, ["chat"]);
  assert.deepEqual(chat.csvInputs, [{ text: output, section }]);

  const agent = fixture();
  const pdf = await agent.get();
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("Cache-Control"), "private, no-store");
  assert.equal(pdf.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(pdf.headers.get("Content-Type"), "application/pdf");
  assert.equal(pdf.headers.get("Content-Disposition"), 'attachment; filename="task-report.pdf"');
  assert.match(await pdf.text(), /^%PDF-/);
  assert.deepEqual(agent.features, ["agent"]);
  assert.deepEqual(agent.filters, [{ conversation_id: conversationId, request_id: requestId, status: "completed" }]);
  assert.deepEqual(agent.pdfInputs.map(value => ({ ...value })), [{ title, text: output }]);
});

test("a new CSV report uses its own table instead of unrelated CRM evidence", async () => {
  const generated = "# Packing checklist\n\n| Item | Count |\n| --- | --- |\n| Boxes | 4 |";
  const mock = fixture({ reply: { ...defaultReply, output: generated, replyFiles: { requestId, title, formats: ["csv"], csvSource: "reply" } } });
  const response = await mock.get(conversationId, requestId, "csv");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '"Item","Count"\r\n"Boxes","4"');
  assert.deepEqual(mock.csvInputs, [{ text: generated, section: undefined }]);
});

test("PDF editor loads the original source and renders a separate copy", async () => {
  const original = `# ${title}\n\n${output}`;
  const mock = fixture({ reply: { ...defaultReply, output: original } });
  const source = await mock.get(conversationId, requestId, "pdf", "1");
  assert.equal(source.status, 200);
  assert.equal(source.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await source.json(), { title, text: output });
  assert.deepEqual(mock.pdfInputs, []);

  const edited = { title: "Updated report", text: "## Follow-up\nReview the revised quote." };
  const copy = await mock.post(edited);
  assert.equal(copy.status, 200);
  assert.equal(copy.headers.get("Cache-Control"), "private, no-store");
  assert.equal(copy.headers.get("Content-Type"), "application/pdf");
  assert.equal(copy.headers.get("Content-Disposition"), 'attachment; filename="updated-report.pdf"');
  assert.match(await copy.text(), /^%PDF-/);
  assert.equal((await mock.get()).status, 200);
  assert.deepEqual(mock.pdfInputs.map(value => ({ ...value })), [edited, { title, text: original }]);
});

test("PDF source and copy enforce the same authorization as the original download", async () => {
  const edited = { title, text: "Edited PDF" };
  for (const [options, status] of [[{ signedIn: false }, 401], [{ accessRevoked: true }, 404], [{ mode: "customer" }, 404], [{ restricted: true }, 403], [{ exportsDenied: true }, 403], [{ status: "pending" }, 404]] as const) {
    const mock = fixture(options);
    assert.equal((await mock.get(conversationId, requestId, "pdf", "1")).status, status);
    assert.equal((await mock.post(edited)).status, status);
    assert.deepEqual(mock.pdfInputs, []);
  }
  const mock = fixture();
  assert.equal((await mock.post(edited, { turn: otherRequest })).status, 404);
  assert.equal((await mock.post(edited, { origin: "https://unrelated.test" })).status, 403);
  assert.equal((await mock.post(edited, { format: "csv" })).status, 400);
  assert.equal((await mock.get(conversationId, requestId, "csv", "1")).status, 400);
  assert.equal((await mock.post({ title, text: 123 })).status, 400);
  assert.equal((await mock.post({ title, text: "x".repeat(200_000) })).status, 413);
  assert.deepEqual(mock.pdfInputs, []);
});

test("rich reply PDF source and export use the original guarded file and leave its content intact", async () => {
  const document = { type: "doc", content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Updated plan" }] },
    { type: "paragraph", content: [{ type: "text", text: "Updated body" }] },
  ] } as const;
  const mock = fixture();
  const source = await mock.get(conversationId, requestId, "pdf", "document");
  assert.equal(source.status, 200);
  assert.equal(source.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await source.json(), { document: replyPdfDocument.replyPdfDocumentFromMarkdown({ title, text: output }) });
  const edited = await mock.post({ document });
  assert.equal(edited.status, 200);
  assert.equal(edited.headers.get("Content-Disposition"), 'attachment; filename="updated-plan.pdf"');
  assert.deepEqual(mock.richPdfInputs, [{ document, title }]);
  assert.deepEqual(await (await mock.get(conversationId, requestId, "pdf", "1")).json(), { title, text: output });

  for (const [options, status] of [[{ accessRevoked: true }, 404], [{ restricted: true }, 403], [{ exportsDenied: true }, 403]] as const) {
    const denied = fixture(options);
    assert.equal((await denied.get(conversationId, requestId, "pdf", "document")).status, status);
    assert.equal((await denied.post({ document })).status, status);
    assert.deepEqual(denied.richPdfInputs, []);
  }

  const invalid = fixture();
  assert.equal((await invalid.post({ document: { type: "doc", content: [{ type: "image",
    attrs: { src: "https://example.com/image.png" } }] } })).status, 400);
  assert.equal((await invalid.post({ document: { type: "doc", content: [{ type: "paragraph" }] } })).status, 400);
  assert.deepEqual(invalid.richPdfInputs, []);
});
