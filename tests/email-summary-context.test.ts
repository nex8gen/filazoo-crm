import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import type { WorkspaceViewer } from "../lib/auth.ts";
import * as access from "../lib/ai/customer-access.ts";
import { emailParticipantAddresses } from "../lib/company-email.ts";
import { emailCustomerContext } from "../lib/email-customer-context.ts";
import type { InboxEmailItem } from "../lib/email-inbox.ts";
import { validProviderFolder } from "../lib/email-provider.ts";
import { groupEmailConversations, normalizeMessageId } from "../lib/email-threading.ts";
import { defaultViewerMailbox } from "../lib/mailbox-utils.ts";

type ContextModule = typeof import("../lib/data/email-summary-context.ts");
const source = ts.transpileModule(readFileSync(new URL("../lib/data/email-summary-context.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const customer = "customer-1", buyer = "buyer@example.test", alternate = "alternate@example.test", cc = "cc@example.test";
const options = { customers: true, billing: false };
const actor = (role: WorkspaceViewer["role"]) => ({ id: "member-1", workspaceId: "workspace-1", role }) as WorkspaceViewer;

function message(id: string, hour: number, fields: Partial<InboxEmailItem> = {}): InboxEmailItem {
  return { id, timestamp: `2026-12-08T0${hour}:00:00Z`, listConversationKey: "saved-conversation", subject: "Enquiry", status: "Received",
    source: "shopify", direction: "inbound", contact: buyer, company: "Confirmed company", companyId: customer, body: id, preview: "", ...fields };
}

function fixture() {
  const contacts = [{ email: buyer, company_id: customer }, { email: alternate, company_id: customer }, { email: "outside@example.test", company_id: "another-customer" }];
  const mailbox = { id: "mailbox-1", userId: "member-1", email: "staff@example.test", type: "workspace", isActive: true };
  const mailboxes = [mailbox];
  const messages = [message("permitted", 0, { contact: alternate }), message("different-owner", 1, { contact: "outside@example.test", companyId: "another-customer" }),
    message("unknown-cc", 3, { cc: [{ address: cc }] }), message("selected", 4)];
  let owner = "member-1";
  let unavailable = false;
  const crmOriginals = new Map<string, InboxEmailItem>();
  const db = { from(table: string) {
    let filters: string[] = [];
    const assignment = new Map<string, string>();
    const query = {
      select() { return query; }, order() { return query; }, range() { return query; }, abortSignal() { return query; },
      eq(key: string, value: string) { assignment.set(key, value); return query; },
      or(expression: string) { filters = expression.split(",").map(part => JSON.parse(part.slice("email.ilike.".length))); return query; },
      async maybeSingle() { return { data: assignment.get("owner_id") === owner && assignment.get("company_id") === customer ? { company_id: customer } : null, error: unavailable ? new Error("Assignment lookup unavailable") : null }; },
      async throwOnError() { assert.equal(table, "contacts"); return { data: contacts.filter(contact => filters.includes(contact.email)) }; },
    };
    return query;
  } };
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "node:crypto": { createHash }, "../ai/customer-access.ts": access,
    "../company-email.ts": { emailParticipantAddresses }, "../email-customer-context.ts": { emailCustomerContext }, "../email-inbox.ts": {},
    "../email-provider.ts": { validProviderFolder }, "../email-threading.ts": { groupEmailConversations, normalizeMessageId },
    "../mailbox-utils.ts": { defaultViewerMailbox }, "../supabase/admin.ts": { createSupabaseAdmin: () => db },
    "../workspace-context.ts": { withWorkspaceViewer: (_viewer: WorkspaceViewer, run: () => unknown) => run() },
    "./company-email-access.ts": { listCompanyEmailMailboxes: async () => [mailbox], getCompanyEmailScope: async () => ({ emails: contacts.filter(contact => contact.company_id === customer).map(contact => contact.email) }) },
    "./crm-email-content.ts": { readCrmReceivedEmail: async (_viewer: WorkspaceViewer, id: string) => ({ email: crmOriginals.get(id) }) }, "./email-pagination.ts": { getEmailInboxPageData: async () => ({ emails: messages }) },
    "./inbox-companies.ts": { listInboxCompanies: async () => ({ companies: [] }) }, "./mailboxes.ts": { getViewerMailboxes: async () => mailboxes },
    "./mailbox-sync.ts": {},
  };
  const exports = {};
  vm.runInNewContext(source, { exports, require: (name: string) => dependencies[name] });
  return { ...exports as ContextModule, mailboxes, mailbox, messages, contacts, crmOriginals,
    transfer: () => { owner = "member-2"; }, interruptAssignmentCheck: () => { unavailable = true; } };
}

test("email summary uses the stored thread, detects contradictory CCs and denies reassigned conversations", async () => {
  const f = fixture();
  const request = { messageId: "selected", mailboxId: f.mailbox.id, text: "forged body", conversationId: "forged-thread" };
  const first = await f.readEmailSummaryContext(actor("operator"), request, options);
  assert.equal(first?.input.conversationId, "saved-conversation");
  assert.equal(first?.input.text, "selected");
  assert.equal(first?.input.conversationHistory.map(message => message.body).join(","), "permitted,unknown-cc");
  assert.equal(await f.readEmailSummaryContext(actor("operator"), { ...request, messageId: "forged-id" }, options), null);

  f.contacts.push({ email: cc, company_id: "another-customer" });
  await assert.rejects(first!.assertAccess(), access.AiCustomerAccessError);
  const second = await f.readEmailSummaryContext(actor("viewer"), request, options);
  assert.equal(second?.input.conversationHistory.map(message => message.body).join(","), "permitted");
  assert.notEqual(first?.accessScope, second?.accessScope);
  assert.equal(await f.readEmailSummaryContext(actor("bd_manager"), { ...request, messageId: "unknown-cc" }, options), null);

  f.transfer();
  await assert.rejects(second!.assertAccess(), access.AiCustomerAccessError);
  await assert.rejects(f.readEmailSummaryContext(actor("viewer"), request, options), access.AiCustomerAccessError);
  assert.equal((await f.readEmailSummaryContext(actor("admin"), request, options))?.input.text, "selected");
});

test("admins can analyze verified customer correspondence across staff personal mailboxes", async () => {
  const f = fixture();
  f.mailboxes.length = 0;
  f.mailbox.type = "personal";
  f.mailbox.userId = "member-2";
  f.messages.push(message("private", 5, { contact: "unknown@example.test", companyId: null }));
  const request = { messageId: "selected", mailboxId: f.mailbox.id };
  assert.equal((await f.readEmailSummaryContext(actor("admin"), request, options))?.input.text, "selected");
  assert.equal(await f.readEmailSummaryContext(actor("admin"), { ...request, messageId: "private" }, options), null);
  assert.equal(await f.readEmailSummaryContext(actor("operator"), request, options), null);
});

test("email summary drops follow-up metadata from a conflicting original and fails closed when assignment cannot be rechecked", async () => {
  const f = fixture();
  const followUpAt = "2026-12-09T03:00:00Z";
  f.messages.push(message("crm", 2, { crmEmailId: "crm", source: "crm", bodyLoaded: false, followUpAt }));
  f.crmOriginals.set("crm", message("crm", 2, { cc: [{ address: "outside@example.test" }] }));
  const result = await f.readEmailSummaryContext(actor("operator"), { messageId: "selected", mailboxId: f.mailbox.id }, options);
  assert.equal(result?.input.currentFollowUpAt, undefined);
  assert.equal(result?.input.conversationHistory.some(item => item.body === "crm"), false);
  f.interruptAssignmentCheck();
  await assert.rejects(result!.assertAccess(), error => error instanceof access.AiCustomerAccessError && error.cause instanceof Error);
});

test("reply context keeps the full latest inbound and later sent messages when the inquiry predates the analysis window", async () => {
  const f = fixture();
  const inquiry = "I am opening a wholesale account. ".repeat(90) + "Please include shipping costs to South Florida.";
  const inbound = message("inbound", 0, { crmEmailId: "inbound", source: "crm", bodyLoaded: false });
  const sent = Array.from({ length: 9 }, (_, index) => message(`sent-${index}`, index + 1, { direction: "outbound", status: "Sent" }));
  f.messages.splice(0, f.messages.length, inbound, ...sent);
  f.crmOriginals.set("inbound", { ...inbound, body: inquiry, bodyLoaded: true, cc: [{ address: cc }] });
  const request = { messageId: sent.at(-1)!.id, mailboxId: f.mailbox.id };
  const summary = await f.readEmailSummaryContext(actor("operator"), request, options);
  assert.equal(summary?.input.conversationHistory.some(item => item.direction === "inbound"), false);

  const reply = await f.readEmailSummaryContext(actor("operator"), { ...request, purpose: "reply" }, options);
  assert.equal(reply?.input.conversationHistory[0]?.body, inquiry);
  assert.equal(reply?.input.conversationHistory.at(-1)?.body, "sent-7");
  assert.equal(reply?.input.text, "sent-8");

  f.contacts.push({ email: cc, company_id: "another-customer" });
  await assert.rejects(reply!.assertAccess(), access.AiCustomerAccessError);
  assert.equal(await f.readEmailSummaryContext(actor("operator"), { ...request, purpose: "reply" }, options), null);
  f.contacts.pop();
  f.crmOriginals.clear();
  assert.equal(await f.readEmailSummaryContext(actor("operator"), { ...request, purpose: "reply" }, options), null);
});
