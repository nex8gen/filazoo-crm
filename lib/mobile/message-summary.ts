type Conversation = { updatedAt: string; messages: readonly { direction: "inbound" | "outbound"; status: string }[] };

export function mobileMessageStatus(thread: Conversation, resolvedThrough?: string | null) {
  const resolved = Boolean(resolvedThrough && Date.parse(resolvedThrough) >= Date.parse(thread.updatedAt));
  const lastReply = thread.messages.findLastIndex(message => message.direction === "outbound" && message.status !== "failed");
  const unread = !resolved && thread.messages.slice(lastReply + 1).some(message => message.direction === "inbound");
  return { resolved, unread };
}
