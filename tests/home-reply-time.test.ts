import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { shiftDay } from "../lib/analytics-dashboard.ts";
import { summarizeHomeReplyTime, unavailableHomeReplyTime, type HomeReplyEvent } from "../lib/home-reply-time.ts";
import { homePreviousRange, type HomeRange, type HomeReplyTime } from "../lib/home.ts";

const range = { from: "2026-11-08", to: "2026-11-09" };
const asOf = new Date("2026-11-09T01:00:00Z");
const timezone = "Asia/Shanghai";
const event = (key: string, occurred_at: string, direction: HomeReplyEvent["direction"], conversation_keys: string[], company_id = "customer-a"): HomeReplyEvent =>
  ({ message_key: key, occurred_at, direction, conversation_keys, company_id, contact_email: "buyer@example.test" });

test("reply time groups proven aliases per company and counts each inbound turn once within its local reporting period", () => {
  const events = [
    event("previous-in", "2026-11-07T11:00:00Z", "inbound", ["thread"]),
    event("previous-out", "2026-11-07T13:00:00Z", "outbound", ["thread"]),
    event("arrived-prior-period", "2026-11-07T15:59:00Z", "inbound", ["boundary"]),
    event("sent-current-period", "2026-11-07T16:00:01Z", "outbound", ["boundary"]),
    event("arrived", "2026-11-08T15:00:00Z", "inbound", ["thread", "m1"]),
    event("nudge", "2026-11-08T15:10:00Z", "inbound", ["m1", "m2"]),
    event("other-customer", "2026-11-08T15:20:00Z", "outbound", ["m2"], "customer-b"),
    event("reply", "2026-11-08T16:30:00Z", "outbound", ["m2"]),
    event("secondary-reply", "2026-11-08T17:00:00Z", "outbound", ["thread"]),
    event("question-at-midnight", "2026-11-09T00:00:00Z", "inbound", ["thread"]),
    event("future-reply", "2026-11-09T01:00:01Z", "outbound", ["thread"]),
  ];
  assert.deepEqual(summarizeHomeReplyTime(events.reverse(), range, homePreviousRange(range), timezone, asOf), {
    currentHours: 1.5, previousHours: 2, currentCount: 1, previousCount: 1, status: "available",
    trend: [
      { date: "2026-11-08", previousDate: "2026-11-06", current: null, previous: null },
      { date: "2026-11-09", previousDate: "2026-11-07", current: 1.5, previous: 2 },
    ],
  });
  assert.deepEqual(summarizeHomeReplyTime([], range, homePreviousRange(range), timezone, asOf), {
    currentHours: null, previousHours: null, currentCount: 0, previousCount: 0, status: "available",
    trend: [
      { date: "2026-11-08", previousDate: "2026-11-06", current: null, previous: null },
      { date: "2026-11-09", previousDate: "2026-11-07", current: null, previous: null },
    ],
  });
});

test("reply time compares workspace-local hourly means and limits longer trends to 60 buckets", () => {
  const selected = { from: range.to, to: range.to };
  const report = summarizeHomeReplyTime([
    event("in-1", "2026-11-08T16:00:00Z", "inbound", ["a"]),
    event("out-1", "2026-11-08T18:00:00Z", "outbound", ["a"]),
    event("in-2", "2026-11-08T17:30:00Z", "inbound", ["b"]),
    event("out-2", "2026-11-08T18:30:00Z", "outbound", ["b"]),
    event("previous-in", "2026-11-07T17:00:00Z", "inbound", ["previous"]),
    event("previous-out", "2026-11-07T18:00:00Z", "outbound", ["previous"]),
  ], selected, homePreviousRange(selected), timezone, asOf);
  assert.equal(report.currentCount, 2);
  assert.equal(report.currentHours, 1.5);
  assert.equal(report.trend.length, 24);
  assert.deepEqual(report.trend[2], { date: "2026-11-09T02:00:00Z", previousDate: "2026-11-08T02:00:00Z", current: 1.5, previous: 1, localHour: 2, available: true });
  assert.equal(report.trend[1].current, null);
  assert.equal(report.trend[10].available, false);

  const long = { from: "2026-09-01", to: range.to };
  const longReport = summarizeHomeReplyTime([], long, homePreviousRange(long), timezone, asOf);
  assert.ok(longReport.trend.length <= 60);
  assert.equal(longReport.trend[1].date, "2026-09-03");
});

type FixtureContact = {
  email: string;
  company_id: string;
  companies: { pipeline: { owner_id: string | null } | null } | null;
};

const replyEvents = [event("in", "2026-11-08T16:00:00Z", "inbound", ["turn"]), event("out", "2026-11-08T18:00:00Z", "outbound", ["turn"])];
const replyContact: FixtureContact = { email: "Buyer@example.test", company_id: "customer-a", companies: { pipeline: { owner_id: "viewer-a" } } };

function readerFixture(options: {
  events?: HomeReplyEvent[];
  contacts?: FixtureContact[];
  phase?: string;
  failedTable?: string;
  maxEventPageSize?: number;
  failAfterFirstEventPage?: boolean;
  truncatedContacts?: boolean;
} = {}) {
  const calls: { table: string; op: string; params: unknown[] }[] = [];
  const client = { from(table: string) {
    let after: string | undefined;
    let ordered = false;
    let limit: number | undefined;
    let addresses: string[] = [];
    const response = async () => {
      if (options.failedTable === table || (table === "crm_tag_message_events" && after && options.failAfterFirstEventPage)) {
        return { data: null, count: null, error: { message: "unavailable" } };
      }
      if (table === "crm_tag_message_events") {
        const events = (options.events ?? replyEvents).filter(row => after === undefined || row.message_key > after);
        if (ordered) events.sort((a, b) => a.message_key.localeCompare(b.message_key));
        const pageSize = Math.min(limit ?? events.length, options.maxEventPageSize ?? events.length);
        return { data: events.slice(0, pageSize), count: null, error: null };
      }
      if (table === "contacts") {
        const contacts = (options.contacts ?? [replyContact]).filter(row => addresses.includes(row.email.toLowerCase()));
        return { data: contacts.slice(0, limit), count: contacts.length + Number(options.truncatedContacts ?? false), error: null };
      }
      assert.equal(table, "crm_tag_runtime_state");
      return { data: { phase: options.phase ?? "done" }, count: null, error: null };
    };
    const query: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => response().then(resolve), maybeSingle: response };
    for (const op of ["select", "eq", "or", "gte", "lt", "lte", "abortSignal", "overrideTypes"]) {
      query[op] = (...params: unknown[]) => { calls.push({ table, op, params }); return query; };
    }
    query.gt = (column: string, value: string) => {
      assert.equal(column, "message_key");
      after = value;
      calls.push({ table, op: "gt", params: [column, value] });
      return query;
    };
    query.order = (column: string) => {
      assert.equal(column, "message_key");
      ordered = true;
      return query;
    };
    query.limit = (size: number) => { limit = size; return query; };
    query.in = (column: string, values: string[]) => {
      assert.equal(column, "email");
      addresses = values;
      calls.push({ table, op: "in", params: [column, values] });
      return query;
    };
    return query;
  } };
  const exports: Record<string, (viewer: { id: string; workspaceId: string; role: string }, range: HomeRange, timezone: string, asOf: Date) => Promise<HomeReplyTime>> = {};
  const source = readFileSync(new URL("../lib/data/home-reply-time.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const deps: Record<string, unknown> = {
    "server-only": {}, "../analytics-dashboard.ts": { shiftDay },
    "../home-reply-time.ts": { summarizeHomeReplyTime, unavailableHomeReplyTime }, "../home.ts": { homePreviousRange },
    "../supabase/admin.ts": { createSupabaseAdmin: () => client },
    "../workspace-context.ts": { withWorkspaceViewer: (viewer: unknown, read: () => unknown) => {
      calls.push({ table: "context", op: "authorize", params: [viewer] });
      return read();
    } },
  };
  vm.runInNewContext(code, { exports, AbortSignal, require: (name: string) => { if (!(name in deps)) throw new Error(name); return deps[name]; } });
  return { calls, read: (role = "operator", dates = range) => exports.readHomeReplyTime({ id: "viewer-a", workspaceId: "workspace-a", role }, dates, timezone, asOf) };
}

test("the reply-time reader enforces tenant and assignment scope and returns only aggregate values", async () => {
  for (const role of ["operator", "bd_manager", "viewer", "admin"]) {
    const fixture = readerFixture();
    assert.deepEqual(await fixture.read(role), { currentHours: 2, previousHours: null, currentCount: 1, previousCount: 0, status: "available",
      trend: [
        { date: "2026-11-08", previousDate: "2026-11-06", current: null, previous: null },
        { date: "2026-11-09", previousDate: "2026-11-07", current: 2, previous: null },
      ],
    });
    for (const table of ["crm_tag_message_events", "crm_tag_runtime_state", "contacts"]) {
      assert.ok(fixture.calls.some(call => call.table === table && call.op === "eq" && call.params.join(":") === "workspace_id:workspace-a"));
    }
    assert.equal(fixture.calls.some(call => call.table === "crm_tag_message_events" && call.op === "eq" && call.params.join(":") === "companies.pipeline.owner_id:viewer-a"), role !== "admin");
    assert.ok(fixture.calls.some(call => call.table === "crm_tag_message_events" && call.op === "eq" && call.params.join(":") === "automatic_response:false"));
    assert.ok(fixture.calls.some(call => call.table === "crm_tag_message_events" && call.op === "eq" && call.params.join(":") === "removed:false"));
  }
});

test("the reply-time reader includes every verified pair across event pages and contact batches", async () => {
  const contacts = Array.from({ length: 125 }, (_, i) => ({ ...replyContact, email: `buyer-${i}@example.test`, company_id: `customer-${i}` }));
  const events = Array.from({ length: 325 }, (_, i) => {
    const contact = contacts[i % contacts.length];
    const key = String(i).padStart(3, "0");
    return [
      { ...event(`in-${key}`, "2026-11-08T16:00:00Z", "inbound", [key], contact.company_id), contact_email: contact.email },
      { ...event(`out-${key}`, "2026-11-08T18:00:00Z", "outbound", [key], contact.company_id), contact_email: contact.email },
    ];
  }).flat().reverse();
  // PostgREST can impose a stricter page size than requested by the reader.
  const fixture = readerFixture({ events, contacts, maxEventPageSize: 250 });
  const report = await fixture.read("admin");
  assert.equal(report.status, "available");
  assert.equal(report.currentCount, 325);
  assert.equal(report.currentHours, 2);
  assert.equal(fixture.calls.filter(call => call.table === "crm_tag_message_events" && call.op === "gt").length, 3);
  const contactReads = fixture.calls.filter(call => call.table === "contacts" && call.op === "in");
  const requestedAddresses = contactReads.flatMap(call => call.params[1] as string[]);
  assert.ok(contactReads.length > 1);
  assert.equal(requestedAddresses.length, contacts.length);
  assert.equal(new Set(requestedAddresses).size, contacts.length);
});

test("the reply-time reader supports longer Home ranges with chart buckets", async () => {
  const report = await readerFixture().read("admin", { from: "2026-01-01", to: range.to });
  assert.equal(report.status, "available");
  assert.equal(report.currentCount, 1);
  assert.equal(report.currentHours, 2);
  assert.ok(report.trend.length <= 60);
});

test("the reply-time reader skips invalid, stale, missing, and ambiguous contacts individually", async () => {
  const invalidContacts = [
    { address: "invalid,example.test", matches: [] },
    { address: "moved@example.test", matches: [{ ...replyContact, email: "moved@example.test", company_id: "new-company" }] },
    { address: "deleted@example.test", matches: [] },
    { address: "shared@example.test", matches: ["old-company", "new-company"].map(company_id => ({ ...replyContact, email: "shared@example.test", company_id })) },
  ];
  const events = invalidContacts.flatMap(({ address }, index) => [
    { ...event(`extra-in-${index}`, "2026-11-08T16:00:00Z", "inbound", [address], "old-company"), contact_email: address },
    { ...event(`extra-out-${index}`, "2026-11-09T00:00:00Z", "outbound", [address], "old-company"), contact_email: address },
  ]);
  const fixture = readerFixture({ events: [...replyEvents, ...events], contacts: [replyContact, ...invalidContacts.flatMap(item => item.matches)] });
  const report = await fixture.read("admin");
  assert.equal(report.status, "available");
  assert.equal(report.currentCount, 1);
  assert.equal(report.currentHours, 2);
});

test("the reply-time reader fails closed when the customer's current assignment cannot be verified", async () => {
  // Simulate an assignment change between the header query and ownership check.
  for (const companies of [{ pipeline: { owner_id: "other" } }, { pipeline: { owner_id: null } }, { pipeline: null }, null]) {
    const fixture = readerFixture({ contacts: [{ ...replyContact, companies }] });
    const report = await fixture.read();
    assert.equal(report.status, "available");
    assert.equal(report.currentCount, 0);
    assert.equal(report.currentHours, null);
  }
});

test("the reply-time reader reports incomplete history and failed sources without partial values", async () => {
  for (const options of [{ phase: "snapshots" }, { failedTable: "contacts" }, { truncatedContacts: true }]) {
    assert.deepEqual(await readerFixture(options).read(), unavailableHomeReplyTime);
  }

  const extraEvents = Array.from({ length: 500 }, (_, index) => event(`unanswered-${index}`, "2026-11-08T20:00:00Z", "inbound", [`unanswered-${index}`]));
  const fixture = readerFixture({ events: [...replyEvents, ...extraEvents], failAfterFirstEventPage: true });
  assert.deepEqual(await fixture.read(), unavailableHomeReplyTime);
  assert.ok(fixture.calls.some(call => call.table === "crm_tag_message_events" && call.op === "gt"));
});
