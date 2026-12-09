import { hasAiProvider } from "./ai/provider-credentials.ts";
import type { DataMode, EmailDraft, Reply } from "./types.ts";
import { emailTagMessageKey, applyConversationCustomerTags } from "./customer-tags.ts";
import { buildShopifyFormInboxItems, type ShopifyInquiryRow as ShopifyInboxRow } from "./lead-inquiries.ts";
export { buildShopifyFormInboxItems } from "./lead-inquiries.ts";
import { getViewerMailboxes, mailboxHasImap, mailboxHasSmtp } from "./data/mailboxes.ts";
import { defaultViewerMailbox, type MailboxOption } from "./mailbox-utils.ts";
import { getEmailAutomationSettings, listEmailInboxStates, listSentMailboxMessages, type EmailCategory, type EmailFolderState } from "./data/email-state.ts";
import { requireWorkspaceMember } from "./auth.ts";
import type { WorkspaceViewer } from "./auth.ts";
import type { WorkspaceMailboxRecord } from "./data/mailboxes.ts";
import { listInboxCompanies } from "./data/inbox-companies.ts";
import { canViewEmail } from "./email-access.ts";
import { getAssignedEmailContacts } from "./data/email-access.ts";
import { companyEmailContact } from "./company-email.ts";
import { withInboxReadBudget } from "./mailbox-sync.ts";
import { normalizeMessageId, normalizeReferences, threadKeyForEmail } from "./email-threading.ts";
import type { CustomerProfileContext } from "./ai/email-rewrite.ts";

export type InboxEmailItem = {
  id: string;
  listConversationKey?: string;
  crmEmailId?: string;
  from?: string;
  to?: import("./email-addresses.ts").EmailAddress[];
  cc?: import("./email-addresses.ts").EmailAddress[];
  bcc?: import("./email-addresses.ts").EmailAddress[];
  providerFolder?: string;
  providerKind?: string;
  providerLocations?: Array<{ folder: string; kind: string; mailboxKey: string; uid: number; validity: number }>;
  providerRemoved?: boolean;
  previewAttemptedAt?: string;
  replyTo?: string | null;
  uid?: number;
  uidValidity?: number;
  mailboxKey?: string;
  mailboxId?: string | null;
  bodyLoaded?: boolean;
  automaticResponse?: boolean;
  contactName?: string;
  source?: "mailbox" | "shopify" | "crm";
  direction: "inbound" | "outbound";
  status: string;
  subject: string;
  contact: string;
  company: string;
  companyId?: string | null;
  customerContextStatus?: "pending" | "ready" | "error";
  companyScopeId?: string;
  ownerId?: string | null;
  ownerName?: string;
  ownerInitials?: string;
  ownerAvatarUrl?: string;
  customerProfile?: CustomerProfileContext;
  preview: string;
  body: string;
  html?: string | null;
  threadId?: string | null;
  tagThreadAliases?: string[];
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  attachments?: Array<{ filename: string; contentType: string; size: number; url?: string; partId?: string; cid?: string; contentLocation?: string; inline?: boolean }>;
  timestamp: string;
  step?: string;
  demo?: boolean;
  category?: EmailCategory | null;
  starred?: boolean;
  read?: boolean;
  folder?: EmailFolderState;
  followUpAt?: string | null;
};

export type AutomationFlowStep = {
  id: string;
  title: string;
  delay: string;
  action: string;
  enabled: boolean;
};

export type EmailInboxBackendData = {
  pagination?: import("./email-pagination.ts").EmailPageInfo;
  mode: DataMode;
  mailboxConfigured: boolean;
  sendConfigured: boolean;
  inboxConfigured: boolean;
  inboxError: string | null;
  mailboxReadFailed?: boolean;
  mailboxSnapshotPartial?: boolean;
  mailboxHistoryPartial?: boolean;
  lastMailboxSync?: string | null;
  syncHealth?: Record<string, import("./mail-sync-jobs.ts").MailSyncHealth>;
  aiConfigured: boolean;
  defaultMailboxEmail: string | null;
  mailboxes: MailboxOption[];
  selectedMailboxId: string | null;
  defaultSenderId: string | null;
  assignedCustomersOnly: boolean;
  emails: InboxEmailItem[];
  providerFolders?: import("./email-provider.ts").ProviderFolder[];
  automation: {
    enabled: boolean;
    steps: AutomationFlowStep[];
    queueCount: number;
  };
};

function toPreview(text: string | null | undefined) {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > 160 ? `${clean.slice(0, 157)}...` : clean || "No message preview available.";
}

type MailboxInboxSource = {
  mailboxId?: string | null;
  companyId?: string | null;
  demo?: boolean;
  id?: string;
  direction?: "inbound" | "outbound";
  status?: string;
  subject?: string;
  contact?: string;
  replyTo?: string | null;
  uid?: number;
  uidValidity?: number;
  mailboxKey?: string;
  bodyLoaded?: boolean;
  contactName?: string;
  source?: "mailbox" | "shopify" | "crm";
  from?: string;
  to?: InboxEmailItem["to"];
  cc?: InboxEmailItem["cc"];
  bcc?: InboxEmailItem["bcc"];
  providerFolder?: string;
  providerKind?: string;
  providerLocations?: InboxEmailItem["providerLocations"];
  read?: boolean;
  starred?: boolean;
  folder?: EmailFolderState;
  company?: string;
  preview?: string;
  body?: string;
  html?: string | null;
  threadId?: string | null;
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  timestamp?: string;
  attachments?: InboxEmailItem["attachments"];
};

export async function fetchMailboxInboxMessages(mailbox: import("./mailbox-imap.ts").ImapMailbox | null | undefined, options: import("./mailbox-imap.ts").ReceiveOptions = {}): Promise<InboxEmailItem[]> {
  if (!mailbox?.imapHost || !mailbox.imapUsername || !mailbox.imapPassword) return [];
  const { receiveMailboxMessages } = await import("./mailbox-imap.ts");
  return receiveMailboxMessages(mailbox, options);
}

async function listShopifyFormInboxMessages(signal?: AbortSignal) {
  const { createSupabaseAdmin } = await import("./supabase/admin.ts");
  const admin = createSupabaseAdmin();
  const pageSize = 500;
  const rows: ShopifyInboxRow[] = [];
  for (let from = 0; ; from += pageSize) {
    let query = admin
      .from("shopify_leads")
      .select("webhook_id,customer_id,email,full_name,company_name,phone,tags,raw_payload,created_at")
      .eq("status", "processed")
      .is("duplicate_of", null)
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw new Error(`Unable to load Shopify enquiries: ${error.message}`);
    const page = (data ?? []) as ShopifyInboxRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return buildShopifyFormInboxItems(rows);
}

function normalizedEmail(value: string | null | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

/** Keep only team-mailbox messages that are actionable CRM customer replies. */
export function filterCustomerReplyMessages(
  messages: InboxEmailItem[],
  contactEmails: Iterable<string>,
  sentMessages: InboxEmailItem[],
) {
  const knownContacts = new Set([
    ...Array.from(contactEmails, normalizedEmail),
    ...sentMessages.map((message) => normalizedEmail(message.contact)),
  ].filter(Boolean));
  const sentMessageIds = new Set(sentMessages.flatMap((message) => {
    const id = normalizeMessageId(message.messageId);
    return id ? [id] : [];
  }));

  return messages.filter((message) => {
    if (knownContacts.has(normalizedEmail(message.contact))) return true;
    const replyIds = [normalizeMessageId(message.inReplyTo), ...normalizeReferences(message.references)];
    return replyIds.some((id) => id && sentMessageIds.has(id));
  });
}

export function buildInboxEmailItems({
  drafts = [],
  replies = [],
  inbound = [],
}: {
  drafts?: EmailDraft[];
  replies?: Reply[];
  inbound?: InboxEmailItem[] | MailboxInboxSource[];
} = {}): InboxEmailItem[] {
  const seen = new Set<string>();
  const seenMessageIds = new Set<string>();

  const inboundItems = inbound.map((message, index) => {
    const item: InboxEmailItem = {
      id: message.id || `imap-${index}`,
      direction: message.direction || "inbound",
      from: message.from,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      providerFolder: message.providerFolder,
      providerKind: message.providerKind,
      providerLocations: message.providerLocations,
      read: message.read,
      starred: message.starred,
      folder: message.folder,
      status: message.status || "Received",
      subject: message.subject || "New inbound email",
      contact: message.contact || "Unknown contact",
      replyTo: message.replyTo,
      uid: message.uid,
      uidValidity: message.uidValidity,
      mailboxKey: message.mailboxKey,
      mailboxId: message.mailboxId,
      bodyLoaded: message.bodyLoaded,
      attachments: message.attachments,
      contactName: message.contactName,
      company: message.company || "Unknown company",
      companyId: message.companyId,
      preview: toPreview(message.preview || message.body),
      body: message.bodyLoaded === false ? "" : message.body || "No email body available.",
      html: message.html ?? null,
      threadId: message.threadId ?? null,
      messageId: message.messageId ?? null,
      inReplyTo: message.inReplyTo ?? null,
      references: message.references ?? [],
      timestamp: message.timestamp || new Date().toISOString(),
      source: message.source || "crm",
      demo: message.demo === true,
    };
    item.threadId = threadKeyForEmail(item);
    seen.add(item.id);
    const messageId = normalizeMessageId(item.messageId);
    if (messageId) seenMessageIds.add(messageId);
    return item;
  });

  const replyItems = replies.map((reply, index) => {
    const id = reply.id || `reply-${index}`;
    const messageId = normalizeMessageId(reply.messageId);
    if (seen.has(id) || (messageId && seenMessageIds.has(messageId))) return null;
    if (messageId) seenMessageIds.add(messageId);
    const item: InboxEmailItem = {
      id,
      direction: "inbound",
      mailboxId: reply.mailboxId,
      messageId: reply.messageId,
      threadId: reply.threadId,
      status: "Received",
      subject: reply.subject || "New inbound email",
      contact: reply.contact || "Unknown contact",
      company: reply.company || "Unknown company",
      preview: toPreview(reply.body),
      body: reply.messageId ? "" : reply.body || "No email body available.",
      timestamp: reply.receivedAt || new Date().toISOString(),
      source: "crm",
      crmEmailId: id,
      bodyLoaded: reply.messageId ? false : true,
      demo: false,
    };
    item.threadId = threadKeyForEmail(item);
    seen.add(id);
    return item;
  }).filter((item): item is InboxEmailItem => item !== null);

  const outboundItems = drafts.map((draft, index) => {
    const id = draft.id || `draft-${index}`;
    if (seen.has(id)) return null;
    const item: InboxEmailItem = {
      id,
      direction: "outbound",
      mailboxId: draft.mailboxId,
      status: draft.status,
      subject: draft.subject || "Untitled draft",
      contact: draft.contact || "Unknown contact",
      company: draft.company || "Unknown company",
      preview: toPreview(draft.preview),
      body: draft.preview || "No email body available.",
      timestamp: new Date().toISOString(),
      step: `Step ${draft.step} of 3`,
      demo: false,
    };
    item.threadId = threadKeyForEmail(item);
    seen.add(id);
    return item;
  }).filter((item): item is InboxEmailItem => item !== null);

  return [...inboundItems, ...replyItems, ...outboundItems].sort((left, right) => {
    const directionOrder = { inbound: 0, outbound: 1 };
    const directionDelta = directionOrder[left.direction] - directionOrder[right.direction];
    if (directionDelta !== 0) return directionDelta;
    return new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime();
  });
}

async function readWorkspaceInboxSources(viewer: WorkspaceViewer, { interactive = false, mailboxId, history }: { interactive?: boolean; mailboxId?: string; history?: boolean } = {}) {
  const { listEmailDrafts, listReplies } = await import("./data/crm.ts");
  const { listMetaLeadInquiries } = await import("./data/lead-inquiries.ts");
  let partial = false;
  const optional = async <T>(read: (signal?: AbortSignal) => Promise<T>, fallback: T) => {
    if (!interactive) return read();
    try { return await withInboxReadBudget(read); } catch { partial = true; return fallback; }
  };
  const [drafts, replies, shopify, assigned, meta] = await Promise.all([
    optional(signal => listEmailDrafts(viewer, { signal, mailboxId }), { emails: [], mode: "live" as const }),
    optional(signal => listReplies(viewer, { signal, mailboxId, history }), { replies: [], mode: "live" as const }),
    optional(signal => listShopifyFormInboxMessages(signal).catch(() => []), []), getAssignedEmailContacts(viewer),
    optional(() => listMetaLeadInquiries().catch(() => []), []),
  ]);
  return { drafts, replies, shopify, assigned, meta, partial };
}

type EmailInboxReadContext = {
  viewer: WorkspaceViewer; mailboxes: WorkspaceMailboxRecord[];
  senderMailboxes?: WorkspaceMailboxRecord[];
  states?: ReturnType<typeof listEmailInboxStates>;
  workspace?: ReturnType<typeof readWorkspaceInboxSources>;
  allowedPersonalContacts?: ReadonlySet<string>;
};

/** One request's authorized snapshots; never retained between users or requests. */
export function createEmailInboxReadContext(viewer: WorkspaceViewer, mailboxes: WorkspaceMailboxRecord[], allowedPersonalContacts?: Iterable<string>, senderMailboxes?: WorkspaceMailboxRecord[], options: { history?: boolean } = {}): EmailInboxReadContext {
  return {
    viewer, mailboxes, senderMailboxes,
    allowedPersonalContacts: allowedPersonalContacts ? new Set(Array.from(allowedPersonalContacts, normalizedEmail).filter(Boolean)) : undefined,
    states: listEmailInboxStates(viewer.id).catch(() => new Map()),
    workspace: !mailboxes.length || mailboxes.some(mailbox => mailbox.type === "workspace") ? readWorkspaceInboxSources(viewer, options) : undefined,
  };
}

export async function getEmailInboxBackendData({ syncMailbox = true, history = false, mailboxId, context, authorizedViewer, interactive = false, providerFolder }: {
  syncMailbox?: boolean; history?: boolean; mailboxId?: string; context?: EmailInboxReadContext;
  authorizedViewer?: WorkspaceViewer; interactive?: boolean; providerFolder?: string;
} = {}): Promise<EmailInboxBackendData> {
  const viewer = context?.viewer ?? authorizedViewer ?? await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  const mailboxes = context?.mailboxes ?? await getViewerMailboxes(viewer.id);
  const defaultSender = defaultViewerMailbox(context?.senderMailboxes ?? mailboxes);
  const defaultMailbox = mailboxId !== undefined ? mailboxes.find((mailbox) => mailbox.id === mailboxId) : defaultSender;
  if (mailboxId !== undefined && !defaultMailbox) throw new Error("Mailbox unavailable.");
  const personal = defaultMailbox?.type === "personal";
  let metadataPartial = false;
  const optional = async <T>(read: (signal?: AbortSignal) => Promise<T>, fallback: T) => {
    if (!interactive) return read().catch(() => fallback);
    try { return await withInboxReadBudget(read); } catch { metadataPartial = true; return fallback; }
  };
  const loadInbound = async () => {
    if (!mailboxHasImap(defaultMailbox) || !defaultMailbox) return { messages: [], error: null, syncedAt: null };
    try {
      const { loadMailboxWorkspace } = await import("./data/mailbox-sync.ts");
      return await loadMailboxWorkspace(defaultMailbox, { sync: syncMailbox, history, interactive, folder: providerFolder });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to connect to the mailbox inbox.";
      console.warn("Unable to sync mailbox inbox:", message);
      return { messages: [], error: message, syncedAt: null, readFailed: true };
    }
  };
  const [workspace, states, sentMessages, mailboxResult] = await Promise.all([
    personal ? Promise.resolve(null) : context?.workspace ?? readWorkspaceInboxSources(viewer, { interactive, mailboxId: defaultMailbox?.id, history }),
    context?.states ?? optional(signal => listEmailInboxStates(viewer.id, signal), new Map()),
    defaultMailbox ? optional(signal => listSentMailboxMessages(viewer.id, defaultMailbox.id, context?.allowedPersonalContacts, signal), []) : Promise.resolve([]),
    loadInbound(),
  ]);
  const { emails, mode } = workspace?.drafts ?? { emails: [], mode: "live" as const };
  const { replies } = workspace?.replies ?? { replies: [] };
  const shopifyMessages = [...workspace?.shopify ?? [], ...workspace?.meta ?? []];
  const assignedContacts = workspace?.assigned ?? null;
  const { messages: liveInbound, error: inboxError, syncedAt: lastMailboxSync } = mailboxResult;
  const sentIds = new Set(sentMessages.flatMap((item) => item.messageId ? [normalizeMessageId(item.messageId)] : []));
  const visibleInbox = [...buildInboxEmailItems({ drafts: emails.filter(email => Boolean(defaultMailbox) && email.mailboxId === defaultMailbox?.id), replies: replies.filter(reply => Boolean(defaultMailbox) && reply.mailboxId === defaultMailbox?.id), inbound: [...shopifyMessages, ...liveInbound.filter((item) => !sentIds.has(normalizeMessageId(item.messageId)))] }), ...sentMessages.map((sent) => {
    const provider = liveInbound.find((item) => item.messageId && normalizeMessageId(item.messageId) === normalizeMessageId(sent.messageId));
    return provider ? { ...sent, uid: provider.uid, uidValidity: provider.uidValidity, mailboxKey: provider.mailboxKey, providerFolder: provider.providerFolder, providerKind: provider.providerKind, read: provider.read, starred: provider.starred, folder: provider.folder } : sent;
  })].map(item => {
    const contact = context?.allowedPersonalContacts && companyEmailContact(item, context.allowedPersonalContacts);
    return contact ? { ...item, contact } : item;
  })
    .filter((item) => canViewEmail(viewer, item.contact, assignedContacts, defaultMailbox, context?.allowedPersonalContacts));
  // There is nothing to enrich when access rules exclude the saved messages.
  const [companyResult, automation] = await Promise.all([
    visibleInbox.length ? (interactive ? optional(signal => listInboxCompanies([...visibleInbox].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 100), assignedContacts, signal), { companies: [] }) : listInboxCompanies(visibleInbox, assignedContacts)) : Promise.resolve({ companies: [] }),
    optional(signal => getEmailAutomationSettings(viewer, visibleInbox.filter((item) => item.direction === "inbound").length, signal), { enabled: false, queueCount: 0, steps: [] }),
  ]);

  const companiesByEmail = new Map(companyResult.companies.filter((company) => company.email).map((company) => [company.email.toLowerCase(), company]));
  const companiesByName = new Map(companyResult.companies.map((company) => [company.name.toLowerCase(), company]));
  const companiesById = new Map(companyResult.companies.map((company) => [company.id, company]));
  const inbox = visibleInbox
    .map((item) => {
      const assignedCompanyId = assignedContacts?.get(item.contact.trim().toLowerCase());
      const company = assignedCompanyId ? companiesById.get(assignedCompanyId)
        : companiesByEmail.get(item.contact.toLowerCase()) ?? companiesByName.get(item.company.toLowerCase());
      return {
        ...item,
        ...(states.get(item.id) ?? {}),
        category: states.get(emailTagMessageKey(item))?.category ?? null,
        ...(item.providerFolder ? { read: item.read, starred: item.starred, folder: item.folder } : {}),
        company: company?.name || item.company,
        companyId: assignedCompanyId ?? company?.id ?? item.companyId ?? null,
        customerContextStatus: (company || !interactive ? "ready" : "pending") as InboxEmailItem["customerContextStatus"],
        ownerId: assignedCompanyId ? viewer.id : company?.ownerId ?? item.ownerId ?? null,
        ownerAvatarUrl: company?.ownerAvatarUrl ?? item.ownerAvatarUrl,
        ownerName: company?.ownerName ?? item.ownerName ?? (assignedCompanyId ? viewer.displayName || "BD Sales Manager" : interactive ? "Owner not loaded" : "Unassigned"),
        customerProfile: company ? {
          companyName: company.name,
          contactName: item.contactName || company.contact,
          contactRole: company.contactRole,
          website: company.website,
          country: company.country,
          city: company.city,
          segment: company.segment,
          summary: company.summary,
          interests: company.tags,
          fitScore: company.fitScore,
          currency: company.currency,
        } : item.customerProfile,
        ownerInitials: company?.ownerInitials ?? item.ownerInitials ?? "—",
      };
    });
  const defaultMailboxEmail = defaultSender?.email || null;
  const sendConfigured = mailboxHasSmtp(defaultSender);
  const inboxConfigured = mailboxHasImap(defaultMailbox);
  const mailboxConfigured = sendConfigured && inboxConfigured;

  const aiConfigured = hasAiProvider(process.env);
  return {
    mode,
    mailboxConfigured,
    sendConfigured,
    inboxConfigured,
    inboxError,
    mailboxReadFailed: "readFailed" in mailboxResult && mailboxResult.readFailed === true,
    mailboxSnapshotPartial: Boolean(("partial" in mailboxResult && mailboxResult.partial) || workspace?.partial || metadataPartial),
    mailboxHistoryPartial: Boolean("partial" in mailboxResult && mailboxResult.partial),
    lastMailboxSync,
    aiConfigured,
    defaultMailboxEmail,
    mailboxes: mailboxes.map((mailbox) => ({ id: mailbox.id, email: mailbox.email, type: mailbox.type, sendConfigured: mailboxHasSmtp(mailbox), inboxConfigured: mailboxHasImap(mailbox) })),
    selectedMailboxId: defaultMailbox?.id ?? null,
    defaultSenderId: defaultSender?.id ?? null,
    assignedCustomersOnly: !personal && viewer.role === "bd_manager",
    emails: applyConversationCustomerTags(inbox, states),
    providerFolders: "folders" in mailboxResult ? mailboxResult.folders : [],
    automation,
  };
}
