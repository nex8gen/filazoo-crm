import { createClient } from "@supabase/supabase-js";
import { readVerifiedWorkspaceSession, verifyWorkspaceSessionClaims, type WorkspaceRole, type WorkspaceViewer } from "../auth.ts";
import { resolveProfileAvatar } from "../data/member-avatars.ts";
import { env, hasSupabaseConfig } from "../env.ts";
import { authFetch } from "../supabase/auth-fetch.ts";
import { createSupabaseControl } from "../supabase/control.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";
import { workspaceSessionUnavailableResponse } from "../workspace-session-response.ts";
import { workspaceIdSchema, workspaceRoleSchema } from "../workspaces.ts";

const workspaceHeader = "X-Workspace-Id";

export function mobileJson(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: `Authorization, ${workspaceHeader}` },
  });
}

function authError(code: string, error: string, status: number) {
  return mobileJson({ error, code }, status);
}

function sessionUnavailable() {
  const response = workspaceSessionUnavailableResponse();
  response.headers.set("Vary", `Authorization, ${workspaceHeader}`);
  return response;
}

async function authenticate(request: Request, workspaceRequired = false) {
  const authorization = request.headers.get("Authorization");
  const token = authorization?.length && authorization.length <= 16_384
    ? /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization)?.[1]
    : undefined;
  if (!token) return authError("UNAUTHENTICATED", "Sign in to Filazoo to continue.", 401);

  const header = request.headers.get(workspaceHeader);
  const selected = workspaceIdSchema.safeParse(header?.toLowerCase());
  if (!selected.success && (header !== null || workspaceRequired)) {
    return authError("WORKSPACE_REQUIRED", "Select a workspace to continue.", 400);
  }
  const workspaceId = selected.success ? selected.data : null;

  try {
    if (!hasSupabaseConfig() || !env.NEXT_PUBLIC_SUPABASE_URL || !env.supabasePublishableKey) return sessionUnavailable();
    const { auth } = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.supabasePublishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: authFetch() },
    });
    const claims = await verifyWorkspaceSessionClaims(auth, token);
    const snapshot = claims && await readVerifiedWorkspaceSession(claims, workspaceId);
    if (!snapshot) return authError("UNAUTHENTICATED", "Your session has expired. Sign in again to continue.", 401);
    if (snapshot.requiresMfa) return authError("MFA_REQUIRED", "Complete two-step verification to continue.", 403);
    if (workspaceId && snapshot.member?.workspaceId !== workspaceId) {
      return authError("WORKSPACE_ACCESS_DENIED", "You no longer have access to this workspace.", 403);
    }
    return snapshot;
  } catch {
    return sessionUnavailable();
  }
}

export async function readMobileSession(request: Request) {
  const snapshot = await authenticate(request);
  if (snapshot instanceof Response) return snapshot;
  const { viewer, member } = snapshot;
  const control = createSupabaseControl();
  const { data, error } = await control.from("workspace_members")
    .select("role,workspaces!inner(id,name)").eq("user_id", viewer.id).not("activated_at", "is", null)
    .order("created_at").order("workspace_id");
  if (error) return sessionUnavailable();

  const workspaces = (data ?? []).flatMap((row) => {
    const workspace = Array.isArray(row.workspaces) ? row.workspaces[0] : row.workspaces;
    const role = workspaceRoleSchema.safeParse(row.role);
    return workspace && role.success ? [{ id: workspace.id, name: workspace.name, role: role.data }] : [];
  });
  return mobileJson({
    user: {
      id: viewer.id, email: viewer.email, displayName: member?.displayName ?? null,
      avatarPreset: member?.avatarPreset,
      avatarUrl: member ? await resolveProfileAvatar(control, viewer.id, viewer.avatarPath, viewer.avatarPreset) : undefined,
    },
    workspace: member && { id: member.workspaceId, name: member.workspaceName, role: member.role, subscriptionActive: member.subscriptionActive === true },
    workspaces,
  });
}

export async function withMobileWorkspace(
  request: Request,
  handle: (viewer: WorkspaceViewer) => Response | Promise<Response>,
  allowedRoles?: readonly WorkspaceRole[],
) {
  const snapshot = await authenticate(request, true);
  if (snapshot instanceof Response) return snapshot;
  const { member } = snapshot;
  if (!member || (allowedRoles && !allowedRoles.includes(member.role))) {
    return authError("WORKSPACE_ACCESS_DENIED", "Your workspace role cannot perform this action.", 403);
  }
  if (!member.subscriptionActive) return authError("SUBSCRIPTION_REQUIRED", "An active workspace subscription is required.", 403);
  return withWorkspaceViewer(member, () => handle(member));
}
