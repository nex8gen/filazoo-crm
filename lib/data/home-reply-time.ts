import "server-only";
import { shiftDay } from "../analytics-dashboard.ts";
import type { WorkspaceViewer } from "../auth.ts";
import { summarizeHomeReplyTime, unavailableHomeReplyTime, type HomeReplyEvent } from "../home-reply-time.ts";
import { homePreviousRange, type HomeRange, type HomeReplyTime } from "../home.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";

type Viewer = Pick<WorkspaceViewer, "id" | "workspaceId" | "role">;
type Relation<T> = T | T[] | null;
const first = <T,>(relation: Relation<T>) => Array.isArray(relation) ? relation[0] : relation;
type Contact = { email: string; company_id: string; companies?: Relation<{ pipeline: Relation<{ owner_id: string | null }> }> };

const eventPageSize = 500;
const contactBatchSize = 24;
const contactReadConcurrency = 8;
const reportTimeoutMs = 15_000;

/** The contact filter uses PostgREST's `in` grammar. Only accept mailbox
 * addresses without grammar delimiters, whitespace or escape characters. */
function contactAddress(value: string) {
  const address = value.trim().toLowerCase();
  return address.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/.test(address) ? address : null;
}

export function readHomeReplyTime(viewer: Viewer, range: HomeRange, timezone: string, asOf: Date): Promise<HomeReplyTime> {
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1;
  if (viewer.workspaceId === "legacy" || !Number.isInteger(days) || days < 1) return Promise.resolve(unavailableHomeReplyTime);

  return withWorkspaceViewer(viewer, async () => {
    try {
      const client = createSupabaseAdmin();
      const signal = AbortSignal.timeout(reportTimeoutMs);
      const previousRange = homePreviousRange(range);
      const admin = viewer.role === "admin";
      const earliest = `${shiftDay(previousRange.from, -1)}T00:00:00Z`;
      const latest = `${shiftDay(range.to, 2)}T00:00:00Z`;
      function readEvents(after?: string) {
        let query = client.from("crm_tag_message_events")
          .select(`message_key,company_id,contact_email,conversation_keys,direction,occurred_at,companies!inner(id${admin ? "" : ",pipeline!inner(owner_id)"})`)
          .eq("workspace_id", viewer.workspaceId)
          .eq("removed", false).eq("automatic_response", false)
          .or("source.is.null,source.neq.sample_seed", { referencedTable: "companies" })
          // Cover all UTC offsets, then use the exact workspace-local dates below.
          .gte("occurred_at", earliest).lt("occurred_at", latest).lte("occurred_at", asOf.toISOString());
        if (!admin) query = query.eq("companies.pipeline.owner_id", viewer.id);
        if (after !== undefined) query = query.gt("message_key", after);
        return query.order("message_key").limit(eventPageSize).abortSignal(signal).overrideTypes<HomeReplyEvent[], { merge: false }>();
      }
      const [firstPage, history] = await Promise.all([
        readEvents(),
        client.from("crm_tag_runtime_state").select("phase").eq("workspace_id", viewer.workspaceId).abortSignal(signal).maybeSingle(),
      ]);
      if (history.error || history.data?.phase !== "done") return unavailableHomeReplyTime;

      const localDay = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
      const checkedEvents: { event: HomeReplyEvent; address: string }[] = [];
      const uniqueAddresses = new Set<string>();
      let page = firstPage;
      for (;;) {
        if (page.error || !page.data) return unavailableHomeReplyTime;
        const last = page.data.at(-1);
        if (!last) break;
        for (const event of page.data) {
          const date = localDay.format(Date.parse(event.occurred_at));
          if (date < previousRange.from || date > range.to) continue;
          const address = contactAddress(event.contact_email);
          if (!address) continue;
          checkedEvents.push({ event, address });
          uniqueAddresses.add(address);
        }
        // PostgREST can cap the page size, so only an empty page ends the read.
        page = await readEvents(last.message_key);
      }

      const addresses = [...uniqueAddresses];
      const owners = new Map<string, string | null>();
      const contactWindowSize = contactBatchSize * contactReadConcurrency;
      for (let offset = 0; offset < addresses.length; offset += contactWindowSize) {
        const lookups = [];
        const end = Math.min(offset + contactWindowSize, addresses.length);
        for (let index = offset; index < end; index += contactBatchSize) {
          lookups.push(client.from("contacts").select(admin ? "email,company_id" : "email,company_id,companies(pipeline(owner_id))", { count: "exact" })
            .eq("workspace_id", viewer.workspaceId).in("email", addresses.slice(index, index + contactBatchSize))
            .abortSignal(signal).overrideTypes<Contact[], { merge: false }>());
        }
        for (const lookup of await Promise.all(lookups)) {
          if (lookup.error || !lookup.data || lookup.count !== lookup.data.length) return unavailableHomeReplyTime;
          for (const row of lookup.data) {
            const address = contactAddress(row.email);
            if (!address) continue;
            const company = first(row.companies ?? null);
            const assigned = admin || first(company?.pipeline ?? null)?.owner_id === viewer.id;
            owners.set(address, assigned && (!owners.has(address) || owners.get(address) === row.company_id) ? row.company_id : null);
          }
        }
      }

      const events = checkedEvents.filter(({ event, address }) => owners.get(address) === event.company_id).map(({ event }) => event);
      return summarizeHomeReplyTime(events, range, previousRange, timezone, asOf);
    } catch {
      return unavailableHomeReplyTime;
    }
  });
}
