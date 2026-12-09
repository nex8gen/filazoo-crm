import type { AppLanguage } from "../app-language.ts";
import { workflowAnalyticsPrompts } from "../flow-analytics-prompts.ts";
import { bdHomePrompts, homePrompts, ownerHomePrompts, type HomeReportPrompt } from "../home-prompts.ts";
import { translateUiText } from "../i18n.ts";
import { getPageAiPrompts } from "../page-ai-prompts.ts";
import { aiPartnerNames, aiPartnerNamesZh } from "./partner-names.ts";

const maxTitleLength = 48;
const maxModelPromptLength = 800;
const defaultStarters = [...homePrompts, ...workflowAnalyticsPrompts];
const reportTitles: Record<HomeReportPrompt["id"], [english: string, chinese: string]> = {
  teamPerformance: ["Sales team performance", "销售团队业绩"],
  repConversion: ["Sales rep conversion", "业务员转化率"],
  salesForecast: ["Monthly sales forecast", "月度销售预测"],
  stuckDeals: ["Stalled key deals", "停滞的重点商机"],
  overduePayments: ["Overdue customer payments", "客户逾期回款"],
  decliningAccounts: ["Declining key accounts", "采购下降的重点客户"],
  reorderTiming: ["Customer reorder timing", "客户复购时间"],
  marketGrowth: ["Market growth and decline", "市场增长与萎缩"],
  marketConversion: ["Market inquiry conversion", "市场询盘转化"],
  productMarketFit: ["Product sales by market", "各市场产品销量"],
  todayFollowups: ["Customer follow-up priorities", "客户跟进优先级"],
  repeatQuoteViews: ["Quotation engagement", "报价查看情况"],
  urgentReplies: ["Urgent customer replies", "紧急客户回复"],
  dormantReturns: ["Returning inactive customers", "沉睡客户回流"],
  deliveryRisk: ["Delivery risks", "交付风险"],
  nextMeeting: ["Customer meeting preparation", "客户会议准备"],
  dealWin: ["Deal strategy", "商机推进策略"],
  germanyInterest: ["German customer interests", "德国客户需求"],
};
const quickTopics: [pattern: RegExp, english: string, chinese: string][] = [
  [/^analy[sz]e (?:the customer shown on this page|customer)$|^分析(?:当前|此页)?客户$/iu, "Customer analysis", "客户分析"],
  [/^summari[sz]e this page in a few concise bullets\b/iu, "Page summary", "页面摘要"],
  [/^based on this page, suggest a short action plan\b/iu, "Action plan", "行动计划"],
  [/^review this page for risks\b/iu, "Page risk review", "页面风险审查"],
  [/^draft a concise, professional customer message\b/iu, "Customer message draft", "客户消息草稿"],
  [/^based on this page, what are the three most useful next steps\b/iu, "Recommended next steps", "建议的后续步骤"],
  [/^compare the relevant options shown on this page\b/iu, "Option comparison", "选项对比"],
  [/^identify the strongest customer or sales opportunities\b/iu, "Sales opportunities", "销售机会"],
  [/^explain the information on this page in plain language\b/iu, "Page explanation", "页面解读"],
  [/^(?:create|make|prepare|draft) (?:(?:a|an|the|new) )?(?:invoice|invioce|inovice)(?: for (?:this|that|the) (?:customer|client|company))?$|^(?:创建|开具|生成|制作)(?:一张|一个)?发票$/iu, "Invoice creation", "创建发票"],
];
const partnerGreetingName = String.raw`(?:(?:${aiPartnerNames.chat}|${aiPartnerNames.agent})\b|(?:${aiPartnerNamesZh.chat}|${aiPartnerNamesZh.agent})(?=$|[\s\p{P}\p{S}]))`;
const greeting = new RegExp(String.raw`^(?:(?:hi|hey|hello)(?: there| newai)?\b|good (?:morning|afternoon|evening)\b|你好|您好|嗨|哈[啰喽]|早上好|下午好|晚上好)(?:[,，]? ?${partnerGreetingName})?`, "iu");
const credential = /(?:\b|(?<=_))(?:password|passwd|passphrase|pin|api[ _-]?key|(?:api|access|refresh|bearer)[ _-]?token|(?:client[ _-]?)?secret|authorization|credentials?)\b\s*(?:[:=：]|(?:is|are)\b)|\bauthorization\s+bearer\b|(?:密码|口令|令牌|密钥)\s*(?:是|为|[:=：])/iu;
const normalized = (value: string) => value.replace(/\p{Bidi_Control}/gu, "").replace(/\s+/g, " ").trim();
const openingRequest = /^(?:(?:please|help me(?: to)?|tell me about|(?:can|could|would) you(?: please)?|i (?:want|need|would like) (?:you )?to)\b[\s,!:–-]*|(?:请问|请帮我|帮我|请|能不能|可以帮我|我想)\s*)+/iu;
const genericQuestion = /^(?:(?:(?:can|could|would) you )?help(?: me)?|what (?:should|can|could) (?:i|we) (?:do|try)(?: next| about this)?|what do you think|how (?:should|can) (?:i|we) (?:handle|approach) (?:this|it)|怎么办|怎么处理|你怎么看)[?？!]\s*/iu;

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

type TitleContext = {
  language?: AppLanguage;
  hasAttachments?: boolean;
  pathname?: string;
};

type TitleDraft = { title: string; language: AppLanguage; modelPrompt?: string };

export function conversationTitleDraft(prompt: string, { language, hasAttachments, pathname }: TitleContext = {}): TitleDraft {
  const request = normalized(prompt);
  const locale = language ?? (/\p{Script=Han}/u.test(request) ? "zh-CN" : "en");
  const zh = locale === "zh-CN";
  const fallback = hasAttachments ? (zh ? "查看附件" : "Attachment review") : (zh ? "对话" : "Conversation");
  const fixedTitle = (title: string) => ({ title, language: locale });
  const matchesPrompt = (expected: string) => request === normalized(expected) || request === normalized(expected.slice(0, 120));
  const report = [...ownerHomePrompts, ...bdHomePrompts].find(({ prompt: expected, label, labelZh }) =>
    matchesPrompt(expected) || request === label || request === labelZh);
  if (report) return fixedTitle(reportTitles[report.id][zh ? 1 : 0]);
  const starters = pathname ? [...defaultStarters, ...getPageAiPrompts(pathname).prompts] : defaultStarters;
  const starter = starters.find(({ prompt: expected }) => matchesPrompt(expected));
  if (starter) return fixedTitle(translateUiText(starter.label, locale));
  if (credential.test(request)) return fixedTitle(zh ? "账户安全" : "Account security");

  const withoutGreeting = request.replace(greeting, "").trim();
  if (withoutGreeting !== request && !/[\p{L}\p{N}]/u.test(withoutGreeting) && !hasAttachments) return fixedTitle(zh ? "问候" : "Greeting");

  const cleanPrompt = redactIdentifiers(withoutGreeting.replace(/```[\s\S]*?(?:```|$)|<[^<>]*>/g, " "))
    .replace(/^[\s\p{P}]+/u, "");
  const topicRequest = cleanPrompt.replace(genericQuestion, "").replace(openingRequest, "");
  const quickOpening = topicRequest.split(/[:：]/u, 1)[0].replace(/[\s.!?。！？]+$/u, "");
  const quickTopic = quickTopics.find(([pattern]) => pattern.test(quickOpening));
  if (quickTopic) return fixedTitle(quickTopic[zh ? 2 : 1]);

  const topic = topicRequest.replace(/[\\<>*_#`]/g, "")
    .split(/\.(?:\s|$)|[!?。！？；;，：]|,(?:\s|$)|:\s|\s+(?:using|based on|including|and (?:include|show|explain)|make sure)\s+/iu, 1)[0]
    ?.trim()
    .replace(/[\s\p{P}]+$/u, "")
    .replace(/(?:\s+(?:at|for|from|of|to|with|and))+$/iu, "") ?? "";
  if (!/[\p{L}\p{N}]/u.test(cleanPrompt)) return fixedTitle(fallback);
  const title = shortenTitle(topic.replace(/^\p{Ll}/u, first => first.toLocaleUpperCase(locale)), locale) || fallback;
  const modelPrompt = cleanPrompt.slice(0, maxModelPromptLength).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
  return { title, language: locale, modelPrompt };
}

export function conversationTitle(prompt: string, context?: TitleContext) {
  return conversationTitleDraft(prompt, context).title;
}

export function normalizeGeneratedConversationTitle(output: string, language: AppLanguage) {
  const trimmed = output.trim();
  if (/[\p{Cc}\p{Bidi_Control}\u2028\u2029<>{}\[\]`*_#]/u.test(trimmed) || credential.test(trimmed)) return;
  const title = normalized(trimmed.replace(/^["'“‘]+|["'”’]+$/gu, "")).replace(/[.!?。！？]+$/u, "").trimEnd();
  if (title.length > maxTitleLength || !/^[\p{L}\p{N}]/u.test(title) || /^(?:title|summary|标题|摘要)\s*[:：]/iu.test(title)) return;
  if (redactIdentifiers(title) !== title) return;
  return title.replace(/^\p{Ll}/u, first => first.toLocaleUpperCase(language));
}
