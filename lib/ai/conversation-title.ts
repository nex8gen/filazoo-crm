import type { AppLanguage } from "../app-language.ts";
import { workflowAnalyticsPrompts } from "../flow-analytics-prompts.ts";
import { homePrompts, ownerHomePrompts } from "../home-prompts.ts";
import { translateUiText } from "../i18n.ts";
import { getPageAiPrompts } from "../page-ai-prompts.ts";

const maxTitleLength = 48;
const defaultStarters = [...homePrompts, ...ownerHomePrompts, ...workflowAnalyticsPrompts];
const greeting = /^(?:(?:hi|hey|hello)(?: there| newai)?\b|good (?:morning|afternoon|evening)\b|你好|您好|嗨|哈[啰喽]|早上好|下午好|晚上好)/iu;
const credential = /(?:\b|(?<=_))(?:password|passwd|passphrase|pin|api[ _-]?key|(?:api|access|refresh|bearer)[ _-]?token|(?:client[ _-]?)?secret|authorization|credentials?)\b\s*(?:[:=：]|(?:is|are)\b)|\bauthorization\s+bearer\b|(?:密码|口令|令牌|密钥)\s*(?:是|为|[:=：])/iu;
const normalized = (value: string) => value.replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();

function redactIdentifiers(text: string) {
  return normalized(text
    .replace(/(?:\b(?:[a-z][\w+.-]*:\/\/|www\.)|(?:^|\s)\/[a-z]+\/)[^\s<>"，。！？；]+/giu, " ")
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, " ")
    .replace(/(?<![\p{L}\p{N}@])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:[/#?][^\s<>"，。！？；]*)?/gu, " ")
    .replace(/\b(?:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|(?:sk-(?:[a-z]+-)?|gh[pousr]_|github_pat_|xox[a-z]-)[\w-]{6,})\b/gi, " ")
    .replace(/\b((?:record|customer|company|invoice|quotation|order|task)\s+)(?:(?:id|no\.?)\s*[:#]?\s*|#\s*)[\w-]+/gi, "$1")
    .replace(/\b(?:[\w-]{24,}|[a-z][a-z\d]*[-_]\d[\w-]*|\d{6,})\b/gi, " ")
    .replace(/(?:\+?\d[ ().-]*){8,}\d/g, " "));
}

function shortenTitle(text: string, language: AppLanguage) {
  if (text.length <= maxTitleLength) return text;
  const words = new Intl.Segmenter(language, { granularity: "word" });
  let end = 0;
  for (const word of words.segment(text)) {
    const offset = word.index + word.segment.length;
    if (offset > maxTitleLength) break;
    if (word.isWordLike) end = offset;
  }
  return text.slice(0, end);
}

export function conversationTitle(prompt: string, { language, hasAttachments, pathname }: {
  language?: AppLanguage;
  hasAttachments?: boolean;
  pathname?: string;
} = {}) {
  const request = normalized(prompt);
  const locale = language ?? (/\p{Script=Han}/u.test(request) ? "zh-CN" : "en");
  const zh = locale === "zh-CN";
  const fallback = hasAttachments ? (zh ? "查看附件" : "Attachment review") : (zh ? "对话" : "Conversation");
  const starters = pathname ? [...defaultStarters, ...getPageAiPrompts(pathname).prompts] : defaultStarters;
  const starter = starters.find(({ prompt: expected }) =>
    request === normalized(expected) || request === normalized(expected.slice(0, 120)));
  if (starter) return translateUiText(starter.label, locale);
  if (credential.test(request)) return zh ? "账户安全" : "Account security";

  const withoutGreeting = request.replace(greeting, "").trim();
  if (withoutGreeting !== request && !/[\p{L}\p{N}]/u.test(withoutGreeting) && !hasAttachments) return zh ? "问候" : "Greeting";
  const topic = redactIdentifiers(withoutGreeting)
    .replace(/^[\s\p{P}]+/u, "")
    .replace(/^(?:(?:please|help me(?: to)?|tell me about|(?:can|could|would) you(?: please)?|i (?:want|need|would like) (?:you )?to)\b[\s,!:–-]*|(?:请问|请帮我|帮我|请|能不能|可以帮我|我想)\s*)+/iu, "")
    .replace(/<[^<>]*>/g, " ")
    .replace(/[\\<>*_#`]/g, "")
    .split(/\.(?:\s|$)|[!?。！？；;，：]|,(?:\s|$)|:\s|\s+(?:using|based on|including|and (?:include|show|explain)|make sure)\s+/iu, 1)[0]
    ?.trim()
    .replace(/[\s\p{P}]+$/u, "")
    .replace(/(?:\s+(?:at|for|from|of|to|with|and))+$/iu, "") ?? "";
  if (!/[\p{L}\p{N}]/u.test(topic)) return fallback;
  return shortenTitle(topic.replace(/^\p{Ll}/u, first => first.toLocaleUpperCase(locale)), locale) || fallback;
}
