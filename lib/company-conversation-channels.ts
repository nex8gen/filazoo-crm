import type { MessengerThread } from "./messenger.ts";

export type CompanyConversationChannel = MessengerThread["channel"] | "email" | "meta-lead" | "invoice";

export function emailConversationChannel(messages: readonly { threadId?: string | null }[]): "email" | "meta-lead" {
  return messages.some(message => message.threadId?.startsWith("meta-lead:")) ? "meta-lead" : "email";
}

export function messageConversationChannel(thread: Pick<MessengerThread, "channel" | "invoiceId">): MessengerThread["channel"] | "invoice" {
  return thread.channel === "web" && thread.invoiceId ? "invoice" : thread.channel;
}
