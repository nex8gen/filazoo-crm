import "server-only";
import { cookies } from "next/headers";
import { portalHash, portalToken } from "../customer-portal-crypto";
import { createSupabaseAdmin } from "../supabase/admin";
import { PortalError, portalLimit } from "./customer-portal";

const sessionLifetimeSeconds = 30 * 86400;
const validToken = /^[A-Za-z0-9_-]{43}$/;

type GuestMessage = { id: string; sender: "customer" | "staff"; body: string; created_at: string };
type GuestThread = { id: string; expires_at: string };

function cookieName(workspaceId: string) {
  return `filazoo_website_chat_${workspaceId}`;
}

async function findGuestThread(workspaceId: string, tokenHash: string) {
  const { data, error } = await createSupabaseAdmin().from("website_chat_threads")
    .select("id,expires_at").eq("workspace_id", workspaceId).eq("token_hash", tokenHash).maybeSingle<GuestThread>();
  if (error) throw error;
  return data;
}

async function readGuestMessages(workspaceId: string, threadId: string) {
  const { data, error } = await createSupabaseAdmin().from("website_chat_messages")
    .select("id,sender,body,created_at").eq("workspace_id", workspaceId).eq("thread_id", threadId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100).returns<GuestMessage[]>();
  if (error) throw error;
  return (data ?? []).reverse();
}

/** A cookie can exist before any message has been sent. The first send creates the thread. */
export async function readWebsiteGuestChat(workspaceId: string) {
  const jar = await cookies();
  const name = cookieName(workspaceId);
  const token = jar.get(name)?.value;
  if (token && validToken.test(token)) {
    const thread = await findGuestThread(workspaceId, portalHash(token));
    if (!thread) return [];
    if (Date.parse(thread.expires_at) > Date.now()) return readGuestMessages(workspaceId, thread.id);
  }

  jar.set(name, portalToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/customer/website-chat",
    maxAge: sessionLifetimeSeconds,
  });
  return [];
}

export async function sendWebsiteGuestMessage(workspaceId: string, id: string, body: string, address?: string) {
  const token = (await cookies()).get(cookieName(workspaceId))?.value;
  const sessionUnavailable = () => new PortalError("Refresh this chat to resume messaging.", 409);
  if (!token || !validToken.test(token)) throw sessionUnavailable();
  const tokenHash = portalHash(token);

  if (address) await portalLimit(`website-chat:visitor:${address}`, 60);
  const thread = await findGuestThread(workspaceId, tokenHash);
  if (thread && Date.parse(thread.expires_at) <= Date.now()) throw sessionUnavailable();
  if (!thread) await portalLimit("website-chat:new-conversations", 100);
  await portalLimit(`website-chat:session:${tokenHash}`, 30);

  const { data: threadId, error } = await createSupabaseAdmin().rpc("send_website_guest_message", {
    p_token_hash: tokenHash,
    p_id: id,
    p_body: body,
  }).returns<string | null>();
  if (error) throw error;
  if (!threadId) throw sessionUnavailable();
  return readGuestMessages(workspaceId, threadId);
}
