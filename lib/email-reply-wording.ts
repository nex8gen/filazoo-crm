export const customerReplyWordingInstruction = "Keep the subject and email focused on what the customer needs. Describe their request in plain language. Never mention lead sources, intake form names, CRM tags, webhooks, or campaign labels. Say 'Thanks for getting in touch about your filament assortment' when appropriate. Refer to Shopify or another platform only when the customer asks about an order, store, integration, or other matter involving that platform.";

const sourceStart = String.raw`\b(?:Shopify|Meta|Facebook|Instagram)[\s-]+(?:(?:B2B|wholesale|online)[\s-]+)?`;
const intakeLabel = String.raw`${sourceStart}(?:(?:enquiry|inquiry)(?:[\s-]+forms?)?|lead(?:[\s-]+(?:forms?|ads?))?(?![\s-]+times?\b))\b`;
const sourceLabel = String.raw`(?:${intakeLabel}|${sourceStart}(?:contact[\s-]+)?forms?(?:[\s-]+submissions?)?\b)`;
const syntheticNotice = /^(?:A customer submitted (?:the Shopify B2B enquiry form|a Meta lead form)\.|A new Shopify B2B lead was added\.)(?:\s|$)*/i;
const tagLine = /^Shopify tags:[^\r\n]*(?:\r?\n|$)/gim;
const sourceSubject = new RegExp(`^(\\s*(?:(?:re|fw|fwd)\\s*:\\s*)*)${intakeLabel}(?=\\s+from\\b|\\s*[-–—:|]|\\s*$)(?:\\s+from\\b[^\\r\\n]*)?`, "i");
const acknowledgement = new RegExp(`\\b(Thank you|Thanks) for (?:submitting|completing|filling (?:out|in)|sending(?: in)?) (?:our |the |your |a )?${sourceLabel}`, "gi");
const channel = new RegExp(`\\s+(?:via|through|using)\\s+(?:(?:our|the|your|a)\\s+)?${sourceLabel}`, "gi");
const platformAcknowledgement = /\b((?:Thank you|Thanks) for (?:reaching out|getting in touch|contacting us))\s+(?:via|through|on)\s+(?:Shopify|Meta|Facebook|Instagram)(?=\s*[.!?,]|\s*$)/gi;
const sourceParenthetical = new RegExp(`[^\\S\\r\\n]*\\(${sourceLabel}\\)`, "gi");
const namedSource = new RegExp(intakeLabel, "gi");

/** The inbox keeps its source labels; only outgoing subjects use this wording. */
export function customerReplySubject(subject: string) {
  return subject.replace(sourceSubject, "$1Filament inquiry");
}

/** Remove generated intake boilerplate from writing evidence, preserving the buyer's submitted text. */
export function customerReplyContextMessage<T extends { subject?: string | null; body: string }>(message: T): T {
  const subject = message.subject ? customerReplySubject(message.subject) : message.subject;
  if (subject === message.subject && !syntheticNotice.test(message.body)) return message;
  const body = message.body.replace(syntheticNotice, "").replace(tagLine, "").trim();
  return { ...message, subject, body };
}

export function customerReplyBody(body: string) {
  return body.replace(syntheticNotice, "").replace(tagLine, "")
    .replace(acknowledgement, "$1 for getting in touch")
    .replace(platformAcknowledgement, "$1")
    .replace(channel, "")
    .replace(sourceParenthetical, "")
    .replace(namedSource, "inquiry").trim();
}
