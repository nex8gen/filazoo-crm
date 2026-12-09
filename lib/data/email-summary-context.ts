import "server-only";
import { createHash } from "node:crypto";
import { AiCustomerAccessError, assertAiCustomerAccess } from "../ai/customer-access.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { emailParticipantAddresses } from "../company-email.ts";
import { emailCustomerContext } from "../email-customer-context.ts";
import { createEmailInboxReadContext, getEmailInboxBackendData, type InboxEmailItem } from "../email-inbox.ts";
import { validProviderFolder } from "../email-provider.ts";
import { groupEmailConversations, normalizeMessageId } from "../email-threading.ts";
import { defaultViewerMailbox } from "../mailbox-utils.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { getCompanyEmailScope, listCompanyEmailMailboxes } from "./company-email-access.ts";
import { readCrmReceivedEmail } from "./crm-email-content.ts";
import { getEmailInboxPageData } from "./email-pagination.ts";
import { listInboxCompanies } from "./inbox-companies.ts";
import { getViewerMailboxes, type WorkspaceMailboxRecord } from "./mailboxes.ts";
import { loadMailboxMessageContent, mailboxSyncKey } from "./mailbox-sync.ts";

type SummaryIdentifiers = { messageId: string; mailboxId?: string | null; providerFolder?: string; purpose?: "reply" };
type SummaryPolicy = { customers: boolean; billing: boolean };
type Database = ReturnType<typeof createSupabaseAdmin>;

const addressOf = (message: InboxEmailItem) => message.contact.trim().toLowerCase();
const accessDenied = (cause?: unknown) => new AiCustomerAccessError("This conversation is unavailable or is no longer assigned to you.", { cause });

function usableMessage(message: InboxEmailItem) {
  return !message.demo && !message.providerRemoved && message.providerKind !== "drafts"
    && (message.direction === "inbound" || /^sent$/i.test(message.status));
}

async function contactOwners(db: Database, addresses: string[], signal?: AbortSignal) {
  const owners = new Map<string, Set<string>>();
  const unique = [...new Set(addresses)];
  for (let start = 0; start < unique.length; start += 50) {
    const filters = unique.slice(start, start + 50).map(address => `email.ilike.${JSON.stringify(address.replace(/[\\%_]/g, "\\$&"))}`);
    for (let offset = 0; ; offset += 500) {
      let query = db.from("contacts").select("email,company_id").or(filters.join(",")).order("id").range(offset, offset + 499);
      if (signal) query = query.abortSignal(signal);
      const { data } = await query.throwOnError();
      for (const contact of data ?? []) {
        const address = contact.email.trim().toLowerCase();
        const companies = owners.get(address) ?? new Set<string>();
        companies.add(contact.company_id);
        owners.set(address, companies);
      }
      if ((data?.length ?? 0) < 500) break;
    }
  }
  return owners;
}

async function customerScope(viewer: WorkspaceViewer, db: Database, companyId: string, address: string, signal?: AbortSignal) {
  await assertAiCustomerAccess(viewer, companyId, db);
  const company = await getCompanyEmailScope(viewer, companyId);
  if (!company) throw accessDenied();
  const addresses = [...new Set(company.emails.map(email => email.trim().toLowerCase()).filter(Boolean))];
  const owners = await contactOwners(db, addresses, signal);
  const verified = new Set(addresses.filter(email => owners.get(email)?.size === 1 && owners.get(email)?.has(companyId)).sort());
  if (!verified.has(address)) throw accessDenied();
  return verified;
}

function conflictingParticipants(owners: Map<string, Set<string>>, companyId: string) {
  return new Map([...owners].flatMap(([address, companies]) => {
    const others = [...companies].filter(company => company !== companyId).sort();
    return others.length ? [[address, others] as const] : [];
  }).sort(([left], [right]) => left.localeCompare(right)));
}

async function summaryMailbox(viewer: WorkspaceViewer, mailboxId?: string | null) {
  const mailboxes = await getViewerMailboxes(viewer.id);
  if (!mailboxId) return { mailbox: defaultViewerMailbox(mailboxes), mailboxes };
  const ownMailbox = mailboxes.find(mailbox => mailbox.id === mailboxId);
  const mailbox = ownMailbox ?? (viewer.role === "admin" ? (await listCompanyEmailMailboxes()).find(candidate => candidate.id === mailboxId) : undefined);
  return { mailbox: mailbox ?? null, mailboxes: mailbox && !ownMailbox ? [...mailboxes, mailbox] : mailboxes };
}

async function savedThread(viewer: WorkspaceViewer, identifiers: SummaryIdentifiers, mailbox: WorkspaceMailboxRecord | null, mailboxes: WorkspaceMailboxRecord[]) {
  if (mailbox) {
    const folder = identifiers.providerFolder;
    const folders = ["all", ...(folder && validProviderFolder(folder) ? [`provider:${folder}`] : []), "trash", "spam"];
    for (const folder of folders) {
      const page = await getEmailInboxPageData({ viewer, mailboxes, mailboxId: mailbox.id, request: { folder }, thread: identifiers.messageId });
      const selected = page.emails.find(message => message.id === identifiers.messageId);
      if (selected?.listConversationKey) return { id: selected.listConversationKey, selected, messages: page.emails.filter(message => message.listConversationKey === selected.listConversationKey) };
      // A page requested with a missing target can still contain other conversations.
    }
    return null;
  }
  const snapshot = await getEmailInboxBackendData({ syncMailbox: false, history: true, context: createEmailInboxReadContext(viewer, mailboxes, undefined, undefined, { history: true }) });
  for (const [id, messages] of groupEmailConversations(snapshot.emails)) {
    const selected = messages.find(message => message.id === identifiers.messageId);
    if (selected) return { id, selected, messages };
  }
  return null;
}

async function readSummaryBody(viewer: WorkspaceViewer, mailbox: WorkspaceMailboxRecord | null, message: InboxEmailItem) {
  if (message.bodyLoaded !== false) return { body: message.body.trim(), participants: emailParticipantAddresses(message) };
  if (message.crmEmailId) {
    const result = await readCrmReceivedEmail(viewer, message.crmEmailId);
    return result && result.email.id === message.crmEmailId && addressOf(result.email) === addressOf(message)
      && normalizeMessageId(result.email.messageId) === normalizeMessageId(message.messageId)
      ? { body: result.email.body.trim(), participants: emailParticipantAddresses(result.email) } : null;
  }
  const folder = message.providerFolder ?? "INBOX";
  if (!mailbox || !message.uid || !message.uidValidity || message.mailboxKey !== mailboxSyncKey(mailbox, folder)) return null;
  const email = await loadMailboxMessageContent(mailbox, message.uid, message.uidValidity, folder);
  return email.bodyLoaded !== false && email.id === message.id && addressOf(email) === addressOf(message)
    && normalizeMessageId(email.messageId) === normalizeMessageId(message.messageId)
    ? { body: email.body.trim(), participants: emailParticipantAddresses(email) } : null;
}

/** Resolve the exact stored email and thread within an authenticated workspace. */
export function readEmailSummaryContext(viewer: WorkspaceViewer, identifiers: SummaryIdentifiers, policy: SummaryPolicy, signal?: AbortSignal) {
  return withWorkspaceViewer(viewer, async () => {
    signal?.throwIfAborted();
    const db = createSupabaseAdmin();
    const { mailbox, mailboxes } = await summaryMailbox(viewer, identifiers.mailboxId);
    if (identifiers.mailboxId && !mailbox) return null;
    const thread = await savedThread(viewer, identifiers, mailbox, mailboxes);
    if (!thread || !usableMessage(thread.selected)) return null;
    const { selected } = thread;
    const address = addressOf(selected);
    if (!address.includes("@")) return null;
    const owners = (await contactOwners(db, [address], signal)).get(address);
    const companyId = owners?.size === 1 ? [...owners][0] : null;
    const restricted = viewer.role !== "admin" || (mailbox?.type === "personal" && mailbox.userId !== viewer.id);
    if (restricted && (!companyId || (selected.companyId && selected.companyId !== companyId))) return null;
    const permitted = restricted && companyId ? await customerScope(viewer, db, companyId, address, signal) : null;
    const recent = thread.messages.filter(message => usableMessage(message) && (!permitted || (permitted.has(addressOf(message)) && (!message.companyId || message.companyId === companyId))))
      .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp) || left.id.localeCompare(right.id));
    const storedParticipants = new Set(recent.flatMap(emailParticipantAddresses).filter(email => !permitted?.has(email)));
    const storedConflicts = permitted && companyId ? conflictingParticipants(await contactOwners(db, [...storedParticipants], signal), companyId) : null;
    if (storedConflicts && emailParticipantAddresses(selected).some(email => storedConflicts.has(email))) return null;
    const visible = recent.filter(message => !storedConflicts || !emailParticipantAddresses(message).some(email => storedConflicts.has(email)));
    const selectedIndex = visible.findIndex(message => message.id === selected.id);
    const recentHistory = visible.slice(Math.max(0, selectedIndex - 7), selectedIndex);
    // A later outbound message can move the buyer's request outside the normal analysis window.
    const latestInbound = identifiers.purpose === "reply"
      ? visible.findLast((message, index) => index <= selectedIndex && message.direction === "inbound")
      : undefined;
    if (latestInbound && latestInbound.id !== selected.id && !recentHistory.some(message => message.id === latestInbound.id))
      recentHistory.unshift(latestInbound);
    const [latest, history, company] = await Promise.all([
      readSummaryBody(viewer, mailbox, selected),
      Promise.all(recentHistory.map(async message => ({ message, content: await readSummaryBody(viewer, mailbox, message).catch(() => null) }))),
      policy.customers && companyId ? listInboxCompanies([selected], new Map([[address, companyId]]), signal).then(result => result.companies.find(company => company.id === companyId)) : undefined,
    ]);
    if (!latest?.body) return null;
    const participants = [...new Set([...storedParticipants, ...latest.participants, ...history.flatMap(item => item.content?.participants ?? [])])]
      .filter(email => !permitted?.has(email));
    const conflicts = permitted && companyId ? conflictingParticipants(await contactOwners(db, participants, signal), companyId) : null;
    if (conflicts && latest.participants.some(email => conflicts.has(email))) return null;
    if (latestInbound && latestInbound.id !== selected.id) {
      const inbound = history.find(({ message }) => message.id === latestInbound.id)?.content;
      if (!inbound?.body || inbound.participants.some(email => conflicts?.has(email))) return null;
    }
    const conflictScope = JSON.stringify(conflicts ? [...conflicts] : null);
    // CRM copies can acquire header participants only when the original is hydrated.
    // A cache entry using those addresses cannot be reused after they leave the checked window.
    const hydratedOnly = permitted ? participants.filter(email => !storedParticipants.has(email)).sort() : [];
    const scope = JSON.stringify([mailbox?.id ?? null, mailbox?.type, mailbox?.userId, mailbox?.email, companyId, permitted && [...permitted], conflictScope, hydratedOnly]);
    const accessScope = createHash("sha256").update(scope).digest("hex");
    const assertAccess = () => withWorkspaceViewer(viewer, async () => {
      try {
        const currentMailbox = (await summaryMailbox(viewer, mailbox?.id ?? null)).mailbox;
        if (currentMailbox?.id !== mailbox?.id || currentMailbox?.type !== mailbox?.type || currentMailbox?.userId !== mailbox?.userId || currentMailbox?.email !== mailbox?.email) throw accessDenied();
        if (permitted && companyId) {
          const db = createSupabaseAdmin();
          const [current, owners] = await Promise.all([customerScope(viewer, db, companyId, address), contactOwners(db, participants)]);
          if (current.size !== permitted.size || [...permitted].some(email => !current.has(email))
            || JSON.stringify([...conflictingParticipants(owners, companyId)]) !== conflictScope) throw accessDenied();
        }
      } catch (error) {
        throw error instanceof AiCustomerAccessError ? error : accessDenied(error);
      }
    });

    await assertAccess();
    const customer = emailCustomerContext(company);
    const profile = policy.customers ? customer.customerProfile ?? { companyName: selected.company, contactName: selected.contactName } : undefined;
    const authorizedHistory = history.flatMap(({ message, content }) => content?.body && !content.participants.some(email => conflicts?.has(email))
      ? [{ message, body: content.body }] : []);
    return {
      input: {
        companyId, messageId: selected.id, conversationId: thread.id, mailboxId: mailbox?.id ?? null,
        messageTimestamp: selected.timestamp, subject: selected.subject.slice(0, 500), messageSource: selected.source,
        messageDirection: selected.direction, text: latest.body.slice(0, 20_000), recipient: address.slice(0, 200),
        customerProfile: profile ? { ...profile, ...(policy.billing ? {} : { currency: undefined }) } : undefined,
        currentFollowUpAt: selected.followUpAt ?? authorizedHistory.findLast(({ message }) => message.followUpAt)?.message.followUpAt,
        conversationHistory: authorizedHistory.map(({ message, body }) => ({ direction: message.direction, subject: message.subject.slice(0, 500), body: body.slice(0, message.id === latestInbound?.id ? 20_000 : 2_000), timestamp: message.timestamp })),
      },
      recipientName: selected.contactName,
      assignedManagerName: customer.ownerId ? customer.ownerName : undefined,
      accessScope,
      assertAccess,
    };
  });
}
