import Image from "next/image";
import { ClipboardList, Globe2, Mail, MessagesSquare, ReceiptText } from "lucide-react";
import type { CompanyConversationChannel } from "@/lib/company-conversation-channels";

export const companyChannelLabels = {
  all: "All channels",
  email: "Email",
  web: "Website",
  invoice: "Invoice chat",
  whatsapp: "WhatsApp",
  facebook: "Facebook",
  instagram: "Instagram",
  "meta-lead": "Meta forms",
} as const satisfies Record<CompanyConversationChannel | "all", string>;

export function CompanyChannelIcon({ channel, className }: { channel: CompanyConversationChannel | "all"; className?: string }) {
  if (channel === "whatsapp" || channel === "facebook" || channel === "instagram") {
    return <Image src={`/app-logos/${channel}.svg`} alt="" width={16} height={16} className={className} />;
  }
  const Icon = { all: MessagesSquare, email: Mail, web: Globe2, invoice: ReceiptText, "meta-lead": ClipboardList }[channel];
  return <Icon className={className} aria-hidden="true" />;
}
