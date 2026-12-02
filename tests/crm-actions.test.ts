import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const id = "c0c0c0c0-1111-4111-8111-111111111111";
const otherId = "c0c0c0c0-2222-4222-8222-222222222222";
const state = {
  role: "admin", rows: [{ id }], error: null as null | { message: string },
  failedTable: null as null | string,
  calls: [] as Array<[string, ...unknown[]]>, paths: [] as string[],
};
function tableQuery(table: string) {
  const error = () => state.error ?? (state.failedTable === table ? { message: "Write failed" } : null);
  return {
    select(...args: unknown[]) { state.calls.push(["select", ...args]); return this; },
    delete() { state.calls.push(["delete"]); return this; },
    eq(...args: unknown[]) { state.calls.push(["eq", ...args]); return this; },
    in(...args: unknown[]) { state.calls.push(["in", ...args]); return this; },
    upsert(...args: unknown[]) { state.calls.push(["upsert", ...args]); return this; },
    insert(...args: unknown[]) { state.calls.push(["insert", ...args]); return this; },
    order() { return this; },
    limit() { return this; },
    single: async () => ({ data: state.rows[0] ?? null, error: error() }),
    maybeSingle: async () => ({ data: state.rows[0] ?? null, error: error() }),
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: state.rows, error: error() }).then(resolve); },
  };
}
const admin = {
  from(table: string) { state.calls.push(["from", table]); return tableQuery(table); },
  rpc(name: string, args: unknown) {
    if (name === "patch_company_profile_fields") {
      state.calls.push(["rpc", name, args]);
      return Promise.resolve({ data: { companyName: "Incomplete customer", contactId: null, contactCreated: false, stageChanged: false, segmentChanged: false }, error: state.error });
    }
    if (name !== "assign_company_owner") throw new Error("Listing flows must not create a default flow.");
    state.calls.push(["rpc", name, args]);
    return Promise.resolve({ data: "Manager", error: state.error });
  },
};
const key = "__crmActionsTest";
Object.assign(globalThis, { [key]: { state, admin } });
const runtime = `const {state, admin} = globalThis.${key};`;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    let source: string | undefined;
    if (specifier === "server-only") source = "export {};";
      if (specifier === "../billing/feature-access.ts") source = "export async function requireWorkspaceFeature() {}";
    if (specifier === "@/lib/auth" || specifier === "../auth.ts") source = `${runtime} export async function getWorkspaceViewer() { return null; } export async function requireWorkspaceMember(roles) { if (roles && !roles.includes(state.role)) throw new Error('Access denied'); return {id: 'actor', role: state.role}; }`;
    if (specifier === "@/lib/supabase/admin" || specifier === "../supabase/admin.ts") source = `${runtime} export function createSupabaseAdmin() { return admin; }`;
    if (specifier === "next/cache") source = `${runtime} export function revalidatePath(path) { state.paths.push(path); }`;
    if (specifier === "@/lib/data/flow-runtime" || specifier === "./flow-runtime.ts") source = `${runtime} export async function enrollMatchingFlows(event) { state.calls.push(['enroll', event]); } export async function enrollNewLeadFlows(id) { state.calls.push(['new_lead', id]); } export async function validateFlowResources() {} export async function validateFlowSenderAccess() {}`;
    if (specifier === "@/lib/lead-assignment") source = "export async function claimNextBdSalesManager() { throw new Error('Manual companies must not use automatic assignment'); }";
    if (source) return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
    if (specifier.startsWith("@/lib/")) return { url: new URL(`../lib/${specifier.slice(6)}.ts`, import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { createCompany, updateCompanyFields, bulkUpdateCompanies, assignPipelineOwner, scheduleCompanyFollowup } = await import("../app/crm-actions.ts");
const { listFlows, deleteFlow } = await import("../lib/data/flows.ts");
test.after(() => { hooks.deregister(); Reflect.deleteProperty(globalThis, key); });
test.beforeEach(() => { state.role = "admin"; state.rows = [{ id }]; state.error = null; state.failedTable = null; state.calls = []; state.paths = []; });

test("manual lead creation starts new-lead flows after saving the contact and pipeline", async () => {
  const data = new FormData();
  Object.entries({ name: "Example Buyer", website: "", country: "US", city: "", segment: "B2B", contactName: "Test Buyer", contactRole: "Buyer", contactEmail: "buyer@example.com" }).forEach(([key, value]) => data.set(key, value));
  assert.equal((await createCompany(undefined, data))?.success, "Example Buyer was added.");
  const enrollment = state.calls.findIndex((call) => call[0] === "new_lead");
  assert.ok(enrollment > state.calls.findIndex((call) => call[0] === "from" && call[1] === "pipeline"));
  assert.deepEqual(state.calls[enrollment], ["new_lead", id]);
  state.error = { message: "Save failed" };
  state.calls = [];
  assert.ok((await createCompany(undefined, data))?.error);
  assert.ok(!state.calls.some((call) => call[0] === "new_lead"));
});

test("manually created companies belong to their creator for every writable role", async () => {
  for (const role of ["admin", "operator", "bd_manager"]) {
    state.role = role;
    state.calls = [];
    const data = new FormData();
    Object.entries({ name: "X", contactEmail: " Buyer@Example.com ", ownerId: otherId }).forEach(([key, value]) => data.set(key, value));
    assert.ok((await createCompany(undefined, data))?.success);
    const companyWrite = state.calls.findIndex(call => call[0] === "from" && call[1] === "companies");
    assert.deepEqual(state.calls[companyWrite + 1], ["insert", { name: "X", website: null, domain: null, country: null, city: null, segment: null, source: "manual", status: "new" }]);
    const pipelineWrite = state.calls.findIndex(call => call[0] === "from" && call[1] === "pipeline");
    assert.deepEqual(state.calls[pipelineWrite + 1], ["insert", { company_id: id, owner_id: "actor" }]);
    const contactWrite = state.calls.findIndex(call => call[0] === "from" && call[1] === "contacts");
    assert.deepEqual(state.calls[contactWrite + 1], ["insert", { company_id: id, email: "buyer@example.com", name: null, role: null, verification_status: "unverified" }]);
    assert.ok(!state.calls.some(([method, table]) => method === "from" && ["company_profiles", "customer_billing_profiles"].includes(String(table))));
    assert.ok(!state.calls.some(call => call[0] === "rpc"));
  }
});

test("company creation requires a name and a valid email before writing any records", async () => {
  for (const fields of [{ name: "Imported lead" }, { contactEmail: "buyer@example.com" }, { name: "Imported lead", contactEmail: "invalid" }]) {
    const data = new FormData();
    Object.entries(fields).forEach(([key, value]) => data.set(key, value));
    assert.ok((await createCompany(undefined, data))?.error);
    assert.deepEqual(state.calls, []);
  }
});

test("company creation stores a standalone currency only when it differs from the default", async () => {
  const data = new FormData();
  data.set("name", "Example Buyer");
  data.set("contactEmail", "buyer@example.com");
  data.set("commerce.currency", "USD");
  assert.ok((await createCompany(undefined, data))?.success);
  assert.ok(!state.calls.some(([method, table]) => method === "from" && table === "customer_billing_profiles"));

  data.set("commerce.currency", "EUR");
  state.calls = [];
  assert.ok((await createCompany(undefined, data))?.success);
  const index = state.calls.findIndex(([method, table]) => method === "from" && table === "customer_billing_profiles");
  assert.deepEqual(state.calls[index + 1], ["insert", { company_id: id, profile: { currency: "EUR" }, updated_by: "actor" }]);

  data.set("commerce.currency", "USD");
  data.set("commerce.termsDays", "0");
  state.calls = [];
  assert.ok((await createCompany(undefined, data))?.success);
  const profileIndex = state.calls.findIndex(([method, table]) => method === "from" && table === "customer_billing_profiles");
  assert.deepEqual(state.calls[profileIndex + 1], ["insert", { company_id: id, profile: { currency: "USD", termsDays: 0 }, updated_by: "actor" }]);
});

test("manual company creation saves account, billing, shipping and follow-up details", async () => {
  const data = new FormData();
  const commerce = {
    phone: "+1 555 0100", email: "billing@example.com", address: "10 Main Street", taxId: "VAT-42",
    currency: "EUR", termsDays: 30, shippingRecipient: "Alex Morgan", shippingPhone: "+1 555 0101",
    shippingAddress: "20 Main Street", shippingNotes: "Weekday delivery",
  };
  const fields = {
    name: "Example Buyer", contactEmail: "buyer@example.com", summary: "  Buys filament  ", fitScore: "8",
    tags: " PLA, ， PETG 、 TPU ", nextFollowupAt: "2026-12-02T14:30:00+08:00",
    ...Object.fromEntries(Object.entries(commerce).map(([key, value]) => [`commerce.${key}`, String(value)])),
  };
  Object.entries(fields).forEach(([key, value]) => data.set(key, value));
  assert.ok((await createCompany(undefined, data))?.success);

  const writeIndex = (table: string) => state.calls.findIndex(([method, name]) => method === "from" && name === table);
  assert.ok(writeIndex("contacts") < writeIndex("pipeline"), "The follow-up task trigger needs the saved contact");
  assert.deepEqual(state.calls[writeIndex("pipeline") + 1], ["insert", { company_id: id, owner_id: "actor", next_followup_at: "2026-12-02T06:30:00.000Z" }]);
  assert.deepEqual(state.calls[writeIndex("company_profiles") + 1], ["insert", { company_id: id, summary: "Buys filament", fit_score: 8, interest_tags: ["PLA", "PETG", "TPU"] }]);
  assert.deepEqual(state.calls[writeIndex("customer_billing_profiles") + 1], ["insert", { company_id: id, profile: commerce, updated_by: "actor" }]);
  assert.ok(state.calls.some(([method, values]) => method === "insert" && (values as { type?: string })?.type === "followup_scheduled"));
  assert.ok(state.calls.findIndex(([method]) => method === "new_lead") > writeIndex("customer_billing_profiles"));
});

test("invalid optional company details never create a partial record", async () => {
  for (const [key, value, error] of [
    ["fitScore", "11", "Enter a fit score from 1 to 10."],
    ["nextFollowupAt", "2026-12-02T14:30", "Choose a valid follow-up date and time."],
    ["commerce.email", "invalid", "Enter a valid billing email address."],
    ["commerce.termsDays", "400", "Enter payment terms from 0 to 365 days."],
    ["commerce.currency", "NOT-A-CURRENCY", "Review the billing and shipping fields and try again."],
  ]) {
    const data = new FormData();
    data.set("name", "Example Buyer");
    data.set("contactEmail", "buyer@example.com");
    data.set(key, value);
    assert.deepEqual(await createCompany(undefined, data), { error });
    assert.deepEqual(state.calls, []);
  }
});

test("a related save failure cleans up the new company before running automations", async () => {
  const data = new FormData();
  data.set("name", "Example Buyer");
  data.set("contactEmail", "buyer@example.com");
  data.set("commerce.shippingAddress", "Warehouse");
  state.failedTable = "customer_billing_profiles";
  assert.equal((await createCompany(undefined, data))?.error, "The company details could not be saved. No partial record was kept.");
  assert.deepEqual(state.calls.slice(-3), [["from", "companies"], ["delete"], ["eq", "id", id]]);
  assert.ok(!state.calls.some(([method, table]) => method === "from" && table === "contacts"));
  assert.ok(!state.calls.some(([method]) => method === "new_lead" || method === "enroll"));
  assert.deepEqual(state.paths, []);
});

test("partial profile saves validate only requested fields", async () => {
  const examples = {
    name: "Customer", website: "example.invalid", country: "United States", city: "Tarrytown", segment: "Manufacturing",
    contactName: "Jimmy", contactRole: "Buyer", contactEmail: "buyer@example.invalid", summary: "Keep account notes", tags: "PLA, PETG", fitScore: 8,
    nextFollowupAt: "2026-10-29T09:00:00+08:00",
  };
  for (const [field, value] of Object.entries(examples)) {
    state.calls = [];
    assert.equal((await updateCompanyFields(id, { [field]: value }))?.success, "Incomplete customer was updated.");
    const args = state.calls.find((call) => call[0] === "rpc")?.[2] as { p_company_id: string; p_actor_id: string; p_changes: Record<string, unknown> };
    assert.equal(args.p_company_id, id); assert.equal(args.p_actor_id, "actor");
    assert.deepEqual(args.p_changes, { [field]: field === "website" ? "https://example.invalid/" : value });
    assert.ok(!state.calls.some((call) => call[0] === "from"));
  }
});

test("all shipping and billing fields save independently without filling missing company data", async () => {
  for (const [key, value] of Object.entries({ phone: "123", shippingRecipient: "Jimmy", shippingPhone: "456", shippingAddress: "1 Dixon Ln, Tarrytown, NY 10591, United States", shippingNotes: "Weekdays", address: "Office", taxId: "VAT-42", email: "billing@example.invalid", currency: "USD", termsDays: 30 })) {
    state.calls = [];
    assert.ok((await updateCompanyFields(id, { commerce: { [key]: value } }))?.success);
    const args = state.calls.find((call) => call[0] === "rpc")?.[2] as { p_changes: Record<string, unknown> };
    assert.deepEqual(args.p_changes, { commerce: { [key]: value } });
  }
});

test("partial profile failures do not report success, refresh pages or bypass roles", async () => {
  state.calls = [];
  assert.ok((await updateCompanyFields(id, { commerce: { email: "invalid" } }))?.error?.includes("commerce.email"));
  assert.ok((await updateCompanyFields(id, { owner_id: otherId }))?.error);
  assert.ok((await updateCompanyFields("invalid", { city: "Shanghai" }))?.error);
  assert.deepEqual(state.calls, []);
  state.error = { message: "Database unavailable" };
  assert.ok((await updateCompanyFields(id, { commerce: { shippingAddress: "Warehouse" } }))?.error);
  assert.deepEqual(state.paths, []);
  state.role = "viewer";
  await assert.rejects(updateCompanyFields(id, { city: "Shanghai" }), /Access denied/);
});

test("company deletion reports actual deleted rows and refreshes linked screens", async () => {
  assert.deepEqual(await bulkUpdateCompanies([id, otherId], "delete"), { success: "1 company deleted." });
  assert.ok(state.calls.some((call) => call[0] === "in" && call[1] === "id"));
  assert.ok(state.calls.some((call) => call[0] === "select" && call[1] === "id"));
  for (const path of ["/companies", "/invoices", `/companies/${id}`]) assert.ok(state.paths.includes(path));
});
test("missing records and database errors never produce delete success", async () => {
  state.rows = [];
  assert.ok((await bulkUpdateCompanies([id], "delete"))?.error);
  state.error = { message: "delete failed" };
  assert.ok((await bulkUpdateCompanies([id], "delete"))?.error);
  assert.deepEqual(state.paths, []);
});
test("company deletion validates IDs and enforces the existing administrator permission", async () => {
  assert.ok((await bulkUpdateCompanies(["invalid"], "delete"))?.error);
  assert.deepEqual(state.calls, []);
  for (const role of ["operator", "bd_manager", "viewer"]) {
    state.role = role;
    await assert.rejects(bulkUpdateCompanies([id], "delete"), /Access denied/);
  }
  assert.deepEqual(state.calls, []);
});
test("deleting the last flow leaves the list empty across repeated loads", async () => {
  state.role = "operator";
  await deleteFlow("actor", id);
  assert.ok(state.calls.some((call) => call[0] === "eq" && call[1] === "user_id" && call[2] === "actor"));
  state.rows = [];
  assert.deepEqual(await listFlows("actor"), []);
  assert.deepEqual(await listFlows("actor"), []);
});
test("flow deletion rejects missing flows and database failures", async () => {
  state.rows = [];
  await assert.rejects(deleteFlow("actor", id), /Workflow not found/);
  state.error = { message: "database unavailable" };
  await assert.rejects(deleteFlow("actor", id), /database unavailable/);
});

test("company assignment calls the atomic backend with the authenticated actor", async () => {
  assert.deepEqual(await assignPipelineOwner(id, otherId), { success: "Assigned to Manager." });
  assert.ok(state.calls.some((call) => call[0] === "rpc" && call[1] === "assign_company_owner" && JSON.stringify(call[2]) === JSON.stringify({ p_company_id: id, p_owner_id: otherId, p_actor_id: "actor" })));
  assert.ok(state.paths.includes(`/companies/${id}`));
  state.error = { message: "unavailable" };
  assert.ok((await assignPipelineOwner(id, null))?.error);
});

test("assignment denies non-admins and validates input before contacting the backend", async () => {
  assert.ok((await assignPipelineOwner("invalid", null))?.error);
  assert.deepEqual(state.calls, []);
  for (const role of ["operator", "bd_manager", "viewer"]) {
    state.role = role;
    await assert.rejects(assignPipelineOwner(id, null), /Access denied/);
  }
  assert.deepEqual(state.calls, []);
});

test("follow-up saves only the supplied instant without changing stage or owner", async () => {
  const dueAt = "2026-10-27T01:30:00.000Z";
  assert.deepEqual(await scheduleCompanyFollowup(id, dueAt), { success: "Follow-up scheduled." });
  assert.ok(state.calls.some((call) => call[0] === "upsert" && JSON.stringify(call[1]) === JSON.stringify({ company_id: id, next_followup_at: dueAt })));
  assert.ok(state.calls.some((call) => call[0] === "insert" && (call[1] as { type: string }).type === "followup_scheduled"));
  assert.ok(state.paths.includes(`/companies/${id}`));
  state.calls = [];
  assert.deepEqual(await scheduleCompanyFollowup(id, ""), { success: "Follow-up cancelled." });
  assert.ok(state.calls.some((call) => call[0] === "upsert" && (call[1] as { next_followup_at: string | null }).next_followup_at === null));
});

test("follow-up rejects timezone-less dates, read-only roles, missing companies and backend failures", async () => {
  assert.ok((await scheduleCompanyFollowup(id, "2026-10-27T09:30"))?.error);
  assert.deepEqual(state.calls, []);
  state.role = "viewer";
  await assert.rejects(scheduleCompanyFollowup(id, ""), /Access denied/);
  state.role = "admin";
  state.rows = [];
  assert.ok((await scheduleCompanyFollowup(id, ""))?.error);
  state.rows = [{ id }];
  state.error = { message: "database unavailable" };
  assert.ok((await scheduleCompanyFollowup(id, ""))?.error);
  assert.deepEqual(state.paths, []);
});
