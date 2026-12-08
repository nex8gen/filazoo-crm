import "server-only";
import { cookies } from "next/headers";
import { hashPortalPassword, portalHash, portalToken, verifyPortalPassword } from "../customer-portal-crypto";
import { createSupabaseAdmin } from "../supabase/admin";
import { withWorkspaceContext } from "../workspace-context";
import { workspaceIdSchema } from "../workspaces";
import { PortalError } from "./customer-portal";

type WebsiteCustomerAccount = { id: string; email: string };
type WebsiteCustomerSession = WebsiteCustomerAccount & { sessionHash: string };

const sessionLifetimeSeconds = 7 * 86400;
const validToken = /^[A-Za-z0-9_-]{43}$/;
// Both an unknown account and an incorrect password incur the same password check.
const unavailablePasswordHash = `scrypt-v1:${"0".repeat(32)}:${"0".repeat(128)}`;

function sessionCookie(workspaceId: string) {
  return `filazoo_website_session_${workspaceId.toLowerCase()}`;
}

function sessionHash(token?: string) {
  return token && validToken.test(token) ? portalHash(token) : null;
}

export async function readWebsiteCustomerSession(workspaceId: string): Promise<WebsiteCustomerSession | null> {
  const tenant = workspaceIdSchema.safeParse(workspaceId);
  if (!tenant.success) return null;
  const hash = sessionHash((await cookies()).get(sessionCookie(tenant.data))?.value);
  if (!hash) return null;

  return withWorkspaceContext(tenant.data, async () => {
    const { data, error } = await createSupabaseAdmin().from("website_customer_sessions")
      .select("account:website_customer_accounts!inner(id,email)")
      .eq("workspace_id", tenant.data).eq("token_hash", hash).gt("expires_at", new Date().toISOString())
      .maybeSingle<{ account: WebsiteCustomerAccount }>();
    if (error) throw error;
    return data ? { ...data.account, sessionHash: hash } : null;
  });
}

export async function readWebsiteCustomerAccount(workspaceId: string): Promise<WebsiteCustomerAccount | null> {
  const session = await readWebsiteCustomerSession(workspaceId);
  return session ? { id: session.id, email: session.email } : null;
}

/** The route has already checked that the host serves this workspace's published website. */
export async function openWebsiteCustomerSession(workspaceId: string, action: "sign-in" | "sign-up", email: string, password: string) {
  const db = createSupabaseAdmin();
  const jar = await cookies();
  const name = sessionCookie(workspaceId);
  const previousHash = sessionHash(jar.get(name)?.value);
  const token = portalToken();
  const tokenHash = portalHash(token);

  if (action === "sign-up") {
    const { data, error } = await db.rpc("register_website_customer", {
      p_email: email, p_password_hash: await hashPortalPassword(password), p_token_hash: tokenHash,
    });
    if (error) throw error;
    if (data !== true) throw new PortalError("An account already uses this email. Sign in to continue.", 409);
  } else {
    const { data: account, error } = await db.from("website_customer_accounts").select("id,password_hash")
      .eq("workspace_id", workspaceId).eq("email", email).maybeSingle();
    if (error) throw error;
    const accepted = await verifyPortalPassword(password, account?.password_hash ?? unavailablePasswordHash);
    if (!accepted || !account) throw new PortalError("Incorrect email or password.", 401);

    const session = await db.from("website_customer_sessions").insert({ workspace_id: workspaceId, account_id: account.id, token_hash: tokenHash });
    if (session.error) throw session.error;
  }

  // Rotate the browser's previous session and prune expired sessions in this workspace.
  const expired = `expires_at.lt.${new Date().toISOString()}`;
  const filter = previousHash ? `${expired},token_hash.eq.${previousHash}` : expired;
  const removed = await db.from("website_customer_sessions").delete().eq("workspace_id", workspaceId).or(filter);
  if (removed.error) throw removed.error;

  jar.set(name, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionLifetimeSeconds,
  });
}

/** Invalidate the server session as well as clearing the browser cookie. */
export async function closeWebsiteCustomerSession(workspaceId: string) {
  const jar = await cookies();
  const name = sessionCookie(workspaceId);
  const hash = sessionHash(jar.get(name)?.value);
  if (hash) {
    const { error } = await createSupabaseAdmin().from("website_customer_sessions").delete()
      .eq("workspace_id", workspaceId).eq("token_hash", hash);
    if (error) throw error;
  }
  jar.delete(name);
}
