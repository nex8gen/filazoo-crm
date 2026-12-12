"use client";

import { useLanguage } from "@/components/language-provider";
import type { AppLanguage } from "@/lib/i18n";
import { CustomerTagBadges } from "@/components/customer-tag-badges";
import { EmailFollowupBadge } from "@/components/email-followup-badge";
import { EmailSenderAvatar } from "@/components/email-sender-avatar";
import { CompanyChannelIcon, companyChannelLabels } from "@/components/company-conversation-channels";
import { emailConversationChannel, messageConversationChannel } from "@/lib/company-conversation-channels";
import { conversationCustomerTag, type CustomerTag } from "@/lib/customer-tags";
import { Fragment } from "react";
import { Inbox, Paperclip, Reply, Star, type LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/data-state";
import type { EmailWorkspaceItem } from "./email-inbox";
import type { FollowupActionRecord } from "@/lib/email-followup-filters";
import type { MessengerThread } from "@/lib/messenger";

type Conversation = { id: string; messages: EmailWorkspaceItem[]; latest: EmailWorkspaceItem };
export type MessageListThread = { id: string; thread: MessengerThread; unread: boolean };

function conversationTimestamp(item: Conversation | MessageListThread) {
  return "latest" in item ? item.latest.timestamp : item.thread.updatedAt;
}

function dateGroup(value: string, language: AppLanguage) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Earlier";
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(language, { month: "long", day: "numeric", year: "numeric" });
}

export function EmailMessageList({ conversations, categories = {}, followups, compact, simple = false, emptyIcon = Inbox, unavailable = false, activeId, checked, readMessages, starred, onCheck, onOpen, onOpenThread, onStar }: {
  conversations: Array<Conversation | MessageListThread>;
  categories?: Record<string, CustomerTag>;
  followups?: Map<string, FollowupActionRecord[]>;
  compact: boolean;
  simple?: boolean;
  emptyIcon?: LucideIcon;
  unavailable?: boolean;
  activeId?: string;
  checked: Set<string>;
  readMessages: Set<string>;
  starred: Set<string>;
  onCheck: (id: string) => void;
  onOpen: (item: Conversation) => void;
  onOpenThread?: (thread: MessengerThread) => void;
  onStar: (id: string) => void;
}) {
  const { language } = useLanguage();
  const showFollowupBadges = !simple && followups !== undefined;
  if (!conversations.length && unavailable) return <EmptyState className="mail-empty-state m-5" icon={emptyIcon} title="Mailbox temporarily unavailable" description="Your emails could not be loaded. We will retry automatically; you can also use Refresh inbox." />;
  if (!conversations.length) return <EmptyState className="mail-empty-state m-5" icon={emptyIcon} title="No conversations match this view" description={simple ? "Try another channel or clear your search." : "Try another folder or clear your filters."} />;
  return <div className={compact ? "mail-rows mail-rows-compact" : "mail-rows"} data-followup-badges={showFollowupBadges}>
    {conversations.map((item, index) => {
      const mail = "latest" in item ? item : undefined;
      const email = mail?.latest;
      const thread = "thread" in item ? item.thread : undefined;
      const senderName = email?.contactName || email?.contact || thread?.customer;
      const channel = thread ? messageConversationChannel(thread) : simple && mail ? emailConversationChannel(mail.messages) : undefined;
      const channelName = channel ? companyChannelLabels[channel] : undefined;
      const subject = email?.subject || thread?.contextLabel || (thread ? channelName : "(No subject)");
      const preview = email?.preview || thread?.lastMessage?.replace(/\s+/g, " ").trim();
      const tag = mail ? conversationCustomerTag(mail.messages, categories) : undefined;
      const unread = "thread" in item ? item.unread : item.messages.some((message) => message.direction === "inbound" && !readMessages.has(message.id));
      const timestamp = conversationTimestamp(item);
      const group = dateGroup(timestamp, language);
      const date = new Date(timestamp);
      const time = Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      return <Fragment key={item.id}>
        {index === 0 || dateGroup(conversationTimestamp(conversations[index - 1]), language) !== group ? <h3 className="mail-date-group">{group}</h3> : null}
        <div className="mail-row" data-active={activeId === item.id} data-unread={unread}>
          {!simple && email ? <input type="checkbox" aria-label={`Select ${email.subject}`} checked={checked.has(item.id)} onChange={() => onCheck(item.id)} /> : null}
          <button type="button" className="mail-row-open" onClick={() => { if ("thread" in item) onOpenThread?.(item.thread); else onOpen(item); }} aria-label={channelName ? `Open ${channelName} conversation: ${subject}` : `Open ${email?.subject}`}>
            <span className="mail-unread-dot" aria-label={unread ? "Unread" : undefined} />
            <span data-no-translate className="mail-sender">
              {channel ? <span title={channelName} className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><CompanyChannelIcon channel={channel} className="size-3.5" /></span> : null}
              {email && senderName ? <EmailSenderAvatar companyId={email.companyId} email={email.direction === "inbound" ? email.from || email.contact : email.contact} name={senderName} /> : null}
              <span className="min-w-0 truncate">{senderName}{mail && mail.messages.length > 1 ? <span className="ml-1 text-muted-foreground">({mail.messages.length})</span> : null}{email?.contactName && email.contactName !== email.contact ? <span className="mail-sender-address ml-2 border-l pl-2 font-normal text-muted-foreground">{email.contact}</span> : null}</span>
            </span>
            <span className="mail-summary"><span data-no-translate className="mail-subject">{subject}</span><span data-no-translate className="mail-preview">{preview ? ` — ${preview}` : ""}</span><CustomerTagBadges tags={tag ? [tag] : []} className="mt-1" /></span>
            {showFollowupBadges ? <EmailFollowupBadge actions={followups?.get(item.id) || []} language={language} /> : null}
            <span className="mail-indicators">{email?.attachments?.length ? <Paperclip className="size-3.5" /> : null}{(mail?.messages ?? thread?.messages)?.some((message) => message.direction === "outbound") ? <Reply className="size-3.5 text-emerald-600" /> : null}</span>
            <time dateTime={timestamp} title={date.toLocaleString()}>{time}</time>
          </button>
          {!simple && email ? <button type="button" className={`mail-star ${starred.has(email.id) ? "text-amber-500" : "text-muted-foreground"}`} aria-label={`${starred.has(email.id) ? "Unstar" : "Star"} ${email.subject}`} onClick={() => onStar(email.id)}><Star className="size-3.5" fill={starred.has(email.id) ? "currentColor" : "none"} /></button> : null}
        </div>
      </Fragment>;
    })}
  </div>;
}
