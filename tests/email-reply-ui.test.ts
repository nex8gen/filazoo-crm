import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";
import * as React from "react";
import ts from "typescript";
import { JSDOM } from "jsdom";
import { emailPageRequestSchema } from "../lib/email-pagination.ts";
import type { MessengerThread } from "../lib/messenger.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "Event", "MouseEvent"] as const)
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
for (const key of ["requestAnimationFrame", "cancelAnimationFrame"] as const)
  Object.defineProperty(globalThis, key, { value: dom.window[key].bind(dom.window) });
Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addListener() {}, removeListener() {} }) });
dom.window.HTMLElement.prototype.scrollTo = () => {};
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);
const repo = fileURLToPath(new URL("../", import.meta.url));
type Props = Record<string, unknown> & { children?: React.ReactNode };
const Empty = () => null;
const Container = ({ children }: Props) => React.createElement(React.Fragment, {}, children);

async function mount(paginated = false, canSync = false, companyMode = false) {
  let backgroundRefresh: () => Promise<void> = async () => {};
  const requests: Array<{ url: string; init?: RequestInit; resolve: (response: Response) => void }> = [];
  const cache = new Map<string, unknown>();
  const drafts = { ready: true, drafts: {}, put() {}, remove() {}, retry() {}, status: "Draft saved" };
  const preferences = { emailTranslate: false, emailAiSuggestions: false, emailMarkRead: false, emailSyncSeconds: 0, emailSignature: "" };
  const customerContext = { entries: {} };
  const componentMocks: Record<string, unknown> = {
    "@/components/preferences-provider": { usePreferences: () => ({ preferences }) },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (text: string) => text }) },
    "@/components/use-mail-drafts": { useMailDrafts: () => drafts },
    "@/components/use-email-footer": { useEmailFooter: () => ({ footer: null, loading: false, error: null }) },
    "@/components/use-email-customer-context": { useEmailCustomerContext: () => customerContext },
    "@/components/use-background-refresh": { useBackgroundRefresh(refresh: () => Promise<void>) { backgroundRefresh = refresh; } },
    "@/components/use-email-reply-link": { useEmailReplyLink() {} },
    "@/components/customer-tag-select": { CustomerTagSelect: ({ onChange }: { onChange: (tag: string) => void }) => React.createElement("button", { onClick: () => onChange("customer") }, "Set customer tag") },
    "@/components/email-body-editor": {
      useEmailEditorValue() {
        const [value, setValue] = React.useState({ text: "", html: "", bodyText: "" });
        const setText = React.useCallback((text: string) => setValue({ text, html: "", bodyText: text }), []);
        const onChange = React.useCallback((text: string, html: string, bodyText: string) => setValue({ text, html, bodyText }), []);
        return { ...value, hasImages: false, setText, onChange };
      },
      EmailBodyEditor: ({ value, disabled, label, className }: { value: string; disabled: boolean; label: string; className: string }) => React.createElement("textarea", { value, disabled, className, "aria-label": label, readOnly: true }),
    },
    "@/components/email-message-list": { EmailMessageList: ({ conversations, onOpen }: { conversations: Array<{ id: string; latest: { subject: string } }>; onOpen: (conversation: unknown) => void }) => React.createElement("div", {}, conversations.map(conversation => React.createElement("button", { key: conversation.id, onClick: () => onOpen(conversation) }, conversation.latest.subject))) },
    "@/components/ui/dialog": new Proxy({}, { get: (_target, name) => name === "Dialog" ? ({ open, children }: Props) => open ? children : null : Container }),
  };
  const realComponents = new Set(["components/email-inbox.tsx", "components/use-cached-page.ts", "components/email-list-skeleton.tsx", "components/use-email-reply-operation.ts", "components/email-reply-status.tsx", "components/ui/notification-toast.tsx", "components/ui/sonner.tsx", "components/ui/ai-failure.tsx", "components/ui/button.tsx"]);
  if (companyMode) {
    delete componentMocks["@/components/email-message-list"];
    for (const file of ["email-message-list", "company-conversation-channels", "company-message-reader"]) realComponents.add(`components/${file}.tsx`);
  }
  const fetchMock: typeof fetch = async (url, init) => {
    if (String(url) === "/api/email/state") return Response.json({ ok: true });
    if (String(url).startsWith("/api/email/follow-up?")) return Response.json({ actions: [] });
    if (String(url) !== "/api/email/reply" && String(url) !== "/api/email/assist" && !String(url).startsWith("/api/email/page?")) throw new Error(`Unexpected request: ${url}`);
    return new Promise<Response>(resolveResponse => requests.push({ url: String(url), init, resolve: resolveResponse }));
  };
  function load(file: string): unknown {
    if (cache.has(file)) return cache.get(file);
    const exports = {};
    cache.set(file, exports);
    const source = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInNewContext(source, { exports, console, AbortController, DOMException, Error, Response, URL, URLSearchParams, crypto, Buffer,
      window, document, setTimeout, clearTimeout, setInterval, clearInterval, fetch: fetchMock,
      require(name: string) {
        if (name === "react") return React;
        if (name === "server-only" || name.endsWith(".css")) return {};
        if (name === "next/navigation") return { useRouter: () => ({ refresh() {} }) };
        if (name === "next-themes") return { useTheme: () => ({ resolvedTheme: "light" }) };
        if (name === "next/link") return Container;
        if (name === "next/image") return Empty;
        if (name === "next/dynamic") return () => Empty;
        if (name === "@/lib/billing/credit-events") return { notifyAiCreditsChanged() {} };
        if (name in componentMocks) return componentMocks[name];
        if (name.startsWith("@/") || name.startsWith(".")) {
          let target = name.startsWith("@/") ? resolve(repo, name.slice(2)) : resolve(dirname(file), name);
          if (!existsSync(target)) target += existsSync(`${target}.ts`) ? ".ts" : ".tsx";
          const relative = target.slice(repo.length).replaceAll("\\", "/");
          if (relative.startsWith("components/") && !realComponents.has(relative))
            return new Proxy({}, { get: () => Container });
          return load(target);
        }
        return require(name);
      },
    }, { filename: file });
    return exports;
  }
  const { EmailInboxWorkspace } = load(resolve(repo, "components/email-inbox.tsx")) as typeof import("../components/email-inbox.tsx");
  const { Toaster } = load(resolve(repo, "components/ui/sonner.tsx")) as typeof import("../components/ui/sonner.tsx");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const messages = Array.from({ length: paginated ? 30 : 2 }, (_, i) => i + 1).map(index => ({ id: `message-${index}`, threadId: `thread-${index}`, ...(paginated ? { listConversationKey: `thread-${index}` } : {}), messageId: `<message-${index}@example.test>`, direction: "inbound" as const, status: "received", subject: `Question ${index}`, contact: `buyer${index}@example.test`, company: "Buyer", body: "What colors are available?", preview: "What colors are available?", timestamp: new Date(Date.parse("2026-11-25T00:00:00Z") - index * 60000).toISOString(), bodyLoaded: true, read: true }));
  const shopifyInquiry = { ...messages[1], source: "shopify" as const, threadId: "shopify:enquiry-1", subject: "Shopify enquiry" };
  const shopifyReply = { ...shopifyInquiry, id: "reply-1", messageId: "<reply-1@example.test>", source: "mailbox" as const, subject: "Re: Shopify enquiry", timestamp: "2026-11-25T00:30:00Z" };
  const shopifyLead = { ...shopifyInquiry, id: "shopify-lead-1", messageId: "<shopify-lead-1@example.test>", threadId: "shopify:lead-1", subject: "Shopify lead" };
  const chatTime = "2026-11-25T01:00:00Z";
  const threads: MessengerThread[] = [{ id: "web:invoice-1", channel: "web", invoiceId: "invoice-1", companyId: "company-1", contextLabel: "INV-000001", customer: "Buyer", customerId: "buyer1@example.test", pageId: "invoice-1", status: "New", unread: 1, lastMessage: "Can you update my delivery?", updatedAt: chatTime, replyWindowOpen: true, replyWindowEndsAt: null,
    messages: [{ id: "chat-1", direction: "inbound", body: "Can you update my delivery?", type: "text", status: "received", createdAt: chatTime }] }];
  const pagination = { request: emailPageRequestSchema.parse({}), total: 65, pageSize: 30, revision: "fixture", folderCounts: { inbox: 65 }, followupCounts: { all: 0, ai: 0, manual: 0, completed: 0, nurture: 0 } };
  await React.act(() => root.render(React.createElement(React.Fragment, {}, React.createElement(EmailInboxWorkspace, {
    initialEmails: companyMode ? [messages[0], shopifyInquiry, shopifyReply, shopifyLead] : messages,
    initialThreadId: companyMode ? undefined : "thread-1", initialReplyOpen: false,
    ...(companyMode ? { companyScope: { id: "company-1", name: "Buyer", emails: messages.map(message => message.contact) }, companyMessages: { threads, unavailable: false }, canCreateInvoices: true } : {}),
    initialPage: paginated ? pagination : undefined,
    mailboxConfigured: true, sendConfigured: true, inboxConfigured: canSync, inboxError: null, aiConfigured: true,
    defaultMailboxEmail: "sales@example.test", mailboxes: [{ id: "sales", email: "sales@example.test", type: "personal", sendConfigured: true, inboxConfigured: false }], selectedMailboxId: paginated ? "sales" : null, defaultSenderId: "sales", dataMode: "live",
    initialAutomation: { enabled: false, queueCount: 0, steps: [] }, products: [], catalogs: [],
  }), React.createElement(Toaster))));
  return { host, requests, messages, pagination, refresh: () => backgroundRefresh(),
    async click(label: string) {
      const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label || item.getAttribute("aria-label") === label);
      assert.ok(button, `Missing button: ${label}`);
      assert.equal(button.disabled, false, `Disabled button: ${label}`);
      await React.act(async () => button.click());
    },
    async respond(index: number, body: unknown, status = 200) {
      await React.act(async () => { requests[index].resolve(Response.json(body, { status })); });
    },
    async close() { await React.act(() => root.unmount()); host.remove(); },
  };
}

test("company conversations show Shopify inquiries and replies as email and keep invoice chats outside Website", async () => {
  const ui = await mount(false, false, true);
  try {
    const rowLabels = () => [...ui.host.querySelectorAll(".mail-row-open")].map(row => row.getAttribute("aria-label"));
    const emailRows = ["Open Email conversation: Re: Shopify enquiry", "Open Email conversation: Question 1", "Open Email conversation: Shopify lead"];
    assert.deepEqual(rowLabels(), ["Open Invoice chat conversation: INV-000001", ...emailRows]);
    await ui.click("Email");
    assert.deepEqual(rowLabels(), emailRows);
    await ui.click("Website");
    assert.deepEqual(rowLabels(), []);
    await ui.click("Invoice chat");
    assert.deepEqual(rowLabels(), ["Open Invoice chat conversation: INV-000001"]);
    await ui.click("Open Invoice chat conversation: INV-000001");
    assert.match(ui.host.querySelector('[role="log"][aria-label="Invoice chat messages"]')?.textContent ?? "", /Can you update my delivery/);
    await ui.click("Conversations");
    await ui.click("Unread");
    assert.deepEqual(rowLabels(), []);
    await ui.click("All");
    await ui.click("WhatsApp");
    assert.deepEqual(rowLabels(), []);
    await ui.click("All channels");
    assert.equal(rowLabels().length, 4);
  } finally { await ui.close(); }
});

test("inbox AI reply opens the composer with a draft skeleton and inserts only its current result", async () => {
  const ui = await mount();
  try {
    const composer = ui.host.querySelector('[aria-label="Reply composer"]')!;
    assert.deepEqual([...composer.querySelectorAll("button")].map(button => button.textContent), ["AI reply", "Quick reply to buyer1@example.test"]);
    await ui.click("AI reply");
    assert.equal(ui.requests.length, 1);
    const messageArea = composer.querySelector(".mail-reply-scroll")!;
    const skeleton = () => messageArea.querySelector('.email-ai-draft-skeleton[aria-hidden="true"]');
    const editor = () => composer.querySelector<HTMLTextAreaElement>('[aria-label="Reply message"]')!;
    assert.match(messageArea.querySelector('[role="status"]')?.textContent ?? "", /Reading the conversation/);
    assert.equal(skeleton()?.children.length, 4);
    assert.equal(ui.host.querySelector(".mail-conversation .email-ai-draft-skeleton"), null);
    assert.equal(ui.host.querySelectorAll("[data-sonner-toast]").length, 0);
    assert.equal(composer.getAttribute("data-expanded"), "true");
    assert.equal(editor().disabled, true);
    assert.ok(editor().closest("[hidden]"));
    await ui.click("Cancel");
    assert.equal(ui.requests[0].init?.signal?.aborted, true);
    assert.equal(skeleton(), null);
    assert.equal(editor().disabled, false);
    assert.equal(editor().closest("[hidden]"), null);
    await ui.click("AI reply");
    await ui.respond(0, { plan: { body: "Old reply", attachCatalog: false, invoiceItems: [] } });
    assert.ok(skeleton());
    assert.equal(editor().value, "");
    await ui.respond(1, { plan: { body: "Our PLA comes in black and white.", attachCatalog: false, invoiceItems: [] } });
    assert.equal(skeleton(), null);
    assert.equal(editor().value, "Our PLA comes in black and white.");
    assert.doesNotMatch(editor().className, /focus-visible:ring/);
    assert.equal(ui.host.querySelectorAll("[data-sonner-toast]").length, 0);
    assert.doesNotMatch(ui.host.textContent!, /Reading the conversation/);
    assert.ok(ui.requests.every(request => request.url === "/api/email/reply"), "draft generation never sends email");
  } finally { await ui.close(); }
});

test("switching inbox conversations aborts AI work without carrying an error into the new reply", async () => {
  const ui = await mount();
  try {
    await ui.click("AI reply");
    await ui.click("Question 2");
    assert.equal(ui.requests[0].init?.signal?.aborted, true);
    await ui.respond(0, { error: "Late reply error" }, 503);
    assert.doesNotMatch(ui.host.textContent!, /Late reply error|Reading the conversation/);
    assert.equal(ui.host.querySelectorAll("[data-sonner-toast]").length, 0);
    await ui.click("AI reply");
    await ui.respond(1, { error: "The reply service is unavailable." }, 503);
    assert.match(ui.host.querySelector('.mail-reply-scroll [role="alert"]')?.textContent ?? "", /reply service is unavailable/);
    assert.equal(ui.host.querySelector(".email-ai-draft-skeleton"), null);
    assert.equal(ui.host.querySelectorAll("[data-sonner-toast]").length, 0);
    await ui.click("Try again");
    assert.equal(ui.requests.length, 3);
    assert.equal(ui.host.querySelector('[role="alert"]'), null);
    await ui.click("Cancel");
  } finally { await ui.close(); }
});

test("inbox notices mount once with a single close control across reply and contact panels", async () => {
  const ui = await mount();
  try {
    await ui.click("Quick reply to buyer1@example.test");
    await ui.click("AI reply");
    assert.equal(ui.host.querySelector<HTMLTextAreaElement>('[aria-label="Reply message"]')!.disabled, true);
    await ui.click("Cancel");
    assert.equal(ui.host.querySelector<HTMLTextAreaElement>('[aria-label="Reply message"]')!.disabled, false);
    await ui.click("Contact and follow-up details");
    await ui.click("Set customer tag");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 45)); });
    const toasts = ui.host.querySelectorAll('[data-sonner-toast][data-removed="false"]');
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].querySelectorAll("button").length, 1, "the host supplies the only close button");
    await ui.click("Close contact details");
    await ui.click("Collapse reply");
    assert.equal(ui.host.querySelectorAll('[data-sonner-toast][data-removed="false"]').length, 1);
    const close = toasts[0].querySelector<HTMLButtonElement>("[data-close-button]")!;
    await React.act(() => close.click());
    await ui.click("Contact and follow-up details");
    assert.equal(ui.host.querySelectorAll('[data-sonner-toast][data-removed="false"]').length, 0);
  } finally { await ui.close(); }
});

test("AI writing shows a skeleton in the thread until the first rewrite arrives", async () => {
  const ui = await mount();
  try {
    await ui.click("Quick reply to buyer1@example.test");
    await ui.click("Toggle AI writing");
    await ui.click("Confirm shipping details");
    const preview = ui.host.querySelector('[aria-label="AI reply draft"]')!;
    assert.ok(preview.closest(".mail-conversation"));
    assert.ok(preview.querySelector(".email-ai-draft-skeleton"));
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 725)); });
    assert.equal(ui.requests[0]?.url, "/api/email/assist");
    assert.ok(preview.querySelector(".email-ai-draft-skeleton"));
    await ui.respond(0, { output: "Could you confirm your delivery postcode and quantity?" });
    assert.equal(preview.querySelector(".email-ai-draft-skeleton"), null);
    assert.match(preview.textContent!, /Ready to send/);
  } finally { await ui.close(); }
});

test("AI writing sends stored context identifiers and shows fallback and failure diagnostics", async () => {
  const ui = await mount();
  try {
    await ui.click("Quick reply to buyer1@example.test");
    await ui.click("Toggle AI writing");
    await ui.click("Confirm shipping details");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 725)); });
    const request = JSON.parse(String(ui.requests[0]?.init?.body));
    assert.deepEqual(Object.keys(request).sort(), ["language", "messageId", "mode", "text"]);
    assert.equal(request.messageId, "message-1");
    assert.match(request.text, /delivery postcode/);
    const preview = ui.host.querySelector('[aria-label="AI reply draft"]')!;
    const reference = "11223344-5566-7788-99aa-bbccddeeff00";
    await ui.respond(0, { output: "Could you confirm your delivery postcode?", fallbackDiagnostic: { code: "timeout", reference } });
    assert.match(preview.querySelector('[role="alert"]')?.textContent ?? "", /backup AI model completed this draft/);
    assert.match(preview.textContent ?? "", new RegExp(reference));
    assert.match(preview.textContent ?? "", /Ready to send/);

    await ui.click("Schedule a follow-up");
    assert.equal(preview.querySelector('[role="alert"]'), null);
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 725)); });
    await ui.respond(1, { diagnostic: { code: "rate_limited", reference } }, 429);
    assert.match(preview.querySelector('[role="alert"]')?.textContent ?? "", /too many requests/);
    assert.match(preview.textContent ?? "", /rate_limited/);
    await ui.click("Retry request");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 725)); });
    assert.equal(ui.requests.length, 3);
  } finally { await ui.close(); }
});

test("email paging shows skeletons, requests thirty conversations, and reuses both visited pages", async () => {
  const ui = await mount(true);
  try {
    assert.equal(ui.requests.length, 0);
    await ui.click("Next email page");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    assert.equal(ui.requests.length, 1);
    assert.equal(new URL(ui.requests[0].url, "https://crm.test").searchParams.get("page"), "2");
    assert.ok(ui.host.querySelector('[aria-label="Loading emails…"]'));
    assert.equal(ui.host.querySelector<HTMLButtonElement>('[aria-label="Next email page"]')!.disabled, true);
    const emails = ui.messages.map((message, i) => ({ ...message, id: `page2-${i}`, threadId: `page2-${i}`, listConversationKey: `page2-${i}`, subject: `Page two ${i}` }));
    await ui.respond(0, { emails, pagination: { ...ui.pagination, request: { ...ui.pagination.request, page: 2 } } });
    assert.equal(ui.host.querySelector('[aria-label="Loading emails…"]'), null);
    assert.ok(ui.host.textContent!.includes("Page two 0"));
    assert.ok(ui.host.textContent!.includes("31–60 of 65"));
    await ui.click("Page two 0");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    assert.ok(ui.host.textContent!.includes("31–60 of 65"), "Opening a conversation must retain its server page");
    assert.equal(ui.requests.length, 1);
    await ui.click("Previous email page");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    assert.equal(ui.requests.length, 1, "Previous uses the cached first page");
    assert.ok(ui.host.textContent!.includes("Question 1"));
    await ui.click("Next email page");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    assert.equal(ui.requests.length, 1, "Next reuses the cached second page");
    assert.ok(ui.host.textContent!.includes("Page two 0"));
  } finally { await ui.close(); }
});

test("background revisions preserve visited pages and late refreshes cannot change the current page", async () => {
  const ui = await mount(true, true);
  try {
    await ui.click("Next email page");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    const emails = ui.messages.map((message, i) => ({ ...message, id: `page2-${i}`, threadId: `page2-${i}`, listConversationKey: `page2-${i}`, subject: `Page two ${i}` }));
    const pagination = { ...ui.pagination, request: { ...ui.pagination.request, page: 2 } };
    await ui.respond(0, { emails, pagination });
    let refresh!: Promise<void>;
    await React.act(async () => { refresh = ui.refresh(); });
    assert.equal(ui.requests.length, 2);
    await ui.respond(1, { emails, pagination: { ...pagination, revision: "unrelated-update" } });
    await refresh;
    assert.equal(ui.host.querySelector('[aria-label="Loading emails…"]'), null);
    await ui.click("Previous email page");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    assert.equal(ui.requests.length, 2, "An unrelated revision must preserve cached page one");
    await React.act(async () => { refresh = ui.refresh(); });
    await ui.click("Next email page");
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
    await ui.respond(2, { emails: [{ ...ui.messages[0], subject: "Late changed first page" }], pagination: { ...ui.pagination, revision: "changed" } });
    await refresh;
    assert.match(ui.host.textContent!, /Page two 0/);
    assert.doesNotMatch(ui.host.textContent!, /Late changed first page/);
    assert.equal(ui.requests.length, 3);
  } finally { await ui.close(); }
});
