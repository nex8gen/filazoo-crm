import { isSampleEmailSubject } from "../email-samples.ts";
export { isSampleEmailSubject } from "../email-samples.ts";
import { requireWorkspaceMember } from "../auth.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { companySourcePresentation, formatRelativeDate, getInitials } from "../crm-model.ts";
import { hasSupabaseConfig } from "../env.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import type { Catalog, Company, CompanyActivity, CompanyDetails, ContactOption, DataMode, EmailDraft, Product, Reply } from "../types.ts";
import { crmProduct } from "../product-utils.ts";
import { withPersonalProducts } from "./product-personalization.ts";
import { billingActivity, sentMailActivity, mergeCompanyActivity, type ActivityInvoice, type ActivityInvoiceEvent, type ActivityPayment, type ActivitySentMail } from "../company-activity.ts";
import { readActivityHistory } from "./activity-history.ts";
import { literalInvoiceEmail } from "../invoice-related.ts";
import { resolveMemberAvatars } from "./cached-member-avatars.ts";
import { readCompanyPaidOrderCounts } from "./company-orders.ts";
import { projectCustomerTags, type CustomerTagRuleState, type CustomerTagAssignment } from "../customer-tag-rules.ts";

type Relation<T> = T | T[] | null;

type CompanyRow = {
  id: string;
  name: string;
  website: string | null;
  domain: string | null;
  country: string | null;
  city: string | null;
  segment: string | null;
  source: string | null;
  status: string;
  discovered_at: string;
  created_at: string;
  crm_email_tags?: CustomerTagAssignment[];
  crm_customer_tag_state?: Relation<CustomerTagRuleState>;
  meta_leads: Relation<{ created_at: string; field_data: unknown }>;
  company_profiles: Relation<{
    summary: string | null;
    fit_score: number | null;
    interest_tags: string[] | null;
  }>;
  contacts: Relation<{
    id: string;
    name: string | null;
    role: string | null;
    email: string;
    verification_status: string;
    emails: Relation<{
      status: string;
      direction: string;
      created_at: string;
    }>;
  }>;
  pipeline: Relation<{
    stage: string;
    next_followup_at: string | null;
    estimated_order_quantity: number | null;
    estimated_value: number | null;
    currency: string;
    owner_id: string | null;
  }>;
};

type EmailRow = {
  id: string;
    mailbox_id?: string | null;
  subject: string | null;
  body: string | null;
  step: number;
  scheduled_for: string | null;
  status: string;
  contacts: Relation<{
    name: string | null;
    email: string;
    companies: Relation<{ name: string }>;
  }>;
};

type ContactOptionRow = {
  id: string;
  company_id: string;
  name: string | null;
  email: string;
  verification_status: string;
  companies: Relation<{ name: string }>;
};

type CatalogRow = {
  id: string;
  product_skus: string[] | null;
  currency: string;
  price_date: string;
  version: number;
  pdf_url: string | null;
  created_at: string;
  companies: Relation<{ name: string }>;
  quote_status?: Catalog["quoteStatus"];
  quote_order_id?: string | null;
  quote_valid_until?: string | null;
};

type ReplyRow = {
  id: string;
    mailbox_id?: string | null;
  message_id: string | null;
  thread_id: string | null;
  subject: string | null;
  body: string | null;
  sent_at: string | null;
  created_at: string;
  contacts: Relation<{
    name: string | null;
    email: string;
    companies: Relation<{ name: string }>;
  }>;
};

function first<T>(value: Relation<T>): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

function websiteDomain(website: string | null) {
  if (!website) return "No domain";
  try {
    return new URL(website).hostname.replace(/^www\./, "");
  } catch {
    return website.replace(/^https?:\/\//, "").split("/")[0] || "No domain";
  }
}

function getOutreachStatus(contacts: CompanyRow["contacts"], source: string | null) {
  const contactList = Array.isArray(contacts) ? contacts : contacts ? [contacts] : [];
  const emails = contactList.flatMap((contact) => Array.isArray(contact.emails) ? contact.emails : contact.emails ? [contact.emails] : []);
  const latest = emails.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (latest) {
    if (latest.direction === "received") return "Email replied";
    return `Email · ${latest.status.replaceAll("_", " ")}`;
  }
  if (source?.includes("meta_lead_ads")) return "Meta form lead";
  if (source?.includes("meta") || source?.includes("facebook") || source?.includes("messenger")) return "Messenger lead";
  return "Not started";
}

export function getCrmDataMode(): DataMode {
  const serverIsConfigured = hasSupabaseConfig();
  return serverIsConfigured ? "live" : "demo";
}

async function authorizeLiveRead() {
  if (getCrmDataMode() === "live") {
    return await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  }
}

export function mapCompany(row: CompanyRow, ownerNames = new Map<string, string>(), ownerAvatars = new Map<string, string>(), paidOrderCount = 0): Company {
  const profile = first(row.company_profiles);
  const contact = first(row.contacts);
  const pipeline = first(row.pipeline);
  const domain = row.domain || websiteDomain(row.website);
  const ownerId = pipeline?.owner_id ?? null;
  const ownerName = ownerId ? ownerNames.get(ownerId) || "BD Sales Manager" : "Unassigned";
  return {
    id: row.id,
    name: row.name,
    initials: getInitials(row.name),
    ownerId,
    ownerName,
    ownerAvatarUrl: ownerId ? ownerAvatars.get(ownerId) : undefined,
    ownerInitials: ownerId ? getInitials(ownerName) : "—",
    website: row.website || "",
    domain,
    country: row.country || "Unknown",
    city: row.city || "",
    segment: row.segment || "Unclassified",
    source: row.source || "imported",
    sourceLabel: companySourcePresentation(row.source).label,
    addedAt: row.discovered_at || row.created_at,
    paidOrderCount,
    fitScore: profile?.fit_score ?? 0,
    outreachStatus: getOutreachStatus(row.contacts, row.source),
    currency: pipeline?.currency || "USD",
    nextFollowupAt: pipeline?.next_followup_at || null,
    nextAction: pipeline?.next_followup_at ? `Follow up ${formatRelativeDate(pipeline.next_followup_at).toLowerCase()}` : "Review company",
    tags: profile?.interest_tags ?? [],
    customerTags: projectCustomerTags(row.crm_email_tags ?? [], first(row.crm_customer_tag_state ?? null)),
    tagProcessingStatus: first(row.crm_customer_tag_state ?? null)?.processing_status,
    tagProcessingReason: first(row.crm_customer_tag_state ?? null)?.processing_reason ?? undefined,
    contact: contact?.name || "No contact yet",
    contactRole: contact?.role || "Role not confirmed",
    email: contact?.email || "",
    summary: profile?.summary || "This company has not been profiled yet.",
  };
}

/** Purpose-specific reads avoid history and staff-avatar work for selectors. */
export async function listCompanyOptions(): Promise<{ mode: DataMode; companies: Pick<Company, "id" | "name">[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, companies: [] };
  const viewer = await requireWorkspaceMember();
  const companies: Pick<Company, "id" | "name">[] = [];
  for (let offset = 0; ; offset += 500) {
    const query = createSupabaseAdmin().from("companies").select(viewer?.role === "bd_manager" ? "id,name,pipeline!inner(owner_id)" : "id,name")
      .or("source.is.null,source.neq.sample_seed").order("created_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (viewer?.role === "bd_manager") query.eq("pipeline.owner_id", viewer.id);
    const { data, error } = await query;
    if (error) throw new Error(`Unable to load companies: ${error.message}`);
    companies.push(...((data ?? []) as unknown as Pick<Company, "id" | "name">[]).map(({ id, name }) => ({ id, name })));
    if ((data?.length ?? 0) < 500) break;
  }
  return { mode, companies };
}

export async function listSegmentCompanies(): Promise<{ mode: DataMode; companies: import("../segments.ts").SegmentCompany[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, companies: [] };
  const viewer = await requireWorkspaceMember();
  const companies: import("../segments.ts").SegmentCompany[] = [];
  for (let offset = 0; ; offset += 500) {
    const query = createSupabaseAdmin().from("companies")
      .select(`id,name,segment,country,source,status,company_profiles(fit_score),contacts(email)${viewer?.role === "bd_manager" ? ",pipeline!inner(owner_id)" : ""}`)
      .or("source.is.null,source.neq.sample_seed").order("created_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (viewer?.role === "bd_manager") query.eq("pipeline.owner_id", viewer.id);
    const { data, error } = await query;
    if (error) throw new Error(`Unable to load segments: ${error.message}`);
    for (const row of (data ?? []) as unknown as CompanyRow[]) companies.push({
      id: row.id, name: row.name, segment: row.segment || "Unclassified", country: row.country || "Unknown",
      source: row.source || "imported", sourceLabel: companySourcePresentation(row.source).label,
      fitScore: first(row.company_profiles)?.fit_score ?? 0,
      hasEmail: (Array.isArray(row.contacts) ? row.contacts : row.contacts ? [row.contacts] : []).some(contact => Boolean(contact.email?.trim())),
    });
    if ((data?.length ?? 0) < 500) break;
  }
  return { mode, companies };
}

export async function listCompanies(options: { ids?: string[]; maxCompanies?: number } = {}, authorizedViewer?: WorkspaceViewer): Promise<{ mode: DataMode; companies: Company[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, companies: [] };
  const viewer = authorizedViewer ?? await requireWorkspaceMember();

  return { mode, companies: await queryCompanies(undefined, options, viewer) };
}

async function queryCompanies(id?: string, options: { ids?: string[]; maxCompanies?: number } = {}, viewer?: WorkspaceViewer): Promise<Company[]> {
  const rows: CompanyRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const query = createSupabaseAdmin()
      .from("companies")
      .select(`id,name,website,domain,country,city,segment,source,status,discovered_at,created_at,crm_email_tags(tag,source,message_key),crm_customer_tag_state(tags,communication,facts,processing_status,processing_reason),company_profiles(summary,fit_score,interest_tags),contacts(id,name,role,email,verification_status,emails(status,direction,created_at)),${viewer?.role === "bd_manager" ? "pipeline!inner" : "pipeline"}(next_followup_at,currency,owner_id)`)
      // Keep the displayed primary contact consistent with database search/sort.
      .order("created_at", { referencedTable: "contacts" })
      .order("id", { referencedTable: "contacts" })
      // Outreach displays one latest status, not every contact's email history.
      .order("created_at", { referencedTable: "contacts.emails", ascending: false })
      .order("id", { referencedTable: "contacts.emails", ascending: false })
      .limit(1, { referencedTable: "contacts.emails" })
      .or("source.is.null,source.neq.sample_seed")
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + 499);
    if (viewer?.role === "bd_manager") query.eq("pipeline.owner_id", viewer.id);
    const selected = options.ids ? query.in("id", options.ids) : query;
    const { data, error } = await (id === undefined ? selected : selected.eq("id", id));
    if (error) throw new Error(`Unable to load companies: ${error.message}`);
    rows.push(...(data ?? []) as unknown as CompanyRow[]);
    if (options.maxCompanies !== undefined && rows.length > options.maxCompanies) throw new Error("This export exceeds 5,000 source companies. Select specific company IDs.");
    if (!data || data.length < 500) break;
  }
  const ownerIds = [...new Set(rows.map((row) => first(row.pipeline)?.owner_id).filter((value): value is string => Boolean(value)))];
  const [{ data: owners }, ownerAvatars, paidOrders] = await Promise.all([
    ownerIds.length ? createSupabaseAdmin().from("workspace_members").select("user_id,display_name").in("user_id", ownerIds) : Promise.resolve({ data: [] }),
    resolveMemberAvatars(ownerIds),
    readCompanyPaidOrderCounts(createSupabaseAdmin(), rows.map(row => row.id)),
  ]);
  const ownerNames = new Map((owners ?? []).map((owner) => [owner.user_id, owner.display_name || "BD Sales Manager"]));
  return rows.map((row) => mapCompany(row, ownerNames, ownerAvatars, paidOrders.get(row.id) ?? 0));
}

type CompanyEventRow = { id: string; type: string; data: Record<string, unknown> | null; actor_id: string | null; created_at: string };
type CompanyEmailRow = { id: string; message_id: string | null; subject: string | null; body: string | null; status: string; direction: string; approved_by: string | null; sent_at: string | null; created_at: string; contacts: Relation<{ name: string | null; email: string }> };
type CompanyCatalogRow = { id: string; version: number; product_skus: string[] | null; created_at: string };

/** Profile fields only: history is loaded separately when its tab is opened. */
export async function getCompanyProfile(id: string, authorizedViewer?: WorkspaceViewer): Promise<{ mode: DataMode; details: CompanyDetails | null }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, details: null };
  const viewer = authorizedViewer ?? await requireWorkspaceMember();
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) return { mode, details: null };
  const admin = createSupabaseAdmin();
  const query = admin.from("companies")
    .select(`id,name,website,domain,country,city,segment,source,status,discovered_at,created_at,crm_email_tags(tag,source,message_key),crm_customer_tag_state(tags,communication,facts,processing_status,processing_reason),meta_leads(created_at,field_data),company_profiles(summary,fit_score,interest_tags),${viewer?.role === "bd_manager" ? "pipeline!inner" : "pipeline"}(next_followup_at,currency,owner_id),contacts(id,name,role,email,verification_status),customer_billing_profiles(profile)`);
  if (viewer?.role === "bd_manager") query.eq("pipeline.owner_id", viewer.id);
  const companyResult = await query
    .eq("id", id).order("created_at", { referencedTable: "contacts" }).order("id", { referencedTable: "contacts" }).maybeSingle();
  if (companyResult.error) throw new Error(`Unable to load company profile: ${companyResult.error.message}`);
  if (!companyResult.data) return { mode, details: null };
  const row = companyResult.data;
  const contacts = row.contacts ?? [];
  const companyRow = row as unknown as CompanyRow;
  const ownerId = first(companyRow.pipeline)?.owner_id;
  const [{ data: owner }, avatars, paidOrders] = await Promise.all([
    ownerId ? admin.from("workspace_members").select("display_name").eq("user_id", ownerId).maybeSingle() : Promise.resolve({ data: null }),
    resolveMemberAvatars(ownerId ? [ownerId] : []),
    readCompanyPaidOrderCounts(admin, [id]),
  ]);
  const ownerNames = new Map<string, string>();
  if (ownerId) ownerNames.set(ownerId, owner?.display_name || "BD Sales Manager");
  return {
    mode,
    details: {
      company: mapCompany(companyRow, ownerNames, avatars, paidOrders.get(id) ?? 0),
      contacts: contacts.map(contact => ({ id: contact.id, name: contact.name || "No name", role: contact.role || "Role not confirmed", email: contact.email, verificationStatus: contact.verification_status })),
      commerce: first(row.customer_billing_profiles)?.profile,
      activity: [],
    },
  };
}

export async function getCompanyDetails(id: string): Promise<{ mode: DataMode; details: CompanyDetails | null }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, details: null };
  const viewer = await requireWorkspaceMember();
  const admin = createSupabaseAdmin();
  if (viewer.role === "bd_manager") {
    const { data, error } = await admin.from("pipeline").select("company_id").eq("company_id", id).eq("owner_id", viewer.id).maybeSingle();
    if (error) throw new Error(`Unable to verify company assignment: ${error.message}`);
    if (!data) return { mode, details: null };
  }
  const [companyResult, contactsResult, eventsResult, emailsResult, catalogsResult, commerceResult] = await Promise.all([
    admin.from("companies").select("id,name,website,domain,country,city,segment,source,status,discovered_at,created_at,crm_email_tags(tag,source,message_key),crm_customer_tag_state(tags,communication,facts,processing_status,processing_reason),meta_leads(created_at,field_data),company_profiles(summary,fit_score,interest_tags),contacts(id,name,role,email,verification_status,emails(status,direction,created_at)),pipeline(next_followup_at,currency,owner_id)").eq("id", id).maybeSingle(),
    admin.from("contacts").select("id,name,role,email,verification_status").eq("company_id", id).order("created_at").order("id"),
    readActivityHistory((from, to) => admin.from("events").select("id,type,data,actor_id,created_at").eq("company_id", id).order("created_at", { ascending: false }).order("id").range(from, to)),
    readActivityHistory((from, to) => admin.from("emails").select("id,message_id,subject,body,status,direction,approved_by,sent_at,created_at,contacts!inner(name,email,company_id)").eq("contacts.company_id", id).order("created_at", { ascending: false }).order("id").range(from, to)),
    readActivityHistory((from, to) => admin.from("catalogs").select("id,version,product_skus,created_at").eq("user_id", viewer.id).eq("company_id", id).order("created_at", { ascending: false }).order("id").range(from, to)),
    admin.from("customer_billing_profiles").select("profile").eq("company_id", id).maybeSingle(),
  ]);
  if (companyResult.error) throw new Error(`Unable to load company: ${companyResult.error.message}`);
  if (!companyResult.data) return { mode, details: null };
  const failures = [contactsResult.error, commerceResult.error].filter(Boolean);
  if (failures.length) throw new Error(`Unable to load company activity: ${failures[0]?.message}`);

  const events = eventsResult as CompanyEventRow[];
  const emails = emailsResult as unknown as CompanyEmailRow[];
  const addresses = [...new Set((contactsResult.data ?? []).map((contact) => contact.email))];
  const [sentMail, invoiceGroups, paidOrders] = await Promise.all([
    addresses.length ? readActivityHistory<ActivitySentMail>((from, to) => admin.from("mailbox_sent_messages").select("id,user_id,from_email,to_email,subject,body,status,sent_at,message_id,attachments").in("to_email", addresses).order("sent_at", { ascending: false }).order("id").range(from, to)) : Promise.resolve([]),
    // Legacy invoices
    // match exact customer emails only when not linked to another company.
    Promise.all([
      readActivityHistory<ActivityInvoice>((from, to) => admin.from("invoices").select("id,number,status,total_minor,paid_minor,created_by,created_at,document").eq("company_id", id).order("id").range(from, to)),
      ...addresses.map((email) => readActivityHistory<ActivityInvoice>((from, to) => admin.from("invoices").select("id,number,status,total_minor,paid_minor,created_by,created_at,document").is("company_id", null).ilike("document->>customerEmail", literalInvoiceEmail(email)).order("id").range(from, to))),
    ]),
    readCompanyPaidOrderCounts(admin, [id]),
  ]);
  const invoices = [...new Map(invoiceGroups.flat().map((invoice) => [invoice.id, invoice])).values()];
  const invoiceIds = invoices.map((invoice) => invoice.id);
  const [payments, invoiceEvents] = invoiceIds.length ? await Promise.all([
    readActivityHistory<ActivityPayment>((from, to) => admin.from("invoice_payments").select("*").in("invoice_id", invoiceIds).order("id").range(from, to)),
    readActivityHistory<ActivityInvoiceEvent>((from, to) => admin.from("invoice_events").select("*").in("invoice_id", invoiceIds).order("id").range(from, to)),
  ]) : [[], []];
  const actorIds = [...new Set([...events.map((event) => event.actor_id), ...emails.map((email) => email.approved_by), ...sentMail.map((mail) => mail.user_id), ...invoices.map((invoice) => invoice.created_by), ...payments.map((payment) => payment.created_by), ...invoiceEvents.map((event) => event.actor_id)].filter((value): value is string => Boolean(value)))];
  const memberNames = new Map<string, string>();
  if (actorIds.length) {
    const { data: members } = await admin.from("workspace_members").select("user_id,display_name").in("user_id", actorIds);
    for (const member of members ?? []) memberNames.set(member.user_id, member.display_name || "Workspace member");
  }
  const companyRow = companyResult.data as unknown as CompanyRow;
  const ownerId = first(companyRow.pipeline)?.owner_id;
  const actorAvatars = await resolveMemberAvatars(ownerId ? [...actorIds, ownerId] : actorIds);

  const activity: CompanyActivity[] = mergeCompanyActivity([
    // Billing audit rows and payments provide one detailed entry per action.
    ...events.filter((event) => !((event.type === "catalog_created" || event.type.startsWith("catalog_quotation_")) && event.actor_id !== viewer.id) && !invoices.some((invoice) => invoice.id === event.data?.invoiceId && event.type.startsWith("invoice_")) && !(event.type === "catalog_created" && (catalogsResult as CompanyCatalogRow[]).some((catalog) => catalog.id === event.data?.catalogId))).map((event) => ({
      id: `event-${event.id}`,
      type: "event" as const,
      title: event.type.replaceAll("_", " "),
      detail: typeof event.data?.summary === "string" ? event.data.summary : "Company activity recorded.",
      actor: event.actor_id ? memberNames.get(event.actor_id) || "Workspace member" : "Automation",
      actorId: event.actor_id,
      createdAt: event.created_at,
      metadata: Object.entries(event.data ?? {}).filter(([key, value]) => key !== "summary" && value != null).map(([key, value]) => ({ label: key.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " "), value: typeof value === "object" ? JSON.stringify(value, null, 2) : String(value) })),
    })),
    ...emails.map((email) => {
      const contact = first(email.contacts);
      return {
        id: `email-${email.id}`,
        type: "email" as const,
        title: email.direction === "received" ? "Email received" : `Email ${email.status.replaceAll("_", " ")}`,
        detail: `${email.subject || "Untitled email"}${contact ? ` · ${contact.name || contact.email}` : ""}`,
        body: email.body || undefined,
        messageId: email.message_id,
        metadata: [{ label: "Subject", value: email.subject || "Untitled email" }, { label: email.direction === "received" ? "From" : "To", value: contact?.email || "Unknown contact" }, { label: "Status", value: email.status.replaceAll("_", " ") }],
        direction: email.direction === "received" ? "received" as const : "sent" as const,
        actor: email.direction === "received" ? contact?.name || contact?.email || "Contact" : email.approved_by ? memberNames.get(email.approved_by) || "Workspace member" : "AI automation",
        actorId: email.direction === "received" ? null : email.approved_by,
        createdAt: email.sent_at || email.created_at,
      };
    }),
    ...(catalogsResult as CompanyCatalogRow[]).map((catalog) => {
      const creatorId = events.find((event) => event.type === "catalog_created" && event.data?.catalogId === catalog.id)?.actor_id;
      return {
        id: `catalog-${catalog.id}`,
        type: "catalog" as const,
        title: `Catalog v${catalog.version} created`,
        href: `/company-quotations/${catalog.id}`,
        detail: `${catalog.product_skus?.length ?? 0} products included.`,
        actor: creatorId ? memberNames.get(creatorId) || "Workspace member" : "Creator not recorded",
        actorId: creatorId,
        createdAt: catalog.created_at,
      };
    }),
    ...sentMailActivity(sentMail, memberNames),
    ...billingActivity(invoices, payments, invoiceEvents, memberNames),
  ]).map((item) => ({ ...item, actorAvatarUrl: item.actorId ? actorAvatars.get(item.actorId) : undefined }));

  const { data: owner } = ownerId ? await admin.from("workspace_members").select("display_name").eq("user_id", ownerId).maybeSingle() : { data: null };
  const ownerNames = new Map<string, string>();
  if (ownerId) ownerNames.set(ownerId, owner?.display_name || "BD Sales Manager");
  return {
    mode,
    details: {
      commerce: commerceResult.data?.profile,
      company: { ...mapCompany(companyRow, ownerNames, actorAvatars, paidOrders.get(id) ?? 0), ...(contactsResult.data?.[0] ? { contact: contactsResult.data[0].name || "No contact yet", contactRole: contactsResult.data[0].role || "Role not confirmed", email: contactsResult.data[0].email } : {}) },
      contacts: (contactsResult.data ?? []).map((contact) => ({
        id: contact.id,
        name: contact.name || "No name",
        role: contact.role || "Role not confirmed",
        email: contact.email,
        verificationStatus: contact.verification_status,
      })),
      activity,
    },
  };
}

export async function getCompany(id: string) {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, company: null };
  const viewer = await requireWorkspaceMember();
  // Preserve missing-record behavior without sending malformed UUIDs to Postgres.
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) return { mode, company: null };
  const companies = await queryCompanies(id, {}, viewer);
  return { mode, company: companies[0] ?? null };
}

function emailStatus(status: string): EmailDraft["status"] {
  if (status === "pending_approval") return "Needs approval";
  if (status === "scheduled" || status === "approved") return "Scheduled";
  return "Draft";
}


export async function listEmailDrafts(authorizedViewer?: WorkspaceViewer, options: { signal?: AbortSignal; mailboxId?: string } = {}): Promise<{ mode: DataMode; emails: EmailDraft[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, emails: [] };
  if (!authorizedViewer) await authorizeLiveRead();

  let query = createSupabaseAdmin()
    .from("emails")
    .select("id,mailbox_id,subject,body,step,scheduled_for,status,contacts(name,email,companies(name))")
    .in("status", ["draft", "pending_approval", "approved", "scheduled"])
    .order("created_at", { ascending: false })
    .limit(200);
  if (options.mailboxId) query = query.eq("mailbox_id", options.mailboxId);
  if (options.signal) query = query.abortSignal(options.signal);
  const { data, error } = await query;
  if (error) throw new Error(`Unable to load email queue: ${error.message}`);

  const emails = ((data ?? []) as unknown as EmailRow[]).filter((row) => !isSampleEmailSubject(row.subject)).map((row) => {
    const contact = first(row.contacts);
    const company = first(contact?.companies ?? null);
    return {
      id: row.id,
      mailboxId: row.mailbox_id ?? null,
      company: company?.name || "Unknown company",
      contact: contact?.email || contact?.name || "Unknown contact",
      subject: row.subject || "Untitled draft",
      preview: row.body || "No email body has been generated yet.",
      step: row.step,
      scheduledFor: formatRelativeDate(row.scheduled_for),
      status: emailStatus(row.status),
    };
  });
  return { mode, emails };
}

export async function listContactOptions(): Promise<{ mode: DataMode; contacts: ContactOption[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, contacts: [] };
  await authorizeLiveRead();

  const { data, error } = await createSupabaseAdmin()
    .from("contacts")
    .select("id,company_id,name,email,verification_status,companies(name)")
    .eq("unsubscribed", false)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`Unable to load contacts: ${error.message}`);

  return {
    mode,
    contacts: ((data ?? []) as unknown as ContactOptionRow[]).map((row) => ({
      id: row.id,
      companyId: row.company_id,
      company: first(row.companies)?.name || "Unknown company",
      name: row.name || row.email,
      email: row.email,
      verificationStatus: row.verification_status,
    })),
  };
}

export async function listCatalogs(): Promise<{ mode: DataMode; catalogs: Catalog[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, catalogs: [] };
  const viewer = await requireWorkspaceMember();

  const { data, error } = await createSupabaseAdmin()
    .from("catalogs")
    .select("id,product_skus,currency,price_date,version,pdf_url,created_at,quote_status,quote_order_id,quote_valid_until:quote_document->>validUntil,companies(name)")
    .eq("user_id", viewer.id)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`Unable to load catalogs: ${error.message}`);

  return {
    mode,
    catalogs: ((data ?? []) as unknown as CatalogRow[]).map((row) => ({
      id: row.id,
      company: first(row.companies)?.name || "Unknown company",
      productSkus: row.product_skus ?? [],
      currency: row.currency,
      priceDate: row.price_date,
      version: row.version,
      pdfUrl: row.pdf_url,
      createdAt: row.created_at,
      quoteStatus: row.quote_status,
      quoteOrderId: row.quote_order_id,
      quoteValidUntil: row.quote_valid_until,
    })),
  };
}

export async function listReplies(authorizedViewer?: WorkspaceViewer, options: { signal?: AbortSignal; mailboxId?: string; history?: boolean } = {}): Promise<{ mode: DataMode; replies: Reply[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, replies: [] };
  if (!authorizedViewer) await authorizeLiveRead();

  let query = createSupabaseAdmin()
    .from("emails")
    .select("id,mailbox_id,subject,body,sent_at,created_at,message_id,thread_id,contacts(name,email,companies(name))")
    .eq("direction", "received")
    .order("created_at", { ascending: false });
  if (options.mailboxId) query = query.eq("mailbox_id", options.mailboxId);
  if (options.signal) query = query.abortSignal(options.signal);
  let rows: ReplyRow[];
  if (options.history) {
    const ordered = query.order("id");
    rows = await readActivityHistory((from, to) => ordered.range(from, to)) as unknown as ReplyRow[];
  } else {
    const { data, error } = await query.limit(200);
    if (error) throw new Error(`Unable to load replies: ${error.message}`);
    rows = (data ?? []) as unknown as ReplyRow[];
  }

  return {
    mode,
    replies: rows.filter((row) => !isSampleEmailSubject(row.subject)).map((row) => {
      const contact = first(row.contacts);
      return {
        id: row.id,
        mailboxId: row.mailbox_id ?? null,
        company: first(contact?.companies ?? null)?.name || "Unknown company",
        contact: contact?.email || "Unknown contact",
        subject: row.subject || "Untitled reply",
        body: row.body || "No reply body was stored.",
        receivedAt: row.sent_at || row.created_at,
        messageId: row.message_id,
        threadId: row.thread_id,
      };
    }),
  };
}

export async function listProducts(skus?: string[], options: { requireComplete?: boolean } = {}): Promise<{ mode: DataMode; products: Product[] }> {
  const mode = getCrmDataMode();
  if (mode === "demo") return { mode, products: [] };
  const viewer = await requireWorkspaceMember();

  const source = createSupabaseAdmin().from("products");
  const query = (skus
    ? source.select("sku,name,image_url,material,color,diameter,weight,price,currency,moq,stock_status,lead_time,tags,description,active,sheet_updated_at")
    : source.select("sku,name,image_url,material,color,diameter,weight,price,currency,moq,stock_status,lead_time,tags,active,sheet_updated_at"))
    .order("name")
    .limit(options.requireComplete ? 501 : 500);
  const inventoryModule = await import("./inventory.ts");
  const [{ data, error }, inventory] = await Promise.all([
    skus ? query.in("sku", skus) : query,
    inventoryModule.getInventoryState(),
  ]);
  if (error) throw new Error(`Unable to load products: ${error.message}`);
  if (options.requireComplete && (data?.length ?? 0) > 500) throw new Error("The complete product catalog exceeds the lookup limit. Choose products in the inbox catalog picker.");
  const syncedProducts = (await withPersonalProducts(data ?? [], viewer.id)).filter((row) => !row.sku.startsWith("SAMPLE-") && !row.name.toLowerCase().startsWith("[sample]")).map(crmProduct);
  const { withSharedManualStock } = await import("./shared-product-inventory.ts");
  return { mode, products: await inventoryModule.withErpInventory(await withSharedManualStock(syncedProducts), inventory) };
}
