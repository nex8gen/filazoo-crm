import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as history from "../lib/ai/chat-history.ts";
import * as fileInput from "../lib/ai/file-input-server.ts";
import { createHistoryListCache } from "../lib/ai/history-list-cache.ts";
import * as projects from "../lib/ai/projects.ts";
import * as emailFiles from "../lib/email-files.ts";

const require = createRequire(import.meta.url);
const projectId = "a0943685-2b93-4e1d-9544-5c4b91699810";
const otherId = "16efbe36-ffb0-4e46-b7c0-9aa12245911b";
const viewer = { id: "actor", workspaceId: "workspace", role: "viewer" };
const origin = "https://crm.test";
const path = "/api/ai/history";
const projectScope = history.conversationScope({ mode: "chat", pathname: "/", projectId });

type ProjectRouteContext = { params: Promise<{ id: string; resourceId?: string }> };
type RouteHandler = (request: Request, context?: ProjectRouteContext) => Promise<Response>;

function loadRoute(source: string, extra: Record<string, unknown>) {
  const dependencies: Record<string, unknown> = {
    "@/lib/auth": { getWorkspaceViewer: async () => viewer },
    "@/lib/workspace-context": { withWorkspaceViewer: (member: typeof viewer, work: () => unknown) => { assert.equal(member, viewer); return work(); } },
    "@/lib/workspace-session-response": {},
    "@/lib/ai/projects": projects,
    "@/lib/ai/chat-history": history,
    "@/lib/ai/file-input-server": fileInput,
    "@/lib/email-files": emailFiles,
    ...extra,
  };
  function compile(file: string) {
    const exports: Record<string, RouteHandler> = {};
    const { outputText } = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    runInNewContext(outputText, {
      exports, require: (name: string) => name.endsWith("/project-request") ? helper : dependencies[name] ?? require(name),
      URL, Response, File, Blob, Buffer,
    });
    return exports;
  }
  const helper = source.includes("/[id]/") ? compile("../app/api/ai/projects/project-request.ts") : undefined;
  return compile(source);
}

const post = (url: string, body: unknown, requestOrigin = origin) => new Request(origin + url, { method: "POST", headers: { origin: requestOrigin }, body: JSON.stringify(body) });

test("creating and listing projects use only the authenticated workspace and owner", async () => {
  const { POST, GET } = loadRoute("../app/api/ai/projects/route.ts", {
    "@/lib/data/ai-projects": {
      createAiProject: (owner: typeof viewer, name: string) => { assert.equal(owner, viewer); assert.equal(name, "Spring launch"); return { id: projectId, name }; },
      listAiProjects: (owner: typeof viewer, offset: number, limit: number) => { assert.equal(owner, viewer); assert.equal(offset, 30); return Array.from({ length: limit + 1 }, () => ({ id: projectId, name: "Spring launch" })); },
    },
  });
  const url = "/api/ai/projects";
  assert.equal((await POST(post(url, { name: "Spring launch" }, "https://other.test"))).status, 403);
  assert.equal((await POST(post(url, { name: "Spring launch", workspaceId: otherId }))).status, 400);
  const created = await POST(post(url, { name: " Spring launch " }));
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { project: { id: projectId, name: "Spring launch" } });
  const listed = await GET(new Request(origin + url + "?offset=30"));
  assert.equal(listed.headers.get("cache-control"), "private, no-store");
  const result = await listed.json();
  assert.equal(result.projects.length, 30);
  assert.equal(result.nextOffset, 60);
});

test("project settings use authenticated scope, validate updates and return no details for other projects", async () => {
  const project = { id: projectId, name: "Spring launch", instructions: "", resources: [] };
  const calls: string[] = [];
  const { GET, PATCH } = loadRoute("../app/api/ai/projects/[id]/route.ts", {
    "@/lib/data/ai-projects": {
      loadAiProjectDetail: (owner: typeof viewer, id: string) => {
        assert.equal(owner, viewer);
        calls.push(id);
        return id === projectId ? project : null;
      },
      updateAiProject: (owner: typeof viewer, id: string, fields: { instructions: string }) => {
        assert.equal(owner, viewer);
        assert.equal(id, projectId);
        calls.push(fields.instructions);
        return { ...project, instructions: fields.instructions };
      },
    },
  });
  const url = origin + "/api/ai/projects/" + projectId;
  const context = { params: Promise.resolve({ id: projectId }) };
  const patch = (body: unknown, source = origin) => PATCH(new Request(url, { method: "PATCH", headers: { origin: source }, body: JSON.stringify(body) }), context);
  assert.equal((await PATCH(new Request(url, { method: "PATCH", body: "x".repeat(80_000) }), context)).status, 413);
  assert.equal((await patch({ instructions: "Try an edit" }, "https://other.test")).status, 403);
  assert.equal((await patch({ instructions: "", user_id: otherId })).status, 400);
  assert.equal((await patch({})).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await GET(new Request(url), { params: Promise.resolve({ id: "invalid-id" }) })).status, 404);
  assert.equal((await GET(new Request(url), { params: Promise.resolve({ id: otherId }) })).status, 404);
  const detail = await GET(new Request(url), context);
  assert.equal(detail.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await detail.json(), { project });
  assert.deepEqual(await (await patch({ instructions: "  Use the approved catalog.  " })).json(), { project: { ...project, instructions: "Use the approved catalog." } });
  assert.deepEqual(calls, [otherId, projectId, "Use the approved catalog."]);
});

test("project sources accept safe link excerpts and readable files and enforce body and source limits", async () => {
  class LimitError extends Error {}
  const calls: Record<string, unknown>[] = [];
  const { POST } = loadRoute("../app/api/ai/projects/[id]/resources/route.ts", {
    "@/lib/data/ai-projects": {
      AiProjectResourceLimitError: LimitError,
      addAiProjectResource: (owner: typeof viewer, id: string, fields: Record<string, unknown>) => {
        assert.equal(owner, viewer);
        assert.equal(id, projectId);
        if (fields.name === "Full project") throw new LimitError();
        calls.push(fields);
        return { id: otherId, name: fields.name, kind: fields.kind };
      },
    },
  });
  const url = origin + "/api/ai/projects/" + projectId + "/resources";
  const context = { params: Promise.resolve({ id: projectId }) };
  const add = (input: unknown) => POST(new Request(url, { method: "POST", headers: { origin }, body: JSON.stringify(input) }), context);
  const upload = (file: File) => {
    const body = new FormData();
    body.set("file", file);
    return POST(new Request(url, { method: "POST", headers: { origin }, body }), context);
  };
  assert.equal((await add({ kind: "link", name: "Unsafe", url: "javascript:alert(1)" })).status, 400);
  assert.equal((await add({ kind: "link", name: "Unsafe", url: "https://user:pw@crm.test" })).status, 400);
  assert.equal((await add({ kind: "note", name: "Empty", content: "    " })).status, 400);
  assert.equal((await upload(new File(["Not a PDF"], "prices.pdf"))).status, 400);
  assert.equal((await upload(new File([new Uint8Array(projects.aiProjectResourceFileBytes + 1)], "prices.csv"))).status, 413);
  assert.deepEqual(calls, []);
  assert.equal((await add({ kind: "link", name: "Catalog", url: "https://catalog.test", content: "Current wholesale prices." })).status, 201);
  assert.equal(calls[0].url, "https://catalog.test/");
  assert.equal(calls[0].content, "Current wholesale prices.");
  assert.equal((await upload(new File(["product,price\nCoat,100"], "prices.csv"))).status, 201);
  assert.equal(calls[1].mediaType, "text/csv");
  assert.equal(calls[1].content, "product,price\nCoat,100");
  assert.equal(String(calls[1].bytes), "product,price\nCoat,100");
  assert.equal((await add({ kind: "note", name: "Full project", content: "New note" })).status, 409);
});

test("project resource downloads and removals use only scoped route identifiers", async () => {
  const calls: string[] = [];
  const { GET, DELETE } = loadRoute("../app/api/ai/projects/[id]/resources/[resourceId]/route.ts", {
    "@/lib/data/ai-projects": {
      loadAiProjectFile(owner: typeof viewer, id: string, resourceId: string) {
        assert.equal(owner, viewer);
        calls.push(id, resourceId);
        return id === projectId && resourceId === otherId ? { name: "prices.csv", mediaType: "text/csv", bytes: Buffer.from("product,price\nCoat,100") } : null;
      },
      removeAiProjectResource(owner: typeof viewer, id: string, resourceId: string) {
        assert.equal(owner, viewer);
        calls.push(id, resourceId);
        return id === projectId && resourceId === otherId;
      },
    },
  });
  const url = origin + "/api/ai/projects/" + projectId + "/resources/" + otherId;
  const context = { params: Promise.resolve({ id: projectId, resourceId: otherId }) };
  assert.equal((await DELETE(new Request(url, { method: "DELETE", headers: { origin: "https://other.test" } }), context)).status, 403);
  assert.deepEqual(calls, []);
  const download = await GET(new Request(url), context);
  assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  assert.match(download.headers.get("content-disposition") ?? "", /^attachment;/);
  assert.equal(await download.text(), "product,price\nCoat,100");
  assert.deepEqual(await (await DELETE(new Request(url, { method: "DELETE", headers: { origin } }), context)).json(), { removed: true });
  assert.deepEqual(calls, [projectId, otherId, projectId, otherId]);
});

test("project history verifies owner before search or creation and binds saved chats to the project", async () => {
  const calls: Record<string, unknown>[] = [];
  const { GET, POST } = loadRoute("../app/api/ai/history/route.ts", {
    "@/lib/data/ai-projects": { findAiProject: (owner: typeof viewer, id: string) => { assert.equal(owner, viewer); return id === projectId ? { id, name: "Spring launch" } : null; } },
    "@/lib/ai/chat-history-server": {
      assertConversationAccess: async () => {}, conversationAccessKey: async () => "current-access",
      presentConversation: (row: unknown) => row,
    },
    "@/lib/supabase/admin": { createSupabaseAdmin: () => ({
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, ...args });
        return { select: async () => ({ data: [] }) };
      },
      from: () => ({
        insert(row: Record<string, unknown>) {
          calls.push({ ...row });
          return { select: () => ({ single: async () => ({ data: row }) }) };
        },
      }),
    }) },
  });
  const find = (scope: string) => GET(new Request(origin + path + "?" + new URLSearchParams({ scope, view: "all", titles: "true", search: "launch" })));
  const create = (id: string, pathname = "/") => POST(post(path, { mode: "chat", pathname, projectId: id }));
  assert.equal((await find(history.conversationScope({ mode: "chat", pathname: "/", projectId: otherId }))).status, 404);
  assert.equal((await create(otherId)).status, 404);
  assert.equal((await create(projectId, "/email")).status, 400);
  assert.deepEqual(calls, []);
  assert.equal((await find(projectScope)).status, 200);
  assert.equal((await create(projectId)).status, 201);
  assert.equal(calls[0].name, "search_project_ai_conversations");
  assert.equal(calls[0].p_project_id, projectId);
  assert.equal(calls[1].project_id, projectId);
  assert.equal(calls[1].scope, projectScope);
  assert.equal(calls[1].user_id, viewer.id);
});

test("normal and project history caches keep titles separate across modes and list views", async () => {
  const home = history.conversationScope({ mode: "chat", pathname: "/" });
  const other = history.conversationScope({ mode: "chat", pathname: "/", projectId: otherId });
  const query = (scope: string, all = true) => ({ scope, all, page: !all, search: "", archived: false });
  const makeConversation = (id: string, owningProject?: string): history.Conversation => ({ id, mode: "chat", pathname: "/", ...(owningProject ? { projectId: owningProject } : {}), title: id, version: 1, pinned: false, archived: false, summary: "", updated_at: new Date().toISOString() });
  const regular = makeConversation("regular");
  const spring = makeConversation("spring", projectId);
  const fall = makeConversation("fall", otherId);
  const cache = createHistoryListCache(async () => Response.json({ conversations: [regular, spring, fall], hasMore: false, offset: 30 }));
  for (const all of [true, false]) {
    for (const scope of [home, projectScope, other]) await cache.load(query(scope, all));
    assert.deepEqual(cache.read(query(home, all)).items, [regular]);
    assert.deepEqual(cache.read(query(projectScope, all)).items, [spring]);
    assert.deepEqual(cache.read(query(other, all)).items, [fall]);
    const agentScope = history.conversationScope({ mode: "agent", pathname: "/", projectId });
    assert.deepEqual(cache.read(query(agentScope, all)).items, [spring]);
  }
  cache.remember(makeConversation("spring continued", projectId));
  assert.deepEqual(cache.read(query(home)).items, [regular]);
  assert.deepEqual(cache.read(query(other)).items, [fall]);
  assert.equal(cache.read(query(projectScope)).items.length, 2);
  cache.dispose();
});
