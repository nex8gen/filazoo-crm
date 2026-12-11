import { fetchRead } from "./read-fetch.ts";
import { fetchTableWrite } from "./write-fetch.ts";

type Scope = { workspaceId: string; userId?: string };

async function retryInboxResponse(response: Response) {
  if (!response.headers.get("content-type")?.includes("json")) return true;
  // PostgreSQL already spent the statement budget. Leave the next attempt to
  // the app's backoff instead of immediately repeating a saturated query.
  const failure: unknown = await response.clone().json().catch(() => null);
  return !(failure && typeof failure === "object" && "code" in failure && failure.code === "57014");
}

/** Database RLS enforces the header; this also adapts legacy upsert conflict targets. */
export function workspaceFetch(resolve: () => Promise<Scope | null>, fetcher: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!url.pathname.startsWith("/rest/v1/")) return fetcher(input, init);
    const scope = await resolve();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.delete("x-crm-control");
    headers.delete("x-crm-workspace-id");
    headers.delete("x-crm-user-id");
    if (scope && scope.workspaceId !== "legacy") {
      headers.set("x-crm-workspace-id", scope.workspaceId);
      if (scope.userId) headers.set("x-crm-user-id", scope.userId);
    }
    const conflict = url.searchParams.get("on_conflict");
    if (scope?.workspaceId !== "legacy" && scope && conflict && !conflict.split(",").includes("workspace_id")) url.searchParams.set("on_conflict", `workspace_id,${conflict}`);
    const options = { ...init, headers, cache: "no-store" as const };
    // Signed webhooks have no viewer. They remain in the original workspace,
    // but must use its composite keys after the database rollout. Only retry a
    // rejected conflict target: PostgreSQL has not executed that failed write.
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (["GET", "HEAD"].includes(method.toUpperCase())) {
      return fetchRead(input instanceof Request ? new Request(url, input) : url, options, fetcher);
    }
    // The stable inbox reader accepts JSON folder descriptors through a POST.
    // Its serialized arguments can be replayed after a dropped response.
    if (method.toUpperCase() === "POST" && ["/rest/v1/rpc/crm_mobile_email_page", "/rest/v1/rpc/crm_email_list_page"].includes(url.pathname) && typeof init?.body === "string") {
      return fetchRead(url, { ...options, method, signal: options.signal ?? (input instanceof Request ? input.signal : undefined) }, fetcher,
        { attemptTimeout: 30_000, retryResponse: retryInboxResponse });
    }
    const legacyConflict = (!scope || scope.workspaceId === "legacy") && method.toUpperCase() === "POST"
      && conflict && !conflict.split(",").includes("workspace_id");
    const retryInput = legacyConflict && input instanceof Request ? input.clone() : input;
    const response = await fetchTableWrite(input instanceof Request ? new Request(url, input) : url, options, fetcher);
    if (!legacyConflict || response.status !== 400) return response;
    const error: unknown = await response.clone().json().catch(() => null);
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== "42P10") return response;
    url.searchParams.set("on_conflict", `workspace_id,${conflict}`);
    await response.body?.cancel().catch(() => {});
    return fetchTableWrite(retryInput instanceof Request ? new Request(url, retryInput) : url, options, fetcher);
  };
}
