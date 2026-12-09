import { resolveGatewayToken } from "@/lib/ai/provider-credentials";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { aiBehaviorInstruction, restrictedAiContext, AiPolicyError } from "@/lib/ai-policy";
import { requireWorkspaceMember } from "@/lib/auth";
import { generateGatewayText } from "@/lib/ai/gateway";
import { aiFailure, classifyAiFailure } from "@/lib/ai/failure-server";
import type { AiFailureCode } from "@/lib/ai/failure";
import {
  applyEmailSignature,
  buildEmailRewriteInstruction,
  buildEmailRewritePrompt,
  DEFAULT_EMAIL_COMPANY,
  DEFAULT_EMAIL_TITLE,
  normalizeSignatureName,
} from "@/lib/ai/email-rewrite";
import { getEmailTranslationProvider, looksLikeEnglish, translateEmailSegments, translateEnglishEmail } from "@/lib/email-translation";
import { z } from "zod";
import { aiLanguageSchema } from "@/lib/ai/language";
import {
  buildEmailCompanyFindingsInstruction, buildEmailNextStepInstruction, buildEmailOverviewInstruction, buildEmailProductFitInstruction, buildEmailSummaryInstruction,
  generateEmailSummary, generateEmailSummaryNextStep, parseEmailCompanyFindings, parseEmailOverview, parseEmailProductFit, parseEmailSummary, updateEmailSummaryNextStep,
  type EmailSummaryAssessment,
} from "@/lib/ai/email-summary";
import { attachSummaryProducts, loadSummaryCatalog, summaryProductContext, summaryProductMatches } from "@/lib/ai/email-summary-products";
import { publicResearchUrl, researchCustomer } from "@/lib/ai/customer-research";
import { attachSummaryResearch, groundSummaryProducts, loadSummaryResearch, summaryResearchEvidence } from "@/lib/ai/email-summary-research";
import { emailSummaryCacheKey, EmailSummaryPendingError } from "@/lib/ai/email-summary-cache";
import { savedEmailSummary } from "@/lib/data/email-summary-cache";
import { hasExplicitSummaryProductRequest, matchSummaryProducts } from "@/lib/ai/email-summary-matching";
import { AiCustomerAccessError } from "@/lib/ai/customer-access";
import type { EmailSummaryProgress } from "@/lib/ai/email-summary-progress";

export const maxDuration = 120;

const requestSchema = z.object({
  language: aiLanguageSchema,
  mode: z.enum(["rewrite", "translate", "summary"]),
  refreshSummary: z.boolean().optional(),
  messageId: z.string().max(500).optional(),
  conversationId: z.string().trim().min(1).max(1000).optional(),
  messageTimestamp: z.string().datetime({ offset: true }).optional(),
  mailboxId: z.string().max(500).nullable().optional(),
  providerFolder: z.string().max(500).optional(),
  text: z.string().trim().min(1).max(20_000).optional(),
  subject: z.string().max(500).optional(),
  messageSource: z.enum(["mailbox", "shopify", "crm"]).optional(),
  messageDirection: z.enum(["inbound", "outbound"]).optional(),
  segments: z.array(z.string().trim().min(1).max(20_000)).min(1).max(500)
    .refine((segments) => segments.reduce((length, text) => length + text.length, 0) <= 20_000, "Email is too long to translate.").optional(),
  context: z.string().max(8_000).optional(),
  recipient: z.string().max(200).optional(),
  assignedManagerName: z.string().max(200).optional(),
  currentFollowUpAt: z.string().datetime({ offset: true }).nullable().optional(),
  customerProfile: z.object({
    companyName: z.string().max(300),
    contactName: z.string().max(300).optional(),
    contactRole: z.string().max(300).optional(),
    website: z.string().max(500).optional(),
    country: z.string().max(200).optional(),
    city: z.string().max(200).optional(),
    segment: z.string().max(300).optional(),
    summary: z.string().max(4_000).optional(),
    interests: z.array(z.string().max(300)).max(30).optional(),
    fitScore: z.number().finite().optional(),
    currency: z.string().max(20).optional(),
  }).optional(),
  conversationHistory: z.array(z.object({
    direction: z.enum(["inbound", "outbound"]),
    subject: z.string().max(500).optional(),
    body: z.string().max(4_000),
    timestamp: z.string().max(100).optional(),
  })).max(12).optional(),
});

const featureNames = { summary: "Email analysis", rewrite: "Email rewrite", translate: "Email translation" } as const;
function assistanceFailure(mode: keyof typeof featureNames, cause: unknown, code?: AiFailureCode) {
  const { status, ...failure } = aiFailure(cause, featureNames[mode], { code });
  return Response.json({ ok: false, ...failure }, { status, headers: { "Cache-Control": "private, no-store" } });
}

function emailSummaryAccessDenied() {
  return Response.json({ ok: false, error: "This email is unavailable for AI analysis. Verify the customer assignment and mailbox access." }, {
    status: 403, headers: { "Cache-Control": "private, no-store" },
  });
}

async function optionalSummaryStage<T>(run: () => Promise<T>) {
  try { return await run(); }
  catch (error) {
    // Let the final assessment repair malformed or timed-out intermediate output.
    if (error instanceof z.ZodError || error instanceof SyntaxError || classifyAiFailure(error) === "timeout") return undefined;
    throw error;
  }
}

export async function POST(request: Request) {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Invalid AI request. Check the message and conversation details." }, { status: 400 });
  }
  const requestData = parsed.data;
  const { mode } = requestData;
  if (mode === "summary" && (requestData.conversationId || requestData.mailboxId || viewer.role !== "admin") && !requestData.messageId) {
    return emailSummaryAccessDenied();
  }
  if (!requestData.text && !(mode === "summary" && requestData.messageId)) {
    return Response.json({ ok: false, error: "A message is required for email assistance." }, { status: 400 });
  }

  let policy;
  try { policy = await requireAiFeature("email", "emails"); }
  catch (error) {
    if (error instanceof AiPolicyError) return Response.json({ ok: false, error: error.message }, { status: 403 });
    return assistanceFailure(mode, error, "configuration");
  }
  if (mode === "rewrite" && policy.actions.emailDrafts === "deny") return Response.json({ ok: false, error: "AI email drafting is blocked in Settings → AI access & behavior." }, { status: 403 });
  let verified: Awaited<ReturnType<typeof import("@/lib/data/email-summary-context").readEmailSummaryContext>> = null;
  if (mode === "summary" && requestData.messageId) {
    try {
      const { readEmailSummaryContext } = await import("@/lib/data/email-summary-context");
      verified = await readEmailSummaryContext(viewer, {
        messageId: requestData.messageId, mailboxId: requestData.mailboxId, providerFolder: requestData.providerFolder,
      }, policy.data, request.signal);
      if (!verified) return emailSummaryAccessDenied();
    } catch (error) {
      if (error instanceof AiCustomerAccessError) return emailSummaryAccessDenied();
      return assistanceFailure(mode, error, "context_unavailable");
    }
  }
  const input: z.infer<typeof requestSchema> = verified ? { mode, language: requestData.language, ...verified.input } : requestData;
  if (!policy.data.customers) input.customerProfile = undefined;
  if (!policy.data.billing && input.customerProfile) input.customerProfile.currency = undefined;
  if (!policy.data.team) input.assignedManagerName = undefined;
  if (!policy.data.tasks) input.currentFollowUpAt = undefined;
  if (restrictedAiContext(policy)) input.context = undefined;
  const { language, context, recipient, assignedManagerName, customerProfile, conversationHistory } = input;
  const text = input.text!;
  if (mode === "translate") {
    if (input.segments) {
      try {
        const segments = await translateEmailSegments(input.segments);
        return Response.json({ ok: true, segments, provider: getEmailTranslationProvider() }, { headers: { "Cache-Control": "no-store" } });
      } catch (error) {
        return assistanceFailure(mode, error);
      }
    }
    if (!looksLikeEnglish(text)) {
      return Response.json({ ok: true, output: text, skipped: true }, { headers: { "Cache-Control": "no-store" } });
    }
    try {
      const output = await translateEnglishEmail(text);
      return Response.json({ ok: true, output, provider: getEmailTranslationProvider() }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return assistanceFailure(mode, error);
    }
  }

  const gatewayToken = resolveGatewayToken(process.env);
  if (!gatewayToken) {
    return assistanceFailure(mode, undefined, "configuration");
  }

  const model = process.env.AI_GATEWAY_EMAIL_MODEL?.trim();
  const behavior = aiBehaviorInstruction(policy, true);
  const clock = () => `\nCURRENT TIME: ${new Date().toISOString()}\nWORKSPACE TIMEZONE: Asia/Shanghai`;
  const generate = (system: string, prompt: string, signal: AbortSignal, options: { correction?: string; maxOutputTokens?: number; userText?: string } = {}) =>
    generateGatewayText({ usageUserId: viewer.id, task: "email", userText: options.userText,
      complex: Boolean(options.correction), signal, token: gatewayToken, model,
      maxOutputTokens: options.maxOutputTokens, systemInstruction: `${system}${behavior}`,
      prompt: options.correction ? `${prompt}\n\nVALIDATION CORRECTION:\n${options.correction}` : prompt,
    });

  if (mode === "rewrite") {
    try {
      const signature = {
        name: normalizeSignatureName(assignedManagerName, normalizeSignatureName(viewer.displayName)),
        title: DEFAULT_EMAIL_TITLE,
        company: DEFAULT_EMAIL_COMPANY,
      };
      const prompt = buildEmailRewritePrompt({ recipient, managerInput: text, customerProfile, conversationHistory, legacyContext: context });
      const output = applyEmailSignature(await generate(buildEmailRewriteInstruction(signature), prompt, request.signal, { userText: text }), signature);
      return Response.json({ ok: true, output, provider: "vercel-ai-gateway" }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return assistanceFailure(mode, error); }
  }

  const [{ withEmailSummaryProgress }, { after }] = await Promise.all([import("@/lib/ai/email-summary-progress"), import("next/server")]);
  const assertStillAccessible = async () => {
    try { await verified?.assertAccess(); }
    catch { throw new AiCustomerAccessError("Unable to verify access to this email."); }
  };
  return withEmailSummaryProgress(request, async report => {
    const { conversationId, messageId, messageTimestamp, messageSource, messageDirection, subject, currentFollowUpAt } = input;
    const emailEvidence = { subject, messageSource, contact: recipient, conversationHistory, latestMessage: text };
    const inquiry = { text, messageDirection, conversationHistory };
    const readCatalog = () => loadSummaryCatalog(policy.data.products, async () => {
      const { listProducts } = await import("@/lib/data/crm");
      return listProducts(undefined, { requireComplete: true });
    });
    let progress: EmailSummaryProgress = { stage: "email" };
    const publish = (update: Partial<EmailSummaryProgress>) => {
      progress = { ...progress, ...update };
      report?.(progress);
    };
    const publishMatches = (assessment: EmailSummaryAssessment) => publish({
      stage: "next-step",
      email: { title: assessment.title, summary: assessment.summary, keyPoints: assessment.keyPoints },
      company: { companyFindings: assessment.companyFindings, research: assessment.research },
      productMatches: { products: assessment.products, productRecommendations: assessment.productRecommendations,
        productMatchStatus: assessment.productMatchStatus, unresolvedProducts: assessment.unresolvedProducts },
    });
    const nextStepPrompt = (assessment: EmailSummaryAssessment) => JSON.stringify({
      savedAnalysis: { ...assessment, research: assessment.research && { ...assessment.research, diagnostic: undefined } },
      conversationHistory, latestMessage: { direction: messageDirection, subject, body: text, timestamp: messageTimestamp }, currentFollowUpAt,
    });

    const generateOutput = async () => {
      await assertStillAccessible();
      const signal = AbortSignal.timeout(100_000);
      const deadline = (ms: number) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
      const publicIdentity = { name: customerProfile?.companyName, website: customerProfile?.website,
        country: customerProfile?.country, city: customerProfile?.city };
      const readResearch = () => loadSummaryResearch({
        allowed: policy.features.webSearch && policy.data.customers,
        identity: publicIdentity,
        research: identity => researchCustomer({ identity, language, usageUserId: viewer.id, signal: deadline(35_000),
          questions: ["Verify the exact business identity, products/services, channels and location. Exclude unrelated namesakes.",
            "Find the two strongest filament material opportunities supported by actual activities; distinguish facts from inference. Include dated scale evidence only when available."],
          onProgress: report ? ({ sources, queries }) => publish({ sources: sources.filter(source => publicResearchUrl(source.url)), queries }) : undefined,
        }),
      });

      if (report) {
        publish({ stage: "email" });
        const overview = await optionalSummaryStage(async () => parseEmailOverview(await generate(
          buildEmailOverviewInstruction(language), JSON.stringify(emailEvidence), deadline(12_000), { maxOutputTokens: 400 },
        )));
        await assertStillAccessible();
        publish({ stage: "company", email: overview });
      }
      // Preserve parallel lookups for callers receiving the complete response in one request.
      const catalogWork = report ? undefined : readCatalog();
      const research = await readResearch();
      const webEvidence = { ...research, diagnostic: undefined, searchSuggestionsHtml: undefined };
      if (report) {
        const findings = research.status === "complete" && research.sources.length
          ? await optionalSummaryStage(async () => parseEmailCompanyFindings(await generate(
            buildEmailCompanyFindingsInstruction(language), JSON.stringify({ WEB_RESEARCH: webEvidence }), deadline(12_000), { maxOutputTokens: 500 },
          ))) : [];
        await assertStillAccessible();
        publish({ stage: "products", sources: research.sources, queries: research.queries,
          company: findings === undefined ? undefined : summaryResearchEvidence(research, findings) });
      }
      const catalog = await (catalogWork ?? readCatalog());
      const requestedProducts = catalog.status === "available" ? matchSummaryProducts(inquiry, catalog.products) : undefined;
      if (report && progress.email && progress.company) {
        const opportunities = catalog.products.length && !hasExplicitSummaryProductRequest(requestedProducts) && research.status === "complete" && research.sources.length
          ? await optionalSummaryStage(async () => parseEmailProductFit(await generate(
            buildEmailProductFitInstruction(language), JSON.stringify({ productCatalog: summaryProductContext(catalog),
              emailOverview: progress.email, companyFindings: progress.company?.companyFindings, WEB_RESEARCH: webEvidence }),
            deadline(18_000), { maxOutputTokens: 650 },
          ))) : [];
        const matches = summaryProductMatches({ productSkus: opportunities?.map(item => item.sku), productRecommendations: opportunities }, catalog, inquiry);
        const assessment = { ...progress.email, ...progress.company, ...matches, ...groundSummaryProducts(matches, progress.company.research, true) };
        await assertStillAccessible();
        publishMatches(assessment);
        return generateEmailSummaryNextStep(assessment,
          correction => generate(`${buildEmailNextStepInstruction(language, true)}${clock()}`, nextStepPrompt(assessment), signal, { correction, userText: text }),
          undefined, language, true);
      }

      const userContent = JSON.stringify({ ...emailEvidence, customerProfile, currentFollowUpAt,
        productCatalog: summaryProductContext(catalog), requestedProducts, WEB_RESEARCH: webEvidence,
      });
      const output = await generateEmailSummary(correction => generate(`${buildEmailSummaryInstruction(language)}${clock()}`, userContent, signal, { correction, userText: text }), undefined, language);
      const final = attachSummaryResearch(attachSummaryProducts(output, catalog, inquiry), research, Boolean(report || verified));
      if (report) {
        await assertStillAccessible();
        publishMatches(parseEmailSummary(final));
      }
      return final;
    };

    try {
      const key = emailSummaryCacheKey(input, policy, viewer.role, model, verified?.accessScope);
      const update = conversationId && messageId ? {
        messageId, messageTimestamp,
        update: async (saved: string) => {
          await assertStillAccessible();
          const signal = AbortSignal.timeout(100_000);
          const previous = parseEmailSummary(saved);
          publishMatches(previous);
          const prompt = nextStepPrompt(previous);
          return updateEmailSummaryNextStep(saved, correction => generate(`${buildEmailNextStepInstruction(language)}${clock()}`, prompt, signal, { correction, userText: text }), undefined, language);
        },
      } : undefined;
      const result = await savedEmailSummary(viewer, key, generateOutput, update ? false : input.refreshSummary, update);
      const output = result.cached && !conversationId ? attachSummaryProducts(result.output, await readCatalog(), inquiry) : JSON.stringify(parseEmailSummary(result.output));
      await assertStillAccessible();
      return Response.json({ ok: true, ...result, output, provider: "vercel-ai-gateway" }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      if (error instanceof AiCustomerAccessError) return emailSummaryAccessDenied();
      if (error instanceof EmailSummaryPendingError) return Response.json({ ok: false, pending: true }, { status: 202, headers: { "Cache-Control": "no-store", "Retry-After": "2" } });
      return assistanceFailure(mode, error, error instanceof z.ZodError || error instanceof SyntaxError ? "incomplete_output" : undefined);
    }
  }, after);
}
