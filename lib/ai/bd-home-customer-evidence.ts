import "server-only";
import { analyticsDay, shiftDay } from "../analytics-dashboard.ts";
import type { AiPolicy } from "../ai-policy.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { getAiSettings } from "../data/ai-settings.ts";
import { getWorkspaceSettings } from "../data/workspace-settings.ts";
import type { EmailInboxBackendData, InboxEmailItem } from "../email-inbox.ts";
import { groupEmailConversations } from "../email-threading.ts";
import type { BdHomePrompt } from "../home-prompts.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { AiCustomerAccessError, assignedAiCustomerIds } from "./customer-access.ts";
import { customerEmailHref, isCustomerHistoryMessage, loadCustomerEmailHistories } from "./customer-email-history.ts";

export type BdHomeCustomerEvidenceId = Exclude<BdHomePrompt["id"], "repeatQuoteViews" | "deliveryRisk" | "dealWin">;
type Coverage = { status: "complete" | "partial" | "unavailable" | "disabled"; scanned: number; matching: number | null };
type Source<T> = { rows: T[]; coverage: Coverage };
type Page = { data: unknown[] | null; count: number | null; error: unknown };
type Relation<T> = T | T[] | null;
type Policy = AiPolicy["data"];
type Company = { id: string; name: string; country?: string | null; company_profiles?: Relation<{ interest_tags: string[] | null }> };
type Followup = { company_id: string; next_followup_at: string; company: Relation<Company> };
type Task = { id: string; company_id: string; title: string; priority: string; due_at: string; company: Relation<Company> };
type Quotation = { company_id: string; created_at: string; product_skus: string[] | null };
type Order = { company_id: string; items: unknown };
type GermanySignal = "profileTag" | "sharedQuote" | "confirmedOrder";

const dayMs = 86_400_000;
const hoursMs = 3_600_000;
const defaultLimit = 750;
const sampleMailboxCompanies = 100;
const maxCommercialCompanies = 100;
const priorityRank: Record<string, number> = { high: 0, normal: 1, low: 2 };
const confirmedStates = ["confirmed", "in_production", "shipped", "completed"];
const companyScope = "company:companies!inner(id,name,pipeline!inner(owner_id))";
const unsampled = "source.is.null,source.neq.sample_seed";
const ready = ({ status }: Coverage) => status === "complete" || status === "partial";
const absent = <T,>(status: Coverage["status"]): Source<T> => ({ rows: [], coverage: { status, scanned: 0, matching: null } });
const first = <T,>(value?: Relation<T>) => Array.isArray(value) ? value[0] : value ?? undefined;
const clip = (value: string | null | undefined, max = 160) => value?.trim().slice(0, max) || "";
const companyCard = (company: Company) => ({ companyId: company.id, companyName: clip(company.name), href: `/companies/${encodeURIComponent(company.id)}` });
const emailCompanyCard = (company: Company) => ({ ...companyCard(company), href: customerEmailHref(company.id) });
const taskHref = (id: string) => `/tasks?task=${encodeURIComponent(id)}`;
const exactDate = (value: string) => Date.parse(value);

async function scan<T>(enabled: boolean, page: (from: number, to: number) => PromiseLike<Page>, limit = defaultLimit): Promise<Source<T>> {
  if (!enabled) return absent("disabled");
  const rows: T[] = [];
  let matching: number | null = null;
  const result = (status: Coverage["status"]): Source<T> => ({ rows, coverage: { status, scanned: rows.length, matching } });
  try {
    while (rows.length < limit) {
      const { data, count, error } = await page(rows.length, Math.min(rows.length + 150, limit) - 1);
      if (error || !data) break;
      matching = count;
      rows.push(...data as T[]);
      if (count !== null && rows.length >= count) return result(rows.length === count ? "complete" : "partial");
      if (!data.length) break;
    }
  } catch {
    return result(rows.length ? "partial" : "unavailable");
  }
  return result(rows.length ? "partial" : "unavailable");
}

function recheckSource<T>(source: Source<T>, companyId: (row: T) => string, assigned: Pick<ReadonlySet<string>, "has">): Source<T> {
  const rows = source.rows.filter(row => assigned.has(companyId(row)));
  if (rows.length === source.rows.length) return source;
  return { rows, coverage: { status: "partial", scanned: rows.length, matching: null } };
}

function historyMessages(history: EmailInboxBackendData | null | undefined, asOf: number) {
  return (history?.mode === "live" ? history.emails : []).filter(email => isCustomerHistoryMessage(email) && !email.automaticResponse
    && Number.isFinite(exactDate(email.timestamp)) && exactDate(email.timestamp) <= asOf);
}

function historyIncomplete(history: EmailInboxBackendData, asOf: number) {
  const syncedAt = exactDate(history.lastMailboxSync ?? "");
  return !history.inboxConfigured || !Number.isFinite(syncedAt) || asOf - syncedAt > dayMs
    || Boolean(history.inboxError || history.mailboxReadFailed || history.mailboxSnapshotPartial || history.mailboxHistoryPartial);
}

function recheckHistoryCoverage(coverage: Coverage, companies: Company[], histories: Map<string, EmailInboxBackendData | null>, assigned: ReadonlySet<string>): Coverage {
  const current = companies.filter(company => assigned.has(company.id));
  return current.length === companies.length ? coverage : { status: "partial", scanned: current.filter(company => histories.get(company.id)?.mode === "live").length, matching: null };
}

function urgentCause(email: InboxEmailItem, waitingHours: number) {
  // The subject is only a signal. Keep its wording visible so the BD manager can verify the deadline.
  if (/\b(?:urgent|asap|past due|overdue|deadline|delivery (?:delay|issue)|production (?:halt|stoppage))\b|紧急|逾期|截止|延迟|dringend|überfällig/iu.test(email.subject)) return "subject" as const;
  if (email.starred) return "starred" as const;
  return waitingHours >= 24 ? "waiting" as const : null;
}

function meetingTitle(title: string) {
  return /\b(?:meeting|customer call|client call|sales call|video call|demo|kundentermin|besprechung)\b|会议|客戶會議|客户电话|演示/iu.test(title)
    && !/\b(?:schedule|book|arrange|reschedule|prepare|prep|confirm)\b|安排|预约|預約|准备|準備|确认|確認/iu.test(title);
}

function isGermany(country: string | null | undefined) {
  const value = (country ?? "").trim().normalize("NFKC").toLowerCase().replace(/[.\s]+/gu, " ");
  return ["germany", "de", "deu", "deutschland", "federal republic of germany", "德国", "德國"].includes(value);
}

function orderSku(value: unknown) {
  if (!value || typeof value !== "object") return "";
  const { productSku, sku, quantity } = value as Record<string, unknown>;
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0) return "";
  const label = typeof productSku === "string" && productSku.trim() ? productSku : typeof sku === "string" ? sku : "";
  return /^(?:freight|shipping)$/iu.test(label.trim()) ? "" : label;
}

/** Read-only evidence for the BD manager's Home. Customer assignments are checked both at query time and before presentation. */
export async function readBdHomeCustomerEvidence(viewer: WorkspaceViewer, dataPolicy: Policy, kind: BdHomeCustomerEvidenceId, now = new Date(), signal?: AbortSignal) {
  if (viewer.role !== "bd_manager") throw new AiCustomerAccessError("Only BD managers can run this report for their assigned accounts.");
  return withWorkspaceViewer(viewer, async () => {
    const [{ policy }, workspace] = await Promise.all([getAiSettings(), getWorkspaceSettings()]);
    const allowed = (key: keyof Policy) => policy.enabled && policy.data[key] && dataPolicy[key];
    const deadline = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
    const db = createSupabaseAdmin();
    const day = (value: string | Date) => analyticsDay(value, workspace.timezone);
    const today = day(now);
    const asOf = now.toISOString();
    const scope = { asOf, timezone: workspace.timezone };
    const customers = allowed("customers");
    const tasksAllowed = customers && allowed("tasks");
    const mailAllowed = customers && allowed("emails");
    const billingAllowed = customers && allowed("products") && allowed("billing");
    const currentAssignments = async () => {
      signal?.throwIfAborted();
      const ids = new Set(await assignedAiCustomerIds(viewer, db));
      signal?.throwIfAborted();
      return ids;
    };

    function readTasks(through: string, from?: string) {
      return scan<Task>(tasksAllowed, (start, end) => {
        let query = db.from("crm_tasks").select(`id,company_id,title,priority,due_at,${companyScope}`, { count: "exact" })
          .eq("company.pipeline.owner_id", viewer.id).or(unsampled, { referencedTable: "company" })
          .eq("assigned_to", viewer.id).eq("status", "open").lt("due_at", `${shiftDay(through, 2)}T00:00:00Z`);
        if (from) query = query.gte("due_at", from);
        return query.order("due_at").order("id").range(start, end).abortSignal(deadline);
      });
    }

    async function readHistories(companies: Company[], selectedCount: number | null, sampleIncomplete = false) {
      const empty = new Map<string, EmailInboxBackendData | null>();
      if (!mailAllowed) return { histories: empty, conversations: absent("disabled").coverage };
      if (!companies.length) return { histories: empty, conversations: sampleIncomplete ? absent("unavailable").coverage : { status: "complete", scanned: 0, matching: 0 } as Coverage };
      let histories = empty;
      try {
        histories = await loadCustomerEmailHistories(viewer, companies.map(row => row.id));
      } catch {
        return { histories, conversations: absent("unavailable").coverage };
      }
      const available = [...histories.values()].filter(history => history?.mode === "live");
      const incomplete = sampleIncomplete || companies.length !== available.length || available.some(history => history && historyIncomplete(history, now.getTime()));
      const status = available.length === 0 ? "unavailable" : incomplete ? "partial" : "complete";
      return { histories, conversations: { status, scanned: available.length, matching: selectedCount } as Coverage };
    }

    if (kind === "todayFollowups") {
      const [pending, tasks] = await Promise.all([
        scan<Followup>(tasksAllowed, (from, to) => db.from("pipeline")
          .select("company_id,next_followup_at,company:companies!inner(id,name,source)", { count: "exact" })
          .eq("owner_id", viewer.id).or(unsampled, { referencedTable: "company" })
          .lt("next_followup_at", `${shiftDay(today, 2)}T00:00:00Z`).order("next_followup_at").order("company_id").range(from, to).abortSignal(deadline)),
        readTasks(today),
      ]);
      const assigned = tasksAllowed ? await currentAssignments() : new Set<string>();
      const saved = recheckSource(pending, row => row.company_id, assigned);
      const ownTasks = recheckSource(tasks, row => row.company_id, assigned);
      const scheduled = [
        ...ownTasks.rows.map(row => ({ row, dueAt: row.due_at, source: "task" as const, title: clip(row.title) || null, priority: row.priority, taskHref: taskHref(row.id) })),
        ...saved.rows.map(row => ({ row, dueAt: row.next_followup_at, source: "pipeline" as const, title: null, priority: null, taskHref: null })),
      ].flatMap(({ row, ...item }) => {
        const company = first(row.company);
        const dueDay = day(item.dueAt);
        return company && company.id === row.company_id && dueDay && dueDay <= today ? [{ ...companyCard(company), ...item, dueDay }] : [];
      }).sort((a, b) => Number(b.dueDay < today) - Number(a.dueDay < today)
        || (priorityRank[a.priority ?? "normal"] ?? 1) - (priorityRank[b.priority ?? "normal"] ?? 1)
        || exactDate(a.dueAt) - exactDate(b.dueAt) || Number(a.source === "pipeline") - Number(b.source === "pipeline"));
      // The same customer follow-up can exist in the pipeline and as a managed CRM task.
      const seen = new Set<string>();
      const unique = scheduled.filter(item => {
        if (seen.has(item.companyId)) return false;
        seen.add(item.companyId);
        return true;
      });
      const canCount = ready(ownTasks.coverage) || ready(saved.coverage);
      return { ...scope, kind, period: { from: today, to: today }, coverage: { savedFollowups: saved.coverage, tasks: ownTasks.coverage },
        overdue: canCount ? unique.filter(item => item.dueDay < today).length : null,
        dueToday: canCount ? unique.filter(item => item.dueDay === today).length : null, items: unique.slice(0, 5) };
    }

    if (kind === "nextMeeting") {
      const through = shiftDay(today, 6);
      const tasks = await readTasks(through, asOf);
      const candidates = tasks.rows.filter(task => day(task.due_at) <= through && exactDate(task.due_at) >= now.getTime() && meetingTitle(task.title));
      const companies = [...new Map(candidates.slice(0, 5).flatMap(task => {
        const company = first(task.company);
        return company?.id === task.company_id ? [[company.id, company] as const] : [];
      })).values()];
      const { histories, conversations } = await readHistories(companies, companies.length, tasks.coverage.status === "partial" || tasks.coverage.status === "unavailable");
      const assigned = tasksAllowed ? await currentAssignments() : new Set<string>();
      const reviewed = recheckSource(tasks, task => task.company_id, assigned);
      const items = candidates.flatMap(task => {
        const company = first(task.company);
        if (company?.id !== task.company_id || !assigned.has(task.company_id)) return [];
        const latest = historyMessages(histories.get(company.id), now.getTime())
          .filter(email => day(email.timestamp) >= shiftDay(today, -29)).sort((a, b) => exactDate(b.timestamp) - exactDate(a.timestamp))[0];
        return [{ ...companyCard(company), taskHref: taskHref(task.id), emailHref: customerEmailHref(company.id), dueAt: task.due_at, source: "task" as const, title: clip(task.title), priority: task.priority,
          recentSubject: clip(latest?.subject) || null, recentMessageAt: latest?.timestamp ?? null, recentDirection: latest?.direction ?? null }];
      }).slice(0, 3);
      return { ...scope, kind, period: { from: today, to: through }, meetingsConnected: false as const,
        coverage: { tasks: reviewed.coverage, conversations: recheckHistoryCoverage(conversations, companies, histories, assigned) }, items };
    }

    if (kind === "germanyInterest") {
      const period = { from: shiftDay(today, -29), to: today };
      const companies = await scan<Company>(customers, (from, to) => db.from("companies")
        .select("id,name,country,company_profiles(interest_tags),pipeline!inner(owner_id)", { count: "exact" })
        .eq("pipeline.owner_id", viewer.id).or(unsampled).not("country", "is", null)
        .order("id").range(from, to).abortSignal(deadline));
      const germanCompanies = companies.rows.filter(row => isGermany(row.country));
      const commercialIds = germanCompanies.slice(0, maxCommercialCompanies).map(row => row.id);
      const quoteFields = `company_id,created_at,product_skus,${companyScope}`;
      const orderFields = `company_id,items:document->items,${companyScope}`;
      const quoteBase = (from: number, to: number) => db.from("catalogs").select(quoteFields, { count: "exact" })
        .eq("company.pipeline.owner_id", viewer.id).eq("user_id", viewer.id).in("quote_status", ["shared", "accepted"])
        .gte("created_at", `${shiftDay(period.from, -1)}T00:00:00Z`).lte("created_at", asOf)
        .order("id").range(from, to).abortSignal(deadline);
      const orderBase = (from: number, to: number) => db.from("purchase_orders").select(orderFields, { count: "exact" })
        .eq("company.pipeline.owner_id", viewer.id).in("document->>status", confirmedStates)
        .gte("document->>orderDate", period.from).lte("document->>orderDate", period.to)
        .order("id").range(from, to).abortSignal(deadline);
      const [quotations, orders] = await Promise.all([
        scan<Quotation>(billingAllowed && commercialIds.length > 0, (from, to) => quoteBase(from, to).in("company_id", commercialIds)),
        scan<Order>(billingAllowed && commercialIds.length > 0, (from, to) => orderBase(from, to).in("company_id", commercialIds)),
      ]);
      const assigned = customers ? await currentAssignments() : new Set<string>();
      const reviewed = recheckSource(companies, row => row.id, assigned);
      const germany = new Map(germanCompanies.filter(row => assigned.has(row.id)).map(row => [row.id, row]));
      const quoteEvidence = recheckSource(quotations, row => row.company_id, germany);
      const orderEvidence = recheckSource(orders, row => row.company_id, germany);
      const groups = new Map<string, { label: string; companyIds: Set<string>; signals: Set<GermanySignal> }>();
      const companyIdsWithSignals = new Set<string>();
      const add = (companyId: string, value: string, signal: GermanySignal) => {
        const label = clip(value, 100);
        if (!label) return;
        const key = (signal === "profileTag" ? "tag:" : "sku:") + label.normalize("NFKC").toLowerCase();
        const group = groups.get(key) ?? { label, companyIds: new Set<string>(), signals: new Set<GermanySignal>() };
        group.companyIds.add(companyId);
        group.signals.add(signal);
        groups.set(key, group);
        companyIdsWithSignals.add(companyId);
      };
      for (const company of germany.values()) {
        for (const tag of first(company.company_profiles)?.interest_tags ?? []) add(company.id, tag, "profileTag");
      }
      for (const quote of quoteEvidence.rows.filter(row => day(row.created_at) >= period.from)) {
        for (const sku of quote.product_skus ?? []) add(quote.company_id, sku, "sharedQuote");
      }
      for (const order of orderEvidence.rows) {
        for (const line of Array.isArray(order.items) ? order.items : []) add(order.company_id, orderSku(line), "confirmedOrder");
      }
      const topics = [...groups.values()].sort((a, b) => Number(a.signals.has("profileTag")) - Number(b.signals.has("profileTag"))
        || b.companyIds.size - a.companyIds.size || a.label.localeCompare(b.label)).slice(0, 8).map(topic => ({
        label: topic.label, accountCount: topic.companyIds.size, signals: [...topic.signals],
        accounts: [...topic.companyIds].slice(0, 3).map(id => companyCard(germany.get(id)!)),
      }));
      const commercialCoverage = (source: Coverage): Coverage => {
        if (!billingAllowed) return source;
        if (!ready(reviewed.coverage)) return absent("unavailable").coverage;
        if (!germany.size) return { ...source, status: reviewed.coverage.status, matching: 0 };
        return ready(source) && (reviewed.coverage.status === "partial" || germany.size > commercialIds.length)
          ? { ...source, status: "partial", matching: null } : source;
      };
      return { ...scope, kind, period, coverage: { companies: reviewed.coverage, profileTags: reviewed.coverage,
        quotations: commercialCoverage(quoteEvidence.coverage), orders: commercialCoverage(orderEvidence.coverage) },
      germanAccounts: ready(reviewed.coverage) ? germany.size : null, accountsWithSignals: ready(reviewed.coverage) ? companyIdsWithSignals.size : null, topics };
    }

    const period = { from: shiftDay(today, -13), to: today };
    const companyRows = await scan<Company>(mailAllowed, (from, to) => db.from("companies")
      .select("id,name,pipeline!inner(owner_id)", { count: "exact" }).eq("pipeline.owner_id", viewer.id).or(unsampled)
      .order("id").range(from, to).abortSignal(deadline), sampleMailboxCompanies);
    const { histories, conversations } = await readHistories(companyRows.rows, companyRows.coverage.matching, companyRows.coverage.status !== "complete");
    const assigned = mailAllowed ? await currentAssignments() : new Set<string>();
    const companies = recheckSource(companyRows, row => row.id, assigned);
    const coverage = { companies: companies.coverage, conversations: recheckHistoryCoverage(conversations, companyRows.rows, histories, assigned) };
    const candidates = companies.rows.map(company => ({ company, messages: historyMessages(histories.get(company.id), now.getTime()) }));

    if (kind === "urgentReplies") {
      const rank = { subject: 0, starred: 1, waiting: 2 };
      const threads = candidates.flatMap(({ company, messages }) => [...groupEmailConversations(messages).values()].flatMap(thread => {
        const latest = [...thread].sort((a, b) => exactDate(b.timestamp) - exactDate(a.timestamp) || Number(a.direction === "inbound") - Number(b.direction === "inbound"))[0];
        if (!latest || latest.direction !== "inbound" || day(latest.timestamp) < period.from || latest.folder === "trash") return [];
        const waitingHours = Math.floor((now.getTime() - exactDate(latest.timestamp)) / hoursMs);
        return [{ ...emailCompanyCard(company), subject: clip(latest.subject), receivedAt: latest.timestamp, waitingHours, starred: latest.starred === true, urgency: urgentCause(latest, waitingHours) }];
      }));
      const items = threads.flatMap(item => item.urgency ? [{ ...item, urgency: item.urgency }] : [])
        .sort((a, b) => rank[a.urgency] - rank[b.urgency] || b.waitingHours - a.waitingHours).slice(0, 5);
      return { ...scope, kind, period, coverage, waiting: ready(conversations) ? threads.length : null,
        over24Hours: ready(conversations) ? threads.filter(item => item.waitingHours >= 24).length : null, items };
    }

    const items = candidates.flatMap(({ company, messages }) => {
      const ordered = messages.sort((a, b) => exactDate(a.timestamp) - exactDate(b.timestamp));
      const returning = ordered.flatMap((message, index) => {
        const previous = ordered[index - 1];
        if (!previous || message.direction !== "inbound" || day(message.timestamp) < period.from || message.folder === "trash") return [];
        const inactiveDays = Math.floor((exactDate(message.timestamp) - exactDate(previous.timestamp)) / dayMs);
        return inactiveDays >= 60 ? [{ ...emailCompanyCard(company), latestInboundAt: message.timestamp, previousActivityAt: previous.timestamp, inactiveDays, subject: clip(message.subject) }] : [];
      }).at(-1);
      return returning ? [returning] : [];
    }).sort((a, b) => exactDate(b.latestInboundAt) - exactDate(a.latestInboundAt));
    return { ...scope, kind, period, coverage, returned: ready(conversations) ? items.length : null, items: items.slice(0, 5) };
  });
}

export type BdHomeCustomerEvidence = Awaited<ReturnType<typeof readBdHomeCustomerEvidence>>;
