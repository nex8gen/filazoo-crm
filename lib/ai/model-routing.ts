export type AiTask = "chat" | "agent" | "email" | "rewrite" | "reply" | "tagging" | "workflow" | "research";
export type ModelRoutingInput = { task?: AiTask; userText?: string; complex?: boolean; standard?: boolean; prompt?: string; model?: string; hasImages?: boolean; visionModel?: string };

// Live Gateway catalog and bounded synthetic CRM evaluations, 2026-11-05.
export const SIMPLE_AI_MODEL = "google/gemini-2.5-flash-lite";
export const STANDARD_AI_MODEL = "anthropic/claude-haiku-5.5";
export const COMPLEX_AI_MODEL = "google/gemini-3.5-flash-lite";
export const RESEARCH_AI_MODEL = "openai/gpt-4.1-mini";
export const EMAIL_REWRITE_AI_MODEL = "alibaba/qwen3.7-flash";
export const TAGGING_AI_MODEL = STANDARD_AI_MODEL;
// Same Responses/tool/JSON interfaces at half Sol's base token price (2026-12-07).
export const EXPERT_AI_MODEL = "openai/gpt-6.1-terra";
export const TAGGING_REVIEW_AI_MODEL = EXPERT_AI_MODEL;
export const AI_MODEL_PROFILES = {
  [SIMPLE_AI_MODEL]: { reasoningEffort: "none" },
  [STANDARD_AI_MODEL]: { reasoningEffort: "none" },
  [COMPLEX_AI_MODEL]: { reasoningEffort: "low" },
  [RESEARCH_AI_MODEL]: { reasoningEffort: undefined },
  [EMAIL_REWRITE_AI_MODEL]: { reasoningEffort: "none" },
  [TAGGING_REVIEW_AI_MODEL]: { reasoningEffort: "low" },
} as const;
export const ROUTED_AI_MODELS = Object.keys(AI_MODEL_PROFILES) as Array<keyof typeof AI_MODEL_PROFILES>;
const supported = (value: string | undefined): value is keyof typeof AI_MODEL_PROFILES => Boolean(value && Object.hasOwn(AI_MODEL_PROFILES, value));

/** Route interactive business reasoning, not ordinary record lookups or background automation. */
export function needsExpertCrmReasoning(text: string) {
  const business = /\b(?:customers?|clients?|accounts?|companies|company|sales|inquir\w*|emails?|conversations?|threads?|quot\w*|invoic\w*|orders?|payments?|billing|shipping|products?|PLA|PETG|stock|inventory|tasks?|follow.?ups?|workflows?|audiences?|segments?|polic\w*)\b|客户|发票|报价|订单|库存|跟进|工作流/i.test(text);
  const reasoning = /\b(?:review|compare|reconcil\w*|audit|analy[sz]\w*|prioriti[sz]\w*|rank\w*|explain|why|summari[sz]\w*|timeline|match|missing|inconsisten\w*|conflict\w*|remaining|overdue|blocked|unresolved|buying intent|most important|next two hours|last seven days)\b|^(?:please\s+)?(?:draft|rewrite|check|find|identify|separate)\b|分析|核对|对比|优先|逾期|总结|审核/i.test(text);
  return business && reasoning || /\b(?:expert|advanced|deep|thorough)\s+(?:analysis|review|audit|reasoning)\b/i.test(text);
}

/** Explicit, priced routing. Tag escalation is bounded by the tagging worker. */
export function selectAiModel(input: ModelRoutingInput, env: Record<string, string | undefined> = process.env) {
  const financial = input.task === "agent" && /\b(?:invoice|invioce|inovice|quotation|quote|purchase order|payment|billing|refund)\b|发票|报价|付款|退款/i.test(input.userText ?? "");
  const expert = (input.task === "chat" || input.task === "agent") && (input.complex || financial || needsExpertCrmReasoning(input.userText ?? ""));
  const tier = input.hasImages ? "standard" : input.task === "tagging" ? input.complex ? "taggingReview" : "tagging" : input.task === "research" ? "research" : expert ? "expert" : input.complex || input.task === "reply" || input.task === "workflow" ? "complex" : input.standard || input.task === "agent" || input.task === "chat" ? "standard" : "simple";
  const defaults = { simple: SIMPLE_AI_MODEL, standard: STANDARD_AI_MODEL, complex: COMPLEX_AI_MODEL, expert: EXPERT_AI_MODEL, research: RESEARCH_AI_MODEL, tagging: TAGGING_AI_MODEL, taggingReview: TAGGING_REVIEW_AI_MODEL } as const;
  const configured = input.task === "tagging" ? env[input.complex ? "AI_GATEWAY_TAGGING_REVIEW_MODEL" : "AI_GATEWAY_TAGGING_MODEL"] : input.hasImages ? input.visionModel ?? env.AI_GATEWAY_VISION_MODEL : tier === "complex" ? env.AI_GATEWAY_COMPLEX_MODEL : tier === "expert" ? env.AI_GATEWAY_EXPERT_MODEL : input.model ?? env[`AI_GATEWAY_${tier.toUpperCase()}_MODEL`];
  // Old nano-only environment values are intentionally ignored. All selected
  // models must have live pricing and a matching database reservation policy.
  const allowed = supported(configured) && (configured !== EMAIL_REWRITE_AI_MODEL || (input.task === "rewrite" && tier === "simple"));
  const model = allowed ? configured : defaults[tier];
  return { model, tier, reasoningEffort: AI_MODEL_PROFILES[model].reasoningEffort };
}
