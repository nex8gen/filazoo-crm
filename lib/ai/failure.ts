import type { AppLanguage } from "../app-language.ts";

// Each entry contains the title, next step, and whether a manual retry may help.
const failures = {
  website_image_storage: ["Website storage couldn't save the image.", "Share the reference with your workspace administrator if the issue continues.", true, "网站存储无法保存图片。", "如果问题仍然存在，请将参考编号发给工作区管理员。"],
  sign_in: ["Your workspace session has ended.", "Sign in again, then resubmit the request.", false, "工作区登录已过期。", "请重新登录后提交请求。"],
  access_denied: ["This AI feature or its data is restricted.", "Ask a workspace administrator to review your access in Settings → AI access & behavior.", false, "此 AI 功能或所需数据受访问限制。", "请联系工作区管理员，在设置中的 AI 访问与行为中检查您的权限。"],
  invalid_input: ["The AI request could not be accepted.", "Check the request and try a shorter prompt or fewer attachments.", false, "无法接受此 AI 请求。", "请检查请求，缩短提示词或减少附件后重试。"],
  context_unavailable: ["The selected email or CRM records could not be loaded.", "Refresh the page, reopen the relevant records, and retry.", true, "无法加载所选邮件或 CRM 记录。", "请刷新页面，重新打开相关记录后重试。"],
  session_unavailable: ["The AI conversation is temporarily unavailable.", "Reopen it from History and check the previous request before trying again.", false, "AI 对话暂时无法访问。", "请从历史记录重新打开对话，确认上次请求的状态后再试。"],
  crm_credits: ["This request needs more CRM AI credits.", "Try a smaller task, wait for your allowance to renew, or ask the workspace owner to review credits.", false, "此请求需要更多 CRM AI 积分。", "请缩小任务范围，等待额度恢复，或联系工作区所有者检查积分。"],
  crm_allowance: ["This request exceeds an AI spending allowance in the CRM.", "Try a smaller task, wait for the allowance to reset, or ask an administrator to review AI limits.", false, "此请求超出 CRM 的 AI 使用额度。", "请缩小任务范围，等待额度恢复，或联系管理员检查 AI 限额。"],
  crm_daily_member: ["This request exceeds your remaining daily AI allowance.", "Try a smaller task, wait until midnight China time, or ask an administrator to review your limit.", false, "此请求超出您的每日 AI 剩余额度。", "请缩小任务范围，等待北京时间午夜，或联系管理员检查您的限额。"],
  crm_daily_workspace: ["This request exceeds the workspace's remaining daily AI allowance.", "Try a smaller task, wait until midnight China time, or ask an administrator to review the workspace limit.", false, "此请求超出工作区的每日 AI 剩余额度。", "请缩小任务范围，等待北京时间午夜，或联系管理员检查工作区限额。"],
  crm_monthly_workspace: ["This request exceeds the workspace's remaining monthly AI budget.", "Try a smaller task, wait for next month, or ask an administrator to review the workspace budget.", false, "此请求超出工作区的每月 AI 剩余预算。", "请缩小任务范围，等待下月，或联系管理员检查工作区预算。"],
  crm_allowance_paused: ["AI spending is paused by a zero allowance.", "Ask an administrator to review AI limits in Settings → AI access & behavior.", false, "AI 额度为零，已暂停使用。", "请联系管理员，在设置中的 AI 访问与行为中检查 AI 限额。"],
  crm_subscription: ["The workspace subscription is inactive.", "Ask the workspace owner to renew the subscription to restore AI access.", false, "工作区订阅已失效。", "请联系工作区所有者续订以恢复 AI 访问。"],
  crm_allowance_unavailable: ["The CRM could not verify the AI allowance.", "Try again later. If it continues, share the reference with your administrator so they can check the allowance service.", true, "CRM 无法验证 AI 额度。", "请稍后重试。如果问题持续，请将参考编号发给管理员以检查额度服务。"],
  configuration: ["AI configuration needs attention.", "Ask an administrator to check AI availability in Settings and verify the provider and model configuration.", false, "AI 配置需要处理。", "请联系管理员在设置中检查 AI 可用性，并核实服务商和模型配置。"],
  provider_auth: ["AI provider authentication failed.", "An administrator can refresh the Vercel development token or verify the credential configured for the deployment.", false, "AI 服务身份验证失败。", "管理员可刷新 Vercel 开发令牌，或检查部署所用的凭据。"],
  provider_access: ["The AI provider denied access.", "Ask an administrator to verify payment verification, provider access, and model permissions.", false, "AI 服务拒绝了访问。", "请联系管理员检查付款验证、服务商访问权限和模型权限。"],
  gateway_credits: ["The Vercel AI Gateway credit balance is too low for this request.", "A Vercel billing administrator can add AI Gateway credits in the application's Vercel team.", false, "Vercel AI Gateway 余额不足，无法处理此请求。", "请联系 Vercel 计费管理员，在应用所属团队为 AI Gateway 充值。"],
  gateway_budget: ["A Vercel AI Gateway spending budget has been reached.", "A Vercel administrator can identify the affected team, project, key, or user budget and adjust it or wait for its reset.", false, "Vercel AI Gateway 已达到支出预算。", "请联系 Vercel 管理员确认受影响的团队、项目、密钥或用户预算，并调整限额或等待预算重置。"],
  gateway_billing: ["Vercel AI Gateway rejected the request for billing reasons.", "Ask a Vercel administrator to check Gateway credits, payment verification, and applicable budgets in the Vercel team.", false, "Vercel AI Gateway 因计费原因拒绝了请求。", "请联系 Vercel 管理员检查团队的 Gateway 余额、付款验证和适用预算。"],
  provider_billing: ["AI provider billing needs attention.", "Ask an administrator to check billing and limits on the AI provider account.", false, "AI 服务计费需要处理。", "请联系管理员检查 AI 服务账户的计费和限额。"],
  payment_verification: ["Vercel requires payment verification for AI Gateway.", "A Vercel billing administrator can verify the team's payment method in Vercel.", false, "Vercel AI Gateway 需要完成付款验证。", "请联系 Vercel 计费管理员验证该团队的付款方式。"],
  rate_limited: ["The AI provider is receiving too many requests.", "Wait a moment before retrying. If it repeats, ask an administrator to review provider rate limits.", true, "AI 服务请求过多，触发了限流。", "请稍等片刻再重试。如反复发生，请联系管理员检查服务限流。"],
  timeout: ["AI took too long to respond.", "Try a smaller task. If it could change CRM records, first check History for the previous request.", true, "AI 响应超时。", "请缩小任务范围。如果任务可能修改 CRM 记录，请先在历史记录中确认上次请求的状态。"],
  network: ["The connection to AI was interrupted.", "Check your connection and retry. If it continues, share the error details with your administrator.", true, "AI 连接中断。", "请检查网络连接后重试。如果问题持续，请将错误详情发给管理员。"],
  model_unavailable: ["The selected AI model is unavailable.", "Ask an administrator to check model availability, regional access, and provider routing in Vercel AI Gateway.", false, "所选 AI 模型不可用。", "请联系管理员在 Vercel AI Gateway 中检查模型可用性、区域访问权限和服务商路由。"],
  context_limit: ["The request exceeds the AI model's input limit.", "Shorten the prompt, start a fresh conversation, or remove large attachments before trying again.", false, "请求超出了 AI 模型的输入上限。", "请缩短提示词、开启新对话或移除过大的附件后再试。"],
  incomplete_output: ["AI returned an incomplete response.", "Try again with a smaller or more specific task.", true, "AI 返回的内容不完整。", "请缩小任务范围，或给出更具体的要求后重试。"],
  content_filtered: ["The AI provider stopped the response because of a content restriction.", "Review the request and remove unnecessary sensitive material before submitting it again.", false, "AI 服务因内容限制停止了响应。", "请检查请求，移除不必要的敏感内容后再提交。"],
  provider_unavailable: ["The AI provider is temporarily unavailable.", "Retry in a moment. If it continues, share the error details so an administrator can check provider logs.", true, "AI 服务暂时不可用。", "请稍后重试。如果问题持续，请将错误详情发给管理员以检查服务日志。"],
  unknown: ["AI could not complete the request.", "Share the error details with your workspace administrator so they can check what happened.", false, "AI 无法完成请求。", "请将错误详情发给工作区管理员，以便排查问题。"],
} as const;

export type AiFailureCode = keyof typeof failures;
export type AiFailureDiagnostic = { code: AiFailureCode; message: string; action: string; retryable: boolean; reference?: string };

export function createAiFailureDiagnostic(code: AiFailureCode, reference?: string): AiFailureDiagnostic {
  const [message, action, retryable] = failures[code];
  return { code, message, action, retryable, reference };
}

export function readAiFailureDiagnostic(value: unknown): AiFailureDiagnostic | undefined {
  if (!value || typeof value !== "object" || !("code" in value) || typeof value.code !== "string" || !Object.hasOwn(failures, value.code)) return;
  const reference = "reference" in value && typeof value.reference === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.reference) ? value.reference : undefined;
  return createAiFailureDiagnostic(value.code as AiFailureCode, reference);
}

export function localizeAiFailure(diagnostic: AiFailureDiagnostic, language: AppLanguage): AiFailureDiagnostic {
  if (language !== "zh-CN") return diagnostic;
  const [, , , message, action] = failures[diagnostic.code];
  return { ...diagnostic, message, action };
}
