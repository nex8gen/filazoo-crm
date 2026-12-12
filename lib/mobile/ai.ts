import { z } from "zod";
import { aiLanguageSchema } from "../ai/language.ts";
import { ChatBodyTooLargeError, readChatRequestBody } from "../ai/image-input.ts";
import { withVerifiedMobileMember, type WorkspaceViewer } from "../auth.ts";
import { mobileJson } from "./auth.ts";

const mobileChat = z.strictObject({
  language: aiLanguageSchema,
  webSearch: z.boolean().default(false),
  // The shared assistant validates the contents, byte limits and alternation.
  messages: z.array(z.unknown()).min(1).max(15),
});

const researchSource = z.object({ id: z.string(), label: z.string(), url: z.string(), recordedAt: z.string() });
const chatReply = z.object({
  output: z.string(),
  research: z.object({ sources: z.array(researchSource) }).nullish(),
});

type Post = (request: Request) => Promise<Response>;

/** Invoke the same first-party handler without an HTTP round trip. No client
 * cookies, authorization headers, background-work preferences or CRM page
 * context are forwarded. The caller supplies a member from withMobileWorkspace. */
function invoke(request: Request, member: WorkspaceViewer, post: Post, body: string) {
  const headers = new Headers({ origin: new URL(request.url).origin, "Content-Type": "application/json" });
  // Build from the URL rather than cloning the incoming NextRequest: Turbopack's
  // Request class can differ from the launcher's, which breaks private-field access.
  const internal = new Request(request.url, { method: "POST", headers, body });
  return withVerifiedMobileMember(member, () => post(internal));
}

function privateResponse(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Authorization, X-Workspace-Id");
  return new Response(response.body, { status: response.status, headers });
}

export async function mobileChatResponse(request: Request, member: WorkspaceViewer, post: Post) {
  let body: unknown;
  try { body = await readChatRequestBody(request); }
  catch (error) {
    const tooLarge = error instanceof ChatBodyTooLargeError;
    return mobileJson({ error: tooLarge ? error.message : "Unable to read the message.", code: tooLarge ? "context_limit" : "invalid_input" }, tooLarge ? 413 : 400);
  }
  const parsed = mobileChat.safeParse(body);
  if (!parsed.success) return mobileJson({ error: "Check the message and try again.", code: "invalid_input" }, 400);
  const { messages, ...options } = parsed.data;
  const input = {
    ...options, mode: "analyze", approvalMode: "ask", pathname: "/", pageLabel: "CRM workspace", pageText: "",
    // Stateless client history cannot prove a non-admin's previous customer
    // assignments are still valid. Re-run the current question against live records.
    messages: member.role === "admin" ? messages : messages.slice(-1),
  };
  const response = await invoke(request, member, post, JSON.stringify(input));
  if (!response.ok) return privateResponse(response);
  const reply = chatReply.safeParse(await response.json());
  if (!reply.success) return mobileJson({ error: "The assistant returned an incomplete answer.", code: "incomplete_output" }, 502);
  return mobileJson(reply.data);
}

export async function mobileImageResponse(request: Request, member: WorkspaceViewer, post: Post) {
  let body: unknown;
  try { body = await readChatRequestBody(request); }
  catch (error) {
    const tooLarge = error instanceof ChatBodyTooLargeError;
    return mobileJson({ error: tooLarge ? error.message : "Unable to read the request.", code: tooLarge ? "context_limit" : "invalid_input" }, tooLarge ? 413 : 400);
  }
  return privateResponse(await invoke(request, member, post, JSON.stringify(body ?? {})));
}
