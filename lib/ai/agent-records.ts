import "server-only";
import { requireAiData } from "../data/ai-settings";
import { createHash } from "node:crypto";
import type { WorkspaceViewer } from "../auth";
import { createSupabaseAdmin } from "../supabase/admin";
import { commerceDefaults } from "../company-commerce";
import { getEmailInboxBackendData, type EmailInboxBackendData, type InboxEmailItem } from "../email-inbox";
import { getEffectiveMailbox, getViewerMailbox, getViewerMailboxes } from "../data/mailboxes";
import { loadMailboxMessageContent, mailboxSyncKey } from "../data/mailbox-sync";
import { groupEmailConversations, replyTarget, replyReferences, threadKeyForEmail } from "../email-threading";
import type { agentEmailSchema, AgentEmailSearch } from "./workspace-assistant";
import type { z } from "zod";
import type { CustomerEmailHistoryContext } from "./customer-email-history";
import { assertAiCustomerAccess, assignedAiCustomerIds } from "./customer-access.ts";

/** Read only the signed-in user's accessible inbox; never trust client email bodies or headers. */
export async function loadAgentEmails(viewer: WorkspaceViewer, emailId?: string, companyId?: string, mailboxId?: string, accessOnly = false, accessSnapshots?: Map<string, Promise<EmailInboxBackendData>>) {
  await requireAiData("emails", "customers");
  function readInbox(id?: string) {
    const key = id ?? "default";
    const prior = accessOnly ? accessSnapshots?.get(key) : undefined;
    if (prior) return prior;
    const read = getEmailInboxBackendData({ syncMailbox: false, history: true, ...(id ? { mailboxId: id } : {}), authorizedViewer: viewer });
    if (accessOnly) accessSnapshots?.set(key, read);
    return read;
  }
  if (companyId) await assertAiCustomerAccess(viewer, companyId, createSupabaseAdmin());
  let inbox: EmailInboxBackendData;
  try { inbox = await readInbox(mailboxId); }
  catch { inbox = await readInbox(); }
  if (viewer.role === "admin" && emailId && !mailboxId && !inbox.emails.some(email => email.id === emailId && !email.demo)) {
    for (const mailbox of await getViewerMailboxes(viewer.id)) {
      if (mailbox.id === inbox.selectedMailboxId) continue;
      const candidate = await readInbox(mailbox.id);
      if (candidate.emails.some(email => email.id === emailId && !email.demo)) { inbox = candidate; break; }
    }
  }
  if (companyId) {
    const { loadCustomerEmailHistories } = await import("./customer-email-history");
    const history = (await loadCustomerEmailHistories(viewer, [companyId])).get(companyId);
    if (!history) throw new Error("This customer's email history is unavailable.");
    inbox = { ...inbox, emails: history.emails.map(email => ({ ...email, companyId })) };
  } else if (viewer.role !== "admin" || (emailId && !inbox.emails.some(email => email.id === emailId && !email.demo))) {
    const authorized = await loadAgentEmailIndex(viewer);
    inbox = { ...inbox, emails: authorized.inbox.emails.filter(email => !mailboxId || email.mailboxId === mailboxId) };
  }
  const { emails } = inbox;
  const selected = emailId ? emails.find((email) => email.id === emailId && !email.demo) : null;
  if (emailId && !selected) throw new Error("The selected email is unavailable or you no longer have access to it.");
  // History only verifies visibility; never fetch MIME bodies or IMAP content.
  if (accessOnly) return { current: selected, messages: [], mailboxId: selected?.mailboxId ?? inbox.selectedMailboxId ?? null, companyId: selected?.companyId ?? null };
  const groups = groupEmailConversations(emails);
  const conversation = selected ? [...groups.entries()].find(([, messages]) => messages.some((email) => email.id === selected.id)) : null;
  const companyContacts = companyId ? await createSupabaseAdmin().from("contacts").select("email").eq("company_id", companyId) : null;
  if (companyContacts?.error) throw new Error("Unable to load this customer's email addresses.");
  const addresses = new Set((companyContacts?.data ?? []).map((contact) => contact.email?.trim().toLowerCase()));
  const history = selected
    ? conversation?.[1] ?? [selected]
    : emails.filter((email) => (email.companyId === companyId || addresses.has(email.contact.toLowerCase())) && !email.demo);
  const mailbox = inbox.selectedMailboxId ? await getViewerMailbox(viewer.id, inbox.selectedMailboxId) : await getEffectiveMailbox(viewer.id);
  const recent = [...history].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)).slice(-12);
  if (selected && !recent.some((email) => email.id === selected.id)) recent.unshift(selected);
  const messages = await Promise.all(recent.map(async (email) => {
    if (email.bodyLoaded !== false) return email;
    try {
      if (email.companyId) {
        const { loadCustomerEmailBody } = await import("./customer-email-history");
        return await loadCustomerEmailBody(viewer, email.companyId, email);
      }
      if (!mailbox || !email.uid || !email.uidValidity || email.mailboxKey !== mailboxSyncKey(mailbox)) throw new Error("Load this conversation before asking the agent to use it.");
      const full = await loadMailboxMessageContent(mailbox, email.uid, email.uidValidity);
      return { ...email, body: full.body, bodyLoaded: true };
    } catch (error) {
      if (email.id === selected?.id) throw error;
      return { ...email, body: "", bodyLoaded: false };
    }
  }));
  const loaded = selected ? messages.find((email) => email.id === selected.id) ?? selected : null;
  const current = loaded ? { ...loaded, threadId: conversation?.[0] || threadKeyForEmail(loaded) } : null;
  // Secondary contacts may not have been matched by the inbox's primary-contact map.
  const address = current?.contact.trim().toLowerCase();
  const matches = address ? await createSupabaseAdmin().from("contacts").select("company_id").eq("email", address) : null;
  if (matches?.error) throw new Error("Unable to match the email to its customer profile.");
  const companyIds = [...new Set((matches?.data ?? []).map((row) => row.company_id as string))];
  return { current, messages, mailboxId: current?.mailboxId ?? inbox.selectedMailboxId ?? null, companyId: companyIds.length === 1 ? companyIds[0] : null };
}

export function presentAgentEmail(email: InboxEmailItem) {
  return { id: email.id, direction: email.direction, status: email.status, from: email.from, to: email.to, contact: email.contact, replyTo: email.replyTo, subject: email.subject, text: email.bodyLoaded === false ? "" : email.body.slice(0, 12000), contentAvailable: email.bodyLoaded !== false, truncated: email.body.length > 12000, timestamp: email.timestamp, companyId: email.companyId, threadId: threadKeyForEmail(email) };
}

/** Uses the same access-filtered inbox as the email UI; never searches raw mailbox tables. */
export async function loadAgentEmailIndex(viewer: WorkspaceViewer, context: CustomerEmailHistoryContext = {}) {
  await requireAiData("emails", "customers");
  const { loadCustomerEmailHistories, isCustomerHistoryMessage } = await import("./customer-email-history");
  const db = createSupabaseAdmin(), companies = new Map<string, string>();
  for (let offset = 0; ; offset += 200) {
    const query = viewer.role === "admin" ? db.from("companies").select("id,name")
      : db.from("companies").select("id,name,pipeline!inner(owner_id)").eq("pipeline.owner_id", viewer.id);
    const { data, error } = await query.order("id").range(offset, offset + 199);
    if (error) throw new Error("Unable to verify customer conversation access.");
    for (const row of data ?? []) companies.set(row.id, row.name);
    if ((data?.length ?? 0) < 200) break;
  }
  const ids = [...companies.keys()];
  const emails: InboxEmailItem[] = [];
  let incomplete = false;
  for (let offset = 0; offset < ids.length; offset += 200) {
    const histories = await loadCustomerEmailHistories(viewer, ids.slice(offset, offset + 200), context);
    for (const [companyId, history] of histories) {
      if (!history) { incomplete = true; continue; }
      incomplete ||= Boolean(history.inboxError || history.mailboxReadFailed || history.mailboxSnapshotPartial || history.mailboxHistoryPartial);
      emails.push(...history.emails.filter(isCustomerHistoryMessage).map(email => ({ ...email, company: companies.get(companyId) || email.company, companyId })));
    }
  }
  const inbox = { emails, inboxError: incomplete ? "Some customer conversation history unavailable or incomplete" : null };
  return { inbox, viewerKey: emailSearchViewerKey(viewer), coverage: { mailboxesOmitted: 0, mailboxError: inbox.inboxError, customers: ids.length } };
}

type LinkedEmail = InboxEmailItem & { companyId: string };
type SearchEvidence = { messageId: string; timestamp: string; subject: string; direction: InboxEmailItem["direction"]; status: string; matchedIn: "body" | "quoted" | "subject" | "preview" | "customer"; excerpt: string };

const messagePageSize = 8;
const customerPageSize = 60;
const emailSearchViewerKey = (viewer: WorkspaceViewer) => JSON.stringify([viewer.workspaceId, viewer.id, viewer.role]);
const emailAddress = (email: InboxEmailItem) => email.contact.trim().toLowerCase();

/** Resolve current ownership with case-insensitive exact addresses, including secondary contacts. */
async function emailContactOwners(db: ReturnType<typeof createSupabaseAdmin>, emails: InboxEmailItem[]) {
  const addresses = [...new Set(emails.map(emailAddress).filter(Boolean))];
  const owners = new Map<string, Set<string>>();
  for (let start = 0; start < addresses.length; start += 50) {
    const filter = addresses.slice(start, start + 50).map(address => "email.ilike." + JSON.stringify(address.replace(/[\\%_]/g, "\\$&"))).join(",");
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await db.from("contacts").select("company_id,email").or(filter).order("id").range(offset, offset + 499);
      if (error) throw new Error("Unable to verify conversation customer ownership.");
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

function ownsEmail(email: LinkedEmail, owners: Map<string, Set<string>>) {
  const ids = owners.get(emailAddress(email));
  return ids?.size === 1 && ids.has(email.companyId);
}

async function matchingEmailEvidence(search: AgentEmailSearch) {
  const query = search.query.trim().replace(/\s+/g, " ").toLowerCase();
  const terms = (search.terms ?? []).map(term => term.trim().replace(/\s+/g, " "));
  const patterns = terms.map(term => new RegExp("(?<![\\p{L}\\p{N}])" + term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])", "iu"));
  const literal = terms.some(term => term.toLowerCase() === query) ? "" : query;
  if (!literal && !patterns.length) return null;
  const { splitQuotedEmail } = await import("../email-content.ts");
  return (email: InboxEmailItem): SearchEvidence | null => {
    const available = email.bodyLoaded !== false;
    const body = available ? splitQuotedEmail(email.body) : null;
    const fields = [
      ["body", body?.current], ["subject", email.subject], ["quoted", body?.quoted],
      ["preview", available ? null : email.preview], ["customer", email.contact + " " + email.company],
    ] as const;
    for (const [matchedIn, field] of fields) {
      const text = field?.trim().replace(/\s+/g, " ") ?? "";
      const hit = patterns.map(pattern => pattern.exec(text)).find(match => match !== null);
      const index = hit?.index ?? (literal ? text.toLowerCase().indexOf(literal) : -1);
      if (index < 0) continue;
      const start = Math.max(0, index - 75);
      const end = Math.min(text.length, index + (hit?.[0].length ?? literal.length) + 130);
      return { messageId: email.id, timestamp: email.timestamp, subject: email.subject.slice(0, 240), direction: email.direction, status: email.status, matchedIn,
        excerpt: (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "") };
    }
    return null;
  };
}

function groupCustomerEmailMatches(rows: { email: LinkedEmail; evidence: SearchEvidence }[], href: (companyId: string) => string) {
  const groups = new Map<string, { name: string; inbound: SearchEvidence[]; outbound: SearchEvidence[] }>();
  for (const { email, evidence } of rows) {
    const group = groups.get(email.companyId) ?? { name: email.company, inbound: [], outbound: [] };
    group[email.direction].push(evidence);
    groups.set(email.companyId, group);
  }
  return [...groups].map(([companyId, { name, inbound, outbound }]) => ({
    companyId, name, href: href(companyId), matchingMessages: inbound.length + outbound.length,
    inbound: inbound.length, outbound: outbound.length,
    evidence: [...new Set([inbound.find(item => item.matchedIn === "body"), inbound[0], inbound.at(-1), outbound[0]].filter(item => item !== undefined))],
  })).sort((a, b) => Number(b.inbound > 0) - Number(a.inbound > 0));
}

async function searchEmailCandidates(viewer: WorkspaceViewer, emails: LinkedEmail[], context: CustomerEmailHistoryContext): Promise<LinkedEmail[]> {
  if (!emails.some(email => email.bodyLoaded === false)) return emails;
  // Reuse the same authorized source scan when trying another term or page in this request.
  const key = createHash("sha256").update(JSON.stringify([emailSearchViewerKey(viewer),
    emails.map(email => [email.companyId, email.mailboxKey, email.uidValidity, email.uid, email.id, email.messageId, email.contact]),
  ])).digest("hex");
  const cache = context.searchBodies ??= new Map<string, Promise<LinkedEmail[]>>();
  let read = cache.get(key);
  if (!read) {
    read = import("./customer-email-search-content.ts").then(({ loadCustomerEmailSearchContent }) => loadCustomerEmailSearchContent(viewer, emails, { signal: context.searchSignal }));
    cache.set(key, read);
  }
  try { return await read; }
  catch (error) { cache.delete(key); throw error; }
}

/** Search permission-scoped email before paging the matching evidence. */
export async function searchAgentEmails(viewer: WorkspaceViewer, search: AgentEmailSearch, index?: Promise<Awaited<ReturnType<typeof loadAgentEmailIndex>>>, context: CustomerEmailHistoryContext = {}) {
  await requireAiData("emails", "customers");
  const { customerEmailHref, isCustomerHistoryMessage, loadCustomerEmailBody, loadCustomerEmailHistories } = await import("./customer-email-history");
  const db = createSupabaseAdmin();
  const companyId = search.companyId;
  const history = companyId ? (await loadCustomerEmailHistories(viewer, [companyId], context)).get(companyId) : null;
  if (companyId && !history) throw new Error("This customer's email history is unavailable or you no longer have access to it.");
  const cachedIndex = companyId ? undefined : await index;
  const broad = companyId ? null : cachedIndex?.viewerKey === emailSearchViewerKey(viewer) ? cachedIndex : await loadAgentEmailIndex(viewer, context);
  const mailboxError = broad?.inbox.inboxError || (history && (history.inboxError || history.mailboxReadFailed || history.mailboxSnapshotPartial || history.mailboxHistoryPartial)
    ? "Some customer email history unavailable or incomplete" : null);
  const direction = search.direction ?? "inbound";
  const assignments = await assignedAiCustomerIds(viewer, db);
  const allowed = assignments && new Set(assignments);
  const scoped = (history?.emails ?? broad?.inbox.emails ?? []).filter(email => isCustomerHistoryMessage(email)
    && (direction === "all" || email.direction === direction) && (!search.emailId || email.id === search.emailId))
    .flatMap(email => {
      const id = companyId ?? email.companyId;
      return id && (!allowed || allowed.has(id)) ? [{ ...email, companyId: id }] : [];
    });
  const match = await matchingEmailEvidence(search);
  const loadBodies = Boolean(match || search.emailId);
  const verifyContacts = Boolean(loadBodies || allowed);
  const owners = await emailContactOwners(db, verifyContacts ? scoped : []);
  const verified = verifyContacts ? scoped.filter(email => ownsEmail(email, owners)) : scoped;
  const searched = loadBodies ? await searchEmailCandidates(viewer, verified, context) : verified;
  const currentIds = loadBodies && allowed ? new Set(await assignedAiCustomerIds(viewer, db)) : allowed;
  const accessible = searched.filter(email => !currentIds || currentIds.has(email.companyId));
  const unverifiedOwnership = scoped.length - accessible.length;
  const matched = accessible.flatMap(email => {
    const evidence = match?.(email);
    return !match || evidence ? [{ email, evidence }] : [];
  }).sort((a, b) => Date.parse(b.email.timestamp) - Date.parse(a.email.timestamp));
  if (search.emailId && !matched.length) throw new Error("The requested customer email is unavailable or does not match this search.");

  const groups = match && !companyId && !search.emailId
    ? groupCustomerEmailMatches(matched.flatMap(({ email, evidence }) => evidence ? [{ email, evidence }] : []), customerEmailHref) : null;
  const customerOffset = search.customerOffset ?? 0;
  const customerPage = groups && (search.offset === 0 || search.customerOffset !== undefined) ? groups.slice(customerOffset, customerOffset + customerPageSize) : null;
  const selected = groups && customerOffset > 0 ? [] : matched.slice(search.offset, search.offset + messagePageSize);
  const selectedOwners = verifyContacts ? owners : await emailContactOwners(db, selected.map(({ email }) => email));
  const messages = await Promise.all(selected.map(async ({ email, evidence }) => {
    const matchedCompany = ownsEmail(email, selectedOwners) ? email.companyId : null;
    const owner = companyId ?? matchedCompany;
    const loaded = !loadBodies && email.bodyLoaded === false && owner ? await loadCustomerEmailBody(viewer, owner, email, context) : email;
    return { ...presentAgentEmail({ ...loaded, companyId: matchedCompany }), mailboxId: email.mailboxId,
      href: customerEmailHref(email.companyId), ...(evidence ? { match: evidence } : {}) };
  }));
  const companyIds = companyId ? [companyId] : [...new Set(messages.flatMap(message => message.companyId ? [message.companyId] : []))];
  const companies = await Promise.all(companyIds.map(id => loadAgentCompany(id, false, viewer)));
  const unloadedBodiesNotSearched = accessible.filter(email => email.bodyLoaded === false).length;
  return { messages, companies, ...(customerPage ? { customerMatches: customerPage } : {}), coverage: {
    ...broad?.coverage,
    scope: "Customer-linked synced " + direction + " email across staff mailboxes, restricted to assigned customers for non-administrators",
    countsComplete: !mailboxError && !unloadedBodiesNotSearched && !unverifiedOwnership,
    mailboxError, scannedMessages: accessible.length, searchedBodies: accessible.length - unloadedBodiesNotSearched,
    unloadedBodiesNotSearched, unverifiedOwnership,
    conversations: new Set(matched.map(({ email }) => companyId ? threadKeyForEmail(email) : `${email.mailboxId}:${threadKeyForEmail(email)}`)).size,
    inbound: matched.filter(({ email }) => email.direction === "inbound").length,
    outbound: matched.filter(({ email }) => email.direction === "outbound").length,
    matching: matched.length, included: messages.length, offset: search.offset,
    nextOffset: (!groups || !customerOffset) && matched.length > search.offset + messagePageSize ? search.offset + messagePageSize : null,
    ...(groups ? { matchedCustomers: groups.length, customerOffset, nextCustomerOffset: groups.length > customerOffset + customerPageSize ? customerOffset + customerPageSize : null } : {}),
  } };
}

export async function prepareAgentEmail(email: z.infer<typeof agentEmailSchema>, viewer: WorkspaceViewer) {
  if (!email.sourceEmailId) return email;
  const context = await loadAgentEmails(viewer, email.sourceEmailId, undefined, email.mailboxId);
  const target = replyTarget(context.messages);
  if (!target || target.recipient.toLowerCase() !== email.to.toLowerCase()) throw new Error("A reply must use the selected conversation's recipient. Prepare a new email for a different recipient.");
  return { ...email, ...(context.mailboxId ? { mailboxId: context.mailboxId } : {}), threadId: context.current!.threadId || undefined, inReplyTo: target.parent.messageId?.match(/<[^<>\s]+>/)?.[0], references: replyReferences(target.parent) };
}

/** A complete editable snapshot, using raw values rather than display labels or defaults. */
export async function loadAgentCompany(companyId: string, includeBilling = true, viewer?: WorkspaceViewer) {
  if (!viewer) throw new Error("Authenticated AI customer access is required.");
  await requireAiData("customers", ...(includeBilling ? ["billing"] as const : []));
  const db = createSupabaseAdmin();
  await assertAiCustomerAccess(viewer, companyId, db);
  const [company, pipeline, profile, billing, contacts] = await Promise.all([
    db.from("companies").select("id,name,website,country,city,segment").eq("id", companyId).maybeSingle(),
    db.from("pipeline").select("next_followup_at").eq("company_id", companyId).maybeSingle(),
    db.from("company_profiles").select("summary,fit_score,interest_tags").eq("company_id", companyId).maybeSingle(),
    includeBilling ? db.from("customer_billing_profiles").select("profile").eq("company_id", companyId).maybeSingle() : { data: null, error: null },
    db.from("contacts").select("id,name,role,email").eq("company_id", companyId).order("created_at").order("id"),
  ]);
  if ([company, pipeline, profile, billing, contacts].some((result) => result.error)) throw new Error("Unable to load the current customer profile.");
  if (!company.data) throw new Error("The customer profile no longer exists.");
  const contact = contacts.data?.[0];
  const fields: Record<string, string> = {
    name: company.data.name, website: company.data.website || "", country: company.data.country || "", city: company.data.city || "", segment: company.data.segment || "",
    contactName: contact?.name || "", contactRole: contact?.role || "", contactEmail: contact?.email || "",
    nextFollowupAt: pipeline.data?.next_followup_at || "",
    summary: profile.data?.summary || "", fitScore: String(profile.data?.fit_score ?? ""), tags: (profile.data?.interest_tags ?? []).join(", "),
    ...(includeBilling ? Object.fromEntries(Object.entries(commerceDefaults(billing.data?.profile)).map(([key, value]) => [`commerce.${key}`, String(value)])) : {}),
  };
  const fingerprint = createHash("sha256").update(JSON.stringify({ fields, contacts: contacts.data })).digest("hex");
  return { id: companyId, fields, contacts: contacts.data ?? [], fingerprint };
}
