import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env, hasSupabaseAuthConfig, hasSupabaseConfig } from "./env.ts";
import { createSupabaseControl } from "./supabase/control.ts";
import { workspaceCookie, workspaceIdSchema, workspaceNameSchema } from "./workspaces.ts";
import { createClient } from "./supabase/server.ts";
import { isTransientAuthError } from "./supabase/auth-error.ts";
import { isAvatarPreset, type AvatarPreset } from "./profile-avatar.ts";
import { readUserPreferences, type UserPreferences } from "./user-preferences.ts";
import { readTableColumnPreferences, type TableColumnPreferences } from "./table-column-preferences.ts";

async function getRedirect() {
  const mod = await import("next/navigation");
  return mod.redirect;
}

async function getConnection() {
  const mod = await import("next/server");
  return mod.connection;
}

export type AuthViewer = { id: string; email: string | null; companyName?: string; avatarPath?: string; avatarPreset?: AvatarPreset; preferences?: UserPreferences; tableColumns?: TableColumnPreferences };
export type WorkspaceRole = "admin" | "operator" | "bd_manager" | "viewer";
export type WorkspaceViewer = AuthViewer & { role: WorkspaceRole; displayName: string | null; workspaceId: string; workspaceName: string; ownerId: string; subscriptionActive?: boolean };

type MemberRow = { role: string | null; display_name: string | null; activated_at: string | null; workspace_id: string | null; workspace_name: string | null; owner_id: string | null; subscription_active?: boolean };
type SessionRow = MemberRow & { id: string; email: string | null; user_metadata: Record<string, unknown> | null; mfa_required: boolean };
type AuthSnapshot = { viewer: AuthViewer; member: WorkspaceViewer | null; requiresMfa: boolean };
type VerifiedWorkspaceClaims = { userId: string; sessionId: string; hasSecondFactor: boolean };
const workspaceRoles = new Set<string>(["admin", "operator", "bd_manager", "viewer"]);
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export class WorkspaceSessionUnavailableError extends Error {}

function toViewer(user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null }): AuthViewer {
  const metadata = user.user_metadata;
  // Company metadata is a naming preference, never an authorization claim.
  const companyName = workspaceNameSchema.safeParse(metadata?.company_name);
  return {
    id: user.id,
    email: user.email ?? null,
    companyName: companyName.success ? companyName.data : undefined,
    preferences: readUserPreferences(metadata?.crm_preferences),
    tableColumns: readTableColumnPreferences(metadata),
    avatarPath: typeof metadata?.avatar_path === "string" ? metadata.avatar_path : undefined,
    avatarPreset: isAvatarPreset(metadata?.avatar_preset) ? metadata.avatar_preset : "male",
  };
}

function toMember(viewer: AuthViewer, row: MemberRow | null): WorkspaceViewer | null {
  if (!row?.activated_at || !row.role || !workspaceRoles.has(row.role) || !row.workspace_id || !row.owner_id) return null;
  return { ...viewer, role: row.role as WorkspaceRole, displayName: row.display_name, workspaceId: row.workspace_id, workspaceName: row.workspace_name || "Workspace", ownerId: row.owner_id, subscriptionActive: row.subscription_active === true };
}

export async function verifyWorkspaceSessionClaims(auth: SupabaseClient["auth"], jwt?: string): Promise<VerifiedWorkspaceClaims | null> {
  // The SDK verifies signature and expiry using cached public signing keys.
  // Never trust decoded cookies, JWT user_metadata, or client-provided roles.
  const { data, error } = await auth.getClaims(jwt);
  if (isTransientAuthError(error)) throw new WorkspaceSessionUnavailableError("Unable to verify your workspace session. Please retry.", { cause: error });
  const claims = data?.claims;
  if (error || !claims || !uuid.test(claims.sub) || typeof claims.session_id !== "string" || !uuid.test(claims.session_id)) return null;
  const audience = Array.isArray(claims.aud) ? claims.aud[0] : claims.aud;
  if (audience !== "authenticated" || claims.role !== "authenticated" || claims.iss !== `${env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "")}/auth/v1`) return null;
  return { userId: claims.sub, sessionId: claims.session_id, hasSecondFactor: claims.aal === "aal2" };
}

export async function readVerifiedWorkspaceSession(claims: VerifiedWorkspaceClaims, workspaceId: string | null): Promise<AuthSnapshot | null> {
  // One fresh database snapshot checks session ownership/revocation, banned or
  // deleted users, profile metadata, and current membership. It is never put in
  // a shared cache; React.cache only deduplicates a single Server Component render.
  const result = await createSupabaseControl().rpc("read_secure_workspace_session", {
    p_user_id: claims.userId, p_session_id: claims.sessionId, p_workspace_id: workspaceId,
  }).maybeSingle();
  if (result.error) {
    const message = `Workspace session lookup failed: ${result.error.message}`;
    // PostgREST reports network and body-read errors with status 0.
    if (result.status === 0 || isTransientAuthError({ status: result.status })) {
      throw new WorkspaceSessionUnavailableError(message, { cause: result.error });
    }
    throw new Error(message);
  }
  const row = result.data as SessionRow | null;
  if (!row || row.id !== claims.userId) return null;
  if (typeof row.mfa_required !== "boolean") throw new Error("Workspace session lookup failed: security state is missing.");
  const viewer = toViewer(row);
  return { viewer, member: toMember(viewer, row), requiresMfa: row.mfa_required && !claims.hasSecondFactor };
}

// Only server code that has verified the bearer session, membership, MFA and
// subscription may bind a member here. Workspace-only job contexts grant no identity.
const verifiedMember = new AsyncLocalStorage<WorkspaceViewer>();
export function withVerifiedMobileMember<T>(member: WorkspaceViewer, read: () => T): T {
  return verifiedMember.run(member, read);
}

function getAuthSnapshot(): Promise<AuthSnapshot | null> {
  const member = verifiedMember.getStore();
  return member ? Promise.resolve({ member, viewer: member, requiresMfa: false }) : getCookieAuthSnapshot();
}

const getCookieAuthSnapshot = cache(async (): Promise<AuthSnapshot | null> => {
  if (!hasSupabaseAuthConfig()) return null;
  // Supabase validates JWT expiry against the current time. Explicitly defer
  // that work to the incoming request when Cache Components prerenders a shell.
  const connection = await getConnection();
  if (connection) await connection();
  const supabase = await createClient();
  assertWorkspaceConfig();
  const claims = await verifyWorkspaceSessionClaims(supabase.auth);
  if (!claims) return null;
  const { cookies } = await import("next/headers");
  const selected = workspaceIdSchema.safeParse((await cookies()).get(workspaceCookie)?.value);
  return readVerifiedWorkspaceSession(claims, selected.success ? selected.data : null);
});

export async function isMfaPending() { return (await getAuthSnapshot())?.requiresMfa === true; }
export async function getViewer(): Promise<AuthViewer | null> {
  const snapshot = await getAuthSnapshot();
  return snapshot && !snapshot.requiresMfa ? snapshot.viewer : null;
}

export async function requireViewer(): Promise<AuthViewer> {
  const snapshot = await getAuthSnapshot();
  if (snapshot?.requiresMfa) (await getRedirect())("/auth/mfa");
  if (!snapshot) {
    const redirect = await getRedirect();
    redirect("/login");
    throw new Error("Authentication required.");
  }
  return snapshot.viewer;
}

function assertWorkspaceConfig() {
  if (!hasSupabaseConfig()) {
    throw new Error("Supabase server authentication is not configured. Set SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY.");
  }
}

export async function getWorkspaceViewer(): Promise<WorkspaceViewer | null> {
  const snapshot = await getAuthSnapshot();
  if (!snapshot) return null;
  assertWorkspaceConfig();
  return snapshot.requiresMfa ? null : snapshot.member;
}

export async function requireWorkspaceMember(allowedRoles?: readonly WorkspaceRole[]): Promise<WorkspaceViewer> {
  const snapshot = await getAuthSnapshot();
  if (snapshot?.requiresMfa) (await getRedirect())("/auth/mfa");
  if (!snapshot) {
    const redirect = await getRedirect();
    redirect("/login");
    throw new Error("Authentication required.");
  }
  assertWorkspaceConfig();
  const member = snapshot.member;
  if (!member) {
    const redirect = await getRedirect();
    redirect("/subscribe");
    throw new Error("Access denied.");
  }
  if (allowedRoles && !allowedRoles.includes(member.role)) {
    const redirect = await getRedirect();
    redirect("/access-denied");
    throw new Error("Access denied.");
  }
  if (!member.subscriptionActive) {
    const redirect = await getRedirect();
    redirect(`/subscribe?workspace=${member.workspaceId}`);
    throw new Error("An active subscription is required.");
  }
  return member;
}
