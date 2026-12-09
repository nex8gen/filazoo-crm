import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import type { WorkspaceViewer } from "../lib/auth.ts";
import { emailParticipantAddresses } from "../lib/company-email.ts";
import type { InboxEmailItem } from "../lib/email-inbox.ts";
import { normalizeMessageId } from "../lib/email-threading.ts";

type Email = InboxEmailItem & { companyId: string };
const viewer = { id: "sales", workspaceId: "workspace", role: "operator" } as WorkspaceViewer;
const mailbox = { id: "staff-mailbox", email: "staff@example.test", imapUsername: "staff@example.test" };
const contact = "buyer@example.test";

function email(uid: number, overrides: Partial<Email> = {}): Email {
  return { id: `mail-${uid}`, uid, uidValidity: 7, mailboxId: mailbox.id, mailboxKey: "sent-key", providerFolder: "Sent", providerKind: "sent",
    messageId: `<mail-${uid}@example.test>`, contact, companyId: "assigned", company: "Buyer", direction: "outbound", status: "Sent",
    timestamp: "2026-11-27T01:00:00Z", subject: "A question", preview: "", body: "", bodyLoaded: false, ...overrides };
}

function fixture() {
  type Row = Record<string, unknown>;
  const rows: Record<string, Row[]> = { contacts: [{ email: contact, company_id: "assigned" }], mailbox_message_content: [], emails: [] };
  const snapshots: InboxEmailItem[] = [];
  const provider: InboxEmailItem[] = [];
  const cachedUidReads: number[][] = [];
  const uidFetches: number[][] = [];
  let assigned = ["assigned"];
  let onFetch = () => {};
  function read(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    const query = {
      select: () => query, abortSignal: () => query, order: () => query, range: () => query, throwOnError: () => query,
      or(expression: string) {
        const emails = [...expression.matchAll(/email\.ilike\.("(?:\\.|[^"\\])*")/g)].map(match => JSON.parse(match[1]));
        filters.push(row => emails.includes(row.email));
        return query;
      },
      eq(column: string, value: unknown) { filters.push(row => row[column] === value); return query; },
      in(column: string, values: unknown[]) {
        filters.push(row => values.includes(row[column]));
        if (table === "mailbox_message_content" && column === "uid") cachedUidReads.push(Array.from(values, Number));
        return query;
      },
      then(resolve: (value: { data: Row[]; error: null }) => void) {
        resolve({ data: rows[table].filter(row => filters.every(filter => filter(row))), error: null });
      },
    };
    return query;
  }
  const code = ts.transpileModule(readFileSync(new URL("../lib/ai/customer-email-search-content.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = {
    "server-only": {}, "../company-email": { emailParticipantAddresses }, "../email-threading": { normalizeMessageId },
    "../data/ai-settings": { requireAiData: async (...keys: string[]) => assert.deepEqual(keys, ["emails", "customers"]) },
    "../data/company-email-access": { listCompanyEmailMailboxes: async () => [mailbox] },
    "../data/mailboxes": { mailboxHasImap: () => true },
    "../data/mailbox-sync": { mailboxSyncKey: (_mailbox: unknown, folder: string) => `${folder.toLowerCase()}-key`, savedProviderFolders: async () => [{ kind: "sent", path: "Sent" }] },
    "../mailbox-snapshot-reader": { readMailboxSnapshots: async () => [{ mailbox_key: "sent-key", uid_validity: 7, messages: snapshots }] },
    "../mailbox-imap": {
      withMailboxSyncSessions: (run: () => unknown) => run(),
      async receiveMailboxMessages(_mailbox: unknown, options: { uids: number[]; uidValidity: number; folder: string; kind: string; headersOnly: boolean }) {
        assert.equal(options.uidValidity, 7);
        assert.equal(options.folder, "Sent");
        assert.equal(options.kind, "sent");
        assert.equal(options.headersOnly, false);
        uidFetches.push([...options.uids]);
        onFetch();
        return provider.filter(item => options.uids.includes(item.uid!));
      },
    },
    "../supabase/admin": { createSupabaseAdmin: () => ({ from: read }) },
    "../workspace-context": { withWorkspaceViewer: (actor: WorkspaceViewer, work: () => unknown) => { assert.equal(actor.workspaceId, viewer.workspaceId); return work(); } },
    "./customer-access.ts": { assignedAiCustomerIds: async () => assigned },
    "./customer-email-history": { isCustomerHistoryMessage: (mail: Email) => !mail.demo && !mail.providerRemoved && mail.providerKind !== "drafts" },
  };
  const exports = {} as typeof import("../lib/ai/customer-email-search-content.ts");
  vm.runInNewContext(code, { exports, require: (name: string) => dependencies[name], AbortSignal, Error });
  return { rows, snapshots, provider, cachedUidReads, uidFetches, run: exports.loadCustomerEmailSearchContent, reassignOnFetch() { onFetch = () => { assigned = []; }; } };
}

test("email search reads exact cached, provider and CRM bodies only for verified customer history", async () => {
  const app = fixture();
  const cached = email(1), archived = email(2), unassigned = email(3, { companyId: "someone-else" });
  const deleted = email(4), wrongMime = email(5), stale = email(6, { uidValidity: 6 });
  const crm = email(7, { uid: undefined, source: "crm", crmEmailId: "reply-row", direction: "inbound" });
  const unrelated = email(8, { contact: "unknown@example.test" });
  app.snapshots.push(cached, archived, unassigned, { ...deleted, providerRemoved: true }, wrongMime, stale, unrelated);
  app.rows.mailbox_message_content.push({ uid: 1, mailbox_key: "sent-key", uid_validity: 7, content: { ...cached, body: "Cached PLA inquiry", bodyLoaded: true } });
  app.rows.emails.push({ id: "reply-row", direction: "received", body: "Stored CRM PLA reply", message_id: crm.messageId, contacts: { company_id: "assigned", email: contact } });
  app.provider.push({ ...archived, body: "PLA mentioned in an old sent email", bodyLoaded: true },
    { ...wrongMime, contact: "somebody-else@example.test", body: "Private message", bodyLoaded: true });
  const result = await app.run(viewer, [cached, archived, unassigned, deleted, wrongMime, stale, crm, unrelated]);
  assert.deepEqual(app.cachedUidReads, [[1, 2, 5]]);
  assert.deepEqual(app.uidFetches, [[2, 5]]);
  assert.deepEqual(Array.from(result, mail => [mail.id, mail.body, mail.bodyLoaded]), [
    [cached.id, "Cached PLA inquiry", true], [archived.id, "PLA mentioned in an old sent email", true], [deleted.id, "", false],
    [wrongMime.id, "", false], [stale.id, "", false], [crm.id, "Stored CRM PLA reply", true],
  ]);
});

test("email search drops conversation content when an assignment changes during body loading", async () => {
  const app = fixture();
  const message = email(1);
  app.snapshots.push(message);
  app.provider.push({ ...message, body: "Private after reassignment", bodyLoaded: true });
  app.reassignOnFetch();
  assert.equal((await app.run(viewer, [message])).length, 0);
  assert.deepEqual(app.uidFetches, [[1]]);
});
