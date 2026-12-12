import { MessengerInbox } from "@/components/messenger-inbox";
import { z } from "zod";
import { getCompanyMessages } from "@/lib/data/company-messages";
import { getMessengerInboxData } from "@/lib/data/messenger";

export const metadata = {
  title: "Unified Messenger Inbox",
  description: "Manage social conversations, CRM operators, translation, and AI-assisted replies in one inbox.",
};

export default async function MessengerPage({ searchParams }: PageProps<"/messenger">) {
  const query = await searchParams;
  const company = z.uuid().safeParse(query.companyId);
  const thread = z.string().min(1).max(300).safeParse(query.thread);
  const linked = company.success && thread.success;
  const [data, target] = await Promise.all([
    getMessengerInboxData(),
    linked ? getCompanyMessages(company.data).then(threads =>
      threads.find(item => item.channel !== "web" && item.id === thread.data),
    ).catch(() => undefined) : undefined,
  ]);
  const inbox = target && !data.threads.some(item => item.id === target.id)
    ? { ...data, threads: [{ ...target, companyId: undefined }, ...data.threads] }
    : data;
  return <MessengerInbox key={target?.id ?? (linked ? "unavailable" : undefined)} data={inbox} initialThreadId={target?.id} linkedThreadUnavailable={linked && !target} />;
}
