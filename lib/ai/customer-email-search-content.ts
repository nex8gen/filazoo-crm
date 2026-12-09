import "server-only";
import type { WorkspaceViewer } from "../auth";
import { emailParticipantAddresses } from "../company-email";
import { requireAiData } from "../data/ai-settings";
import { listCompanyEmailMailboxes } from "../data/company-email-access";
import { mailboxHasImap, type WorkspaceMailboxRecord } from "../data/mailboxes";
import { mailboxSyncKey, savedProviderFolders } from "../data/mailbox-sync";
import type { InboxEmailItem } from "../email-inbox";
import { normalizeMessageId } from "../email-threading";
import { receiveMailboxMessages, withMailboxSyncSessions } from "../mailbox-imap";
import { readMailboxSnapshots } from "../mailbox-snapshot-reader";
import { createSupabaseAdmin } from "../supabase/admin";
import { withWorkspaceViewer } from "../workspace-context";
import { assignedAiCustomerIds } from "./customer-access.ts";
import { isCustomerHistoryMessage } from "./customer-email-history";

type SearchEmail = InboxEmailItem & { companyId: string };
type Database = ReturnType<typeof createSupabaseAdmin>;
type Source = {
  mailbox: WorkspaceMailboxRecord;
  key: string;
  folder: string;
  kind: string;
  validity: number;
  messages: Map<number, SearchEmail[]>;
};

function matchesIdentity(message: InboxEmailItem, candidate: SearchEmail) {
  return isCustomerHistoryMessage(message)
    && normalizeMessageId(message.messageId) === normalizeMessageId(candidate.messageId)
    && emailParticipantAddresses(message).includes(candidate.contact.trim().toLowerCase());
}

function matchesMime(message: InboxEmailItem, source: Source, candidate: SearchEmail) {
  return message.uid === candidate.uid && Number(message.uidValidity) === source.validity
    && message.bodyLoaded !== false && typeof message.body === "string"
    && matchesIdentity(message, candidate);
}

async function forEachConcurrent<T>(items: readonly T[], work: (item: T) => Promise<void>) {
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (index < items.length) await work(items[index++]!);
  }));
}

async function verifySearchContacts(db: Database, viewer: WorkspaceViewer, pending: SearchEmail[], signal: AbortSignal) {
  const addresses = [...new Set(pending.map(email => email.contact.trim().toLowerCase()).filter(Boolean))];
  const owners = new Map<string, Set<string>>();
  for (let offset = 0; offset < addresses.length; offset += 80) {
    const filters = addresses.slice(offset, offset + 80).map(address => `email.ilike.${JSON.stringify(address.replace(/[\\%_]/g, "\\$&"))}`).join(",");
    for (let start = 0; ; start += 500) {
      const { data } = await db.from("contacts").select("company_id,email").or(filters)
        .order("id").range(start, start + 499).abortSignal(signal).throwOnError();
      for (const row of data ?? []) {
        const address = row.email.trim().toLowerCase(), ids = owners.get(address) ?? new Set<string>();
        ids.add(row.company_id);
        owners.set(address, ids);
      }
      if ((data?.length ?? 0) < 500) break;
    }
  }
  return pending.filter(email => {
    const ids = owners.get(email.contact.trim().toLowerCase());
    return ids?.has(email.companyId) && (viewer.role === "admin" || ids.size === 1);
  });
}

async function readCrmBodies(db: Database, candidates: SearchEmail[], bodies: Map<SearchEmail, string>, signal: AbortSignal) {
  const crmEmails = candidates.filter(email => email.source === "crm" && email.crmEmailId && !email.uid);
  const ids = [...new Set(crmEmails.map(email => email.crmEmailId!))];
  const pages = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, index * 100 + 100));
  await forEachConcurrent(pages, async page => {
    if (signal.aborted) return;
    const { data, error } = await db.from("emails").select("id,body,message_id,contacts!inner(company_id,email)")
      .eq("direction", "received").in("id", page).abortSignal(signal);
    if (error) return;
    type Row = { id: string; body: string | null; message_id: string | null; contacts: { company_id: string; email: string } | { company_id: string; email: string }[] };
    const records = new Map(((data ?? []) as unknown as Row[]).map(row => [row.id, row]));
    for (const candidate of crmEmails) {
      const row = records.get(candidate.crmEmailId!);
      const contact = row && (Array.isArray(row.contacts) ? row.contacts[0] : row.contacts);
      if (row?.body != null && contact?.company_id === candidate.companyId && contact.email.trim().toLowerCase() === candidate.contact.trim().toLowerCase()
        && normalizeMessageId(row.message_id) === normalizeMessageId(candidate.messageId)) bodies.set(candidate, row.body);
    }
  });
}

async function verifiedMailboxSources(db: Database, candidates: SearchEmail[], mailboxes: WorkspaceMailboxRecord[], signal: AbortSignal) {
  const byId = new Map(mailboxes.map(mailbox => [mailbox.id, mailbox]));
  const sources = new Map<string, Source>();
  for (const email of candidates) {
    if (!email.mailboxId || !email.mailboxKey || !email.uid || !email.uidValidity) continue;
    const mailbox = byId.get(email.mailboxId), folder = email.providerFolder ?? "INBOX";
    if (!mailbox || mailboxSyncKey(mailbox, folder) !== email.mailboxKey) continue;
    const sourceId = `${email.mailboxKey}:${email.uidValidity}`;
    const source: Source = sources.get(sourceId) ?? { mailbox, key: email.mailboxKey, folder, kind: "inbox", validity: email.uidValidity, messages: new Map() };
    const copies = source.messages.get(email.uid) ?? [];
    copies.push(email);
    source.messages.set(email.uid, copies);
    sources.set(sourceId, source);
  }
  const keys = [...new Set([...sources.values()].map(source => source.key))];
  const pages = Array.from({ length: Math.ceil(keys.length / 40) }, (_, index) => keys.slice(index * 40, index * 40 + 40));
  const snapshots = new Map((await Promise.all(pages.map(page => readMailboxSnapshots(db, page, signal).catch(() => []))))
    .flat().map(row => [row.mailbox_key, row]));
  const folders = new Map<string, ReturnType<typeof savedProviderFolders>>();
  const verified: Source[] = [];
  await forEachConcurrent([...sources.values()], async source => {
    const saved = snapshots.get(source.key);
    if (!saved || Number(saved.uid_validity) !== source.validity || signal.aborted) return;
    if (source.folder !== "INBOX") {
      if (!folders.has(source.mailbox.id)) folders.set(source.mailbox.id, savedProviderFolders(source.mailbox, signal));
      const folder = (await folders.get(source.mailbox.id)!).find(folder => folder.path === source.folder);
      if (!folder || folder.kind === "drafts") return;
      source.kind = folder.kind;
    }
    const headers = new Map(saved.messages.map(message => [message.uid, message]));
    for (const [uid, copies] of source.messages) {
      const header = headers.get(uid);
      const matches = header && copies.filter(email => matchesIdentity(header, email));
      if (matches?.length) source.messages.set(uid, matches);
      else source.messages.delete(uid);
    }
    if (source.messages.size) verified.push(source);
  });
  return verified;
}

async function readMailboxBodies(db: Database, sources: Source[], bodies: Map<SearchEmail, string>, signal: AbortSignal) {
  const remember = (source: Source, message: InboxEmailItem) => {
    for (const candidate of source.messages.get(message.uid!) ?? []) {
      if (matchesMime(message, source, candidate)) bodies.set(candidate, message.body);
    }
  };
  await forEachConcurrent(sources, async source => {
    const uids = [...source.messages.keys()];
    for (let offset = 0; offset < uids.length && !signal.aborted; offset += 100) {
      const { data, error } = await db.from("mailbox_message_content").select("uid,content")
        .eq("mailbox_key", source.key).eq("uid_validity", source.validity).in("uid", uids.slice(offset, offset + 100)).abortSignal(signal);
      if (error) break;
      for (const row of data ?? []) if (row.content?.uid === row.uid) remember(source, row.content as InboxEmailItem);
    }
  });

  const sourcesByMailbox = new Map<string, Source[]>();
  for (const source of sources) {
    if (!mailboxHasImap(source.mailbox) || ![...source.messages.values()].some(candidates => candidates.some(candidate => !bodies.has(candidate)))) continue;
    sourcesByMailbox.set(source.mailbox.id, [...sourcesByMailbox.get(source.mailbox.id) ?? [], source]);
  }
  if (!sourcesByMailbox.size || signal.aborted) return;
  await withMailboxSyncSessions(() => forEachConcurrent([...sourcesByMailbox.values()], async mailboxSources => {
    for (const source of mailboxSources) {
      const pending = [...source.messages].filter(([, candidates]) => candidates.some(candidate => !bodies.has(candidate))).map(([uid]) => uid);
      async function read(uids: number[]): Promise<void> {
        if (signal.aborted) return;
        const messages = await receiveMailboxMessages(source.mailbox, { uids, limit: uids.length, uidValidity: source.validity, folder: source.folder, kind: source.kind, headersOnly: false });
        for (const message of messages) remember(source, message);
      }
      async function recoverBatch(uids: number[]): Promise<boolean> {
        try { await read(uids); return true; }
        catch (error) {
          if (!(error instanceof Error) || !/missing headers|omitted a preview part/i.test(error.message)) return false;
          if (uids.length < 2) return true;
          const middle = Math.ceil(uids.length / 2);
          return (await recoverBatch(uids.slice(0, middle))) && (await recoverBatch(uids.slice(middle)));
        }
      }
      for (let offset = 0; offset < pending.length && !signal.aborted; offset += 24) {
        if (!(await recoverBatch(pending.slice(offset, offset + 24)))) break;
      }
    }
  }), 8000);
}

/** Search existing customer-linked records without changing mailbox sync state. */
export async function loadCustomerEmailSearchContent(viewer: WorkspaceViewer, emails: readonly SearchEmail[], options: { signal?: AbortSignal } = {}): Promise<SearchEmail[]> {
  return withWorkspaceViewer(viewer, async () => {
    await requireAiData("emails", "customers");
    const signal = AbortSignal.any([AbortSignal.timeout(38_000), ...(options.signal ? [options.signal] : [])]);
    const db = createSupabaseAdmin();
    const assigned = await assignedAiCustomerIds(viewer, db);
    const allowed = assigned === null ? null : new Set(assigned);
    const eligible = emails.filter(email => isCustomerHistoryMessage(email) && (allowed === null || allowed.has(email.companyId)));
    const pending = eligible.filter(email => email.bodyLoaded === false);
    if (!pending.length) return eligible;

    const contacts = new Set(await verifySearchContacts(db, viewer, pending, signal));
    const mailboxCandidates = [...contacts].filter(email => email.uid && email.mailboxKey);
    const bodies = new Map<SearchEmail, string>();
    await Promise.all([
      readCrmBodies(db, [...contacts], bodies, signal),
      (async () => {
        if (!mailboxCandidates.length || signal.aborted) return;
        const mailboxes = await listCompanyEmailMailboxes().catch(() => []);
        const staff = new Set(mailboxes.flatMap(mailbox => [mailbox.email, mailbox.imapUsername].filter(Boolean).map(address => address!.trim().toLowerCase())));
        const sources = await verifiedMailboxSources(db, mailboxCandidates.filter(email => !staff.has(email.contact.trim().toLowerCase())), mailboxes, signal);
        await readMailboxBodies(db, sources, bodies, signal);
      })(),
    ]);
    const current = await assignedAiCustomerIds(viewer, db);
    const currentAllowed = current === null ? null : new Set(current);
    return eligible.flatMap(email => {
      if (currentAllowed !== null && !currentAllowed.has(email.companyId)) return [];
      if (email.bodyLoaded !== false) return [email];
      const body = bodies.get(email);
      if (!contacts.has(email)) return [];
      return [body === undefined ? email : { ...email, body, bodyLoaded: true }];
    });
  });
}
