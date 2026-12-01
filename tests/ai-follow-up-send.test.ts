import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import ts from "typescript";
import { homePrompts } from "../lib/home-prompts.ts";
import * as historyHelpers from "../lib/ai/chat-history.ts";
import * as failureHelpers from "../lib/ai/failure.ts";
import * as researchProgress from "../lib/ai/research-progress.ts";
import { AssistantSessionError } from "../lib/ai/session-recovery-fetch.ts";

const require = createRequire(import.meta.url);
type Element = { type?: unknown; props?: {
  children?: unknown; question?: string; value?: string;
  id?: string; htmlFor?: string; onChange?: (event: { target: { value: string } }) => void;
  onSubmit?: (event: { preventDefault: () => void }) => void;
  onAnswer?: (answer: string) => void; onFollowUp?: (question: string) => void; followUpsDisabled?: boolean;
  diagnostic?: failureHelpers.AiFailureDiagnostic; onRetry?: () => void;
} };
function find(value: unknown, matches: (element: Element) => boolean): Element | undefined {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) return value.map(child => find(child, matches)).find(Boolean);
  const element = value as Element;
  return matches(element) ? element : find(element.props?.children, matches);
}

function conversationFixture(surface: "workspace" | "company", {
  previous,
  reply,
  draft,
  images = [],
}: {
  previous: Array<Pick<historyHelpers.HistoryMessage, "id" | "role" | "content"> & { clarification?: { question: string } }>;
  reply: { output: string; clarification?: { question: string } } | (() => Response | Promise<Response>);
  draft?: string;
  images?: Array<{ id: string; name: string; dataUrl: string }>;
}) {
  const slots: unknown[] = [], requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fullPage = draft !== undefined;
  const pathname = fullPage ? "/" : "/companies";
  const mode = fullPage ? "agent" : "chat";
  let cursor = 0, seeded = false;
  const react = {
    useRef(initial: unknown) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) {
        const messages = surface === "company" ? Array.isArray(initial) : initial && typeof initial === "object" && !Array.isArray(initial) && !Object.keys(initial).length;
        if (surface === "workspace" && initial && typeof initial === "object" && "pathname" in initial) slots[index] = { pathname, context: {} };
        else if (messages && !seeded) { seeded = true; slots[index] = surface === "company" ? previous : { [`${pathname}::${mode}`]: previous }; }
        else slots[index] = initial;
      }
      return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useMemo: (read: () => unknown) => read(), useEffect() {}, useEffectEvent: (callback: unknown) => callback, useId: () => "composer",
  };
  const ui = new Proxy({}, { get: () => () => null });
  function Answer() {}
  function Composer() {}
  function Failure() {}
  const reference = { conversationId: "saved-conversation", requestId: "new-request", version: 3 };
  const history = { scope: "saved", loading: false, ensure: async () => reference, accept() {} };
  const attachments = { images, files: [], clear() { this.images = []; }, setImages(value: typeof images) { this.images = value; }, setFiles() {}, processing: false };
  const fetcher = async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)) });
    return typeof reply === "function" ? reply() : Response.json(reply);
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/home-prompts": { homePrompts },
    react, "motion/react": { motion: ui },
    "next/navigation": { usePathname: () => pathname, useRouter: () => ({ refresh() {} }) },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (value: string) => value }) },
    "@/components/ui/ai-agent-response": { StreamingText: Answer, ThinkingState: () => null },
    "@/components/ui/ai-failure": { AiFailure: Failure },
    "@/components/home-ai-composer": { HomeAiInput: Composer },
    "@/components/ai-conversation-files": { conversationFiles: () => [] },
    "@/components/use-ai-conversation": { useAiConversation: () => history },
    "@/components/ui/ai-image-attachments": { useAiImageAttachments: () => attachments },
    "@/lib/ai/chat-history": historyHelpers,
    "@/lib/ai/page-context": { readAssistantPageContext: () => ({}) },
    "@/lib/ai/research-request": { webSearchForRequest: () => false },
    "@/lib/ai/research-progress": researchProgress,
    "@/lib/ai/failure": failureHelpers,
    "@/lib/ai/session-recovery-fetch": { fetchWithSessionRecovery: fetcher, AssistantSessionError },
    "@/lib/workspace-session-response": { isWorkspaceSessionRetry: () => false },
  };
  const code = ts.transpileModule(readFileSync(new URL(`../components/${surface === "workspace" ? "workspace-ai-assistant" : "company-ai"}.tsx`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: Record<string, (props: unknown) => unknown> = {};
  vm.runInNewContext(code, { exports, require: (name: string) => name === "react/jsx-runtime" ? require(name) : dependencies[name] ?? ui,
    crypto: { randomUUID }, performance, AbortController, fetch: fetcher, setTimeout, clearTimeout,
    document: { querySelector: () => ({ innerText: "Companies" }) }, window: {},
  });
  function render() {
    cursor = 0;
    return surface === "workspace" ? exports.WorkspaceAiAssistant({ open: true, onOpenChange() {}, ...(fullPage ? { presentation: "page", launchRequest: { id: 1, mode, prompt: draft } } : {}) }) : exports.CompanyAi({ company: { id: "buyer", name: "Buyer" } });
  }
  function renderChild(child: Element) {
    const start = cursor;
    try { return (child.type as (props: unknown) => unknown)(child.props); }
    finally { cursor = start; }
  }
  return { render, renderChild, Answer, Composer, Failure, requests, reference, attachments };
}

for (const surface of ["workspace", "company"] as const) test(`${surface} suggestion sends immediately in the saved conversation and rejects a duplicate click`, async () => {
  const { render, Answer, requests, reference } = conversationFixture(surface, {
    previous: [{ id: "answer", role: "assistant", content: "A buyer requested a quote.\nRelated questions: What is blocking this order?" }],
    reply: { output: "The buyer needs final pricing." },
  });
  const answer = find(render(), element => element.type === Answer);
  assert.ok(answer?.props?.onFollowUp, "The response is connected to the conversation's send handler");
  assert.equal(answer.props.followUpsDisabled, false);
  answer.props.onFollowUp("What is blocking this order?");
  answer.props.onFollowUp("What is blocking this order?");
  assert.equal(find(render(), element => element.type === Answer)?.props?.followUpsDisabled, true);
  for (let attempt = 0; attempt < 20 && !requests.length; attempt++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, surface === "workspace" ? "/api/ai/assistant" : "/api/companies/buyer/chat");
  assert.deepEqual(requests[0].body.history, reference);
  assert.deepEqual(requests[0].body.messages, [{ role: "user", content: "What is blocking this order?", ...(surface === "workspace" ? { images: [], files: [] } : {}) }]);
  // Let the simulated request finish and clear its timeout before ending the test.
  for (let attempt = 0; attempt < 5; attempt++) await new Promise(resolve => setImmediate(resolve));
});

test("an inline Agent answer continues the saved conversation and preserves the separate draft", async () => {
  const question = "What is the company name?";
  const nextQuestion = "What is the company's business email?";
  const draft = "Draft a welcome email later.";
  const images = [{ id: "unsent", name: "reference.png", dataUrl: "data:image/png;base64,synthetic" }];
  const { render, renderChild, Composer, requests, reference, attachments } = conversationFixture("workspace", {
    previous: [
      { id: "request", role: "user", content: "Create a company." },
      { id: "clarification", role: "assistant", content: question, clarification: { question } },
    ],
    reply: { output: nextQuestion, clarification: { question: nextQuestion } },
    draft,
    images,
  });
  const clarification = find(render(), element => element.props?.question === question);
  assert.ok(clarification?.props?.onAnswer, "The current question accepts an inline answer.");
  const form = renderChild(clarification) as Element;
  const textarea = find(form, element => element.type === "textarea");
  const label = find(form, element => element.type === "label");
  assert.ok(textarea?.props?.id && textarea.props.onChange);
  assert.equal(label?.props?.htmlFor, textarea.props.id);
  assert.match(JSON.stringify(label?.props?.children), /What is the company name\?/);
  textarea.props.onChange({ target: { value: "  Acme  " } });
  const submit = (renderChild(clarification) as Element).props?.onSubmit;
  assert.ok(submit);
  submit({ preventDefault() {} });
  submit({ preventDefault() {} });
  for (let attempt = 0; attempt < 20 && !requests.length; attempt++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/ai/assistant");
  assert.equal(requests[0].body.mode, "work");
  assert.deepEqual(requests[0].body.history, reference);
  assert.deepEqual(requests[0].body.messages, [{ role: "user", content: "Acme", images: [], files: [] }]);
  for (let attempt = 0; attempt < 5; attempt++) await new Promise(resolve => setImmediate(resolve));
  const thread = render();
  const previousQuestion = find(thread, element => element.props?.question === question);
  assert.ok(previousQuestion, "The answered question stays in the transcript.");
  assert.equal(previousQuestion.props?.onAnswer, undefined);
  assert.ok(find(thread, element => element.props?.question === nextQuestion), "The next live question is shown inline.");
  assert.equal(find(thread, element => element.type === Composer)?.props?.value, draft);
  assert.deepEqual(attachments.images, images);
});

for (const code of ["gateway_credits", "timeout", "rate_limited"] as const) test(`the assistant retains a failed prompt and applies Agent retry rules for ${code}`, async () => {
  const prompt = "Draft a follow-up for this company.";
  const reference = randomUUID();
  const diagnostic = failureHelpers.createAiFailureDiagnostic(code, reference);
  const streamRequest = new Request("https://crm.test/api/ai/assistant", { headers: { Accept: researchProgress.researchStreamType } });
  const { render, Answer, Composer, Failure, requests } = conversationFixture("workspace", {
    previous: [{ id: "answer", role: "assistant", content: "The company requested a quote." }],
    reply: () => researchProgress.withResearchProgress(streamRequest, async (_report, track) => {
      await track("Preparing the action plan", async () => {});
      return Response.json({ error: diagnostic.message, diagnostic }, { status: 502 });
    }),
    draft: "",
  });
  find(render(), element => element.type === Answer)?.props?.onFollowUp?.(prompt);
  for (let attempt = 0; attempt < 20 && !find(render(), element => element.type === Failure); attempt++) await new Promise(resolve => setImmediate(resolve));
  const result = render();
  assert.equal(requests.length, 1);
  const failure = find(result, element => element.type === Failure);
  assert.equal(failure?.props?.diagnostic?.code, code);
  assert.equal(failure?.props?.diagnostic?.reference, reference);
  assert.equal(Boolean(failure?.props?.onRetry), code === "rate_limited");
  assert.equal(find(result, element => element.type === Composer)?.props?.value, prompt);
});
