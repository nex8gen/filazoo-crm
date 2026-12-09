import { resolveGatewayToken } from "@/lib/ai/provider-credentials";
import { requireAiFeature } from "@/lib/data/ai-settings";
import { aiBehaviorInstruction, restrictedAiContext, AiPolicyError } from "@/lib/ai-policy";
import { z } from "zod";
import { aiLanguageSchema } from "@/lib/ai/language";
import { requireWorkspaceMember } from "@/lib/auth";
import { generateGatewayText } from "@/lib/ai/gateway";
import { aiFailureResponse } from "@/lib/ai/failure-server";
import { buildEmailReplyInstruction, claimsReplyCatalogAttachment, completeWholesaleReply, hasLiteralReplyAmount, parseEmailReplyPlan, replyCatalogProducts, type EmailReplyPlan } from "@/lib/ai/email-reply";
import { applyEmailSignature, DEFAULT_EMAIL_COMPANY, DEFAULT_EMAIL_TITLE, normalizeSignatureName } from "@/lib/ai/email-rewrite";
import { AiCustomerAccessError } from "@/lib/ai/customer-access";
import { catalogRequestText } from "@/lib/ai/catalog-selection";
import { wholesaleInquiryTopics, wholesaleReplyProductFacts } from "@/lib/ai/wholesale-reply";
import { loadEmailCommercialEvidence } from "@/lib/data/email-commercial-evidence";
import { readEmailSummaryContext } from "@/lib/data/email-summary-context";
import { userProductRows } from "@/lib/data/product-personalization";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { canCreateInvoices } from "@/lib/invoice-permissions";
import { customerReplyContextMessage } from "@/lib/email-reply-wording";

export const maxDuration = 60;
const schema = z.object({
  language: aiLanguageSchema,
  messageId: z.string().trim().min(1).max(500),
  mailboxId: z.string().trim().min(1).max(500).nullable().optional(),
  providerFolder: z.string().max(500).optional(),
});

const wholesaleDraftInstruction = [
  "Write as the person handling this email. Open with something specific the buyer said. Use their actual quantities and known requirements. Skip sales boilerplate such as 'we appreciate your interest', 'tailored wholesale quote', and 'eligibility must be reviewed'.",
  "Answer as much as you can from current approved policies, the authorized conversation, and relevant customer commercial history. Cover the open parts naturally in one concrete next step, naming what we will check. Do not ask them to choose a different grade just because the requested grade needs verification. Ask only for the one buyer-owned detail that actually prevents the next step and is not already supplied.",
].join(" ");

const commercialHistoryInstruction = [
  "commercialHistory contains existing records for this customer only. An issued invoice is evidence of what was charged on that prior order, never a new offer, a current freight rate, a stock commitment, proof of general payment terms, or a volume tier. A past zero or missing invoice shipping amount does not establish free freight. A saved quote covers just its exact products, quantities, validity and destination. When the buyer references that offer, preserve its conditions. Do not use it for a changed or ambiguous order. Historical freight is useful only as history for a relevant prior shipment.",
  "For relevant saved money details, use one exact {{commercial:ID}} from allowedReferences on its own line, with no prefix or suffix. This applies to previous invoice amounts and existing quotes, including supported freight. Each token becomes a complete sentence with its source and conditions. Never type monetary amounts directly, infer a discount, add up a mixed order from line prices, or calculate a current freight charge from past shipments.",
  "If a new shipping charge is needed and the customer has already supplied a ship-to destination, say you will verify the freight and transit for the actual shipment. If separate delivery locations affect the quote and are unknown, ask whether delivery is consolidated or split and request receiving ZIP codes only when needed. Never ask the buyer to calculate freight or to resend an address already supplied. Do not assume a company or billing address is the receiving location.",
].join(" ");

function replyAccessDenied() {
  return Response.json({ error: "This email is unavailable for AI reply. Verify the customer assignment and mailbox access." }, {
    status: 403, headers: { "Cache-Control": "private, no-store" },
  });
}

async function loadApprovedBusinessFacts() {
  const { data } = await createSupabaseAdmin().from("email_reply_knowledge").select("title,content")
    .order("created_at").limit(101).throwOnError();
  if ((data?.length ?? 0) > 100) throw new Error("Too many approved business facts for this reply.");
  return data ?? [];
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Invalid conversation details." }, { status: 400 });
  let policy;
  try { policy = await requireAiFeature("email", "emails"); }
  catch (error) {
    if (error instanceof AiPolicyError) return Response.json({ error: error.message }, { status: 403 });
    return aiFailureResponse(error, "Email reply", { code: "configuration", status: 503 });
  }
  if (policy.actions.emailDrafts === "deny") return Response.json({ error: "AI email drafting is blocked in Settings → AI access & behavior." }, { status: 403 });
  const token = resolveGatewayToken(process.env);
  if (!token) return aiFailureResponse(undefined, "Email reply", { code: "configuration", status: 503 });
  const canCreateInvoice = canCreateInvoices(viewer.role) && policy.data.billing && policy.data.products && policy.data.customers && policy.actions.invoices !== "deny";
  const canAttachCatalog = policy.data.products && policy.actions.catalogs !== "deny";
  const { messageId, mailboxId, providerFolder } = input.data;
  let verified;
  try {
    verified = await readEmailSummaryContext(viewer, { messageId, mailboxId, providerFolder, purpose: "reply" }, policy.data, request.signal);
  } catch (error) {
    if (error instanceof AiCustomerAccessError) return replyAccessDenied();
    return aiFailureResponse(error, "Email reply", { code: "context_unavailable" });
  }
  if (!verified) return replyAccessDenied();
  const { input: context, assertAccess } = verified;
  const conversationHistory = [...context.conversationHistory, {
    direction: context.messageDirection, subject: context.subject, body: context.text, timestamp: context.messageTimestamp,
  }].map(customerReplyContextMessage);
  const customerRequest = catalogRequestText(conversationHistory);
  const wholesaleTopics = wholesaleInquiryTopics(customerRequest);
  const instruction = `${buildEmailReplyInstruction()} ${commercialHistoryInstruction} ${wholesaleTopics.length ? wholesaleDraftInstruction : ""}${aiBehaviorInstruction(policy, true)}`;
  const canReadCommercialHistory = policy.data.customers && policy.data.billing;
  const needsCommercialHistory = wholesaleTopics.length > 0 || /\b(?:invoice|invoiced|quotation|quote|price|pricing|freight|shipping|payment|reorder|paid|charged|same (?:rate|terms|order))\b/i.test(`${context.subject}\n${customerRequest}`);
  const [catalog, knowledge, commercial] = await Promise.allSettled([
    policy.data.products ? userProductRows(viewer.id) : [],
    policy.data.knowledge ? loadApprovedBusinessFacts() : [],
    canReadCommercialHistory && needsCommercialHistory && context.companyId ? loadEmailCommercialEvidence(viewer, context.companyId, policy.data.products, request.signal) : null,
  ]);
  if (commercial.status === "rejected" && commercial.reason instanceof AiCustomerAccessError) return replyAccessDenied();
  const rows = catalog.status === "fulfilled" ? catalog.value.filter(row => row.active) : [];
  const products = wholesaleReplyProductFacts(rows, false);
  const approvedFacts = knowledge.status === "fulfilled" ? knowledge.value : [];
  const commercialEvidence = commercial.status === "fulfilled" ? commercial.value : null;
  const amountReferences = new Map(commercialEvidence?.amountReferences.map(reference => [reference.id, reference.text]) ?? []);
  const prompt = {
    language: "en", seller: DEFAULT_EMAIL_COMPANY, canCreateInvoice, canAttachCatalog,
    recipient: (policy.data.customers && (verified.recipientName || context.customerProfile?.contactName)) || context.recipient,
    companyName: policy.data.customers ? context.customerProfile?.companyName ?? "" : "",
    customerProfile: restrictedAiContext(policy) ? undefined : context.customerProfile,
    conversationHistory, wholesaleTopics, products,
    commercialHistory: {
      status: !canReadCommercialHistory ? "disabled" : !needsCommercialHistory ? "not_needed" : !context.companyId ? "no_linked_customer" : commercialEvidence ? "available" : "unavailable",
      records: commercialEvidence?.records ?? [], allowedReferences: [...amountReferences.keys()],
    },
    productCatalogStatus: !policy.data.products ? "disabled" : catalog.status === "fulfilled" ? "available" : "unavailable",
    approvedBusinessFacts: {
      status: !policy.data.knowledge ? "disabled" : knowledge.status === "fulfilled" ? "available" : "unavailable",
      records: approvedFacts,
    },
  };
  const serializedPrompt = JSON.stringify(prompt);
  if (serializedPrompt.length > 200_000) return aiFailureResponse(undefined, "Email reply", { code: "context_limit", status: 422 });

  const generateDraft = async (withoutCatalog = false): Promise<{ plan: EmailReplyPlan } | { response: Response }> => {
    try {
      request.signal.throwIfAborted();
      await assertAccess();
      const output = await generateGatewayText({
        usageUserId: viewer.id, token, model: process.env.AI_GATEWAY_EMAIL_MODEL?.trim(),
        systemInstruction: withoutCatalog ? `${instruction} The catalog PDF is unavailable for this draft. This rule overrides all catalog attachment instructions. Return attachCatalog=false, catalogScope=unavailable and no catalogProductSkus. Write a fresh answer to all customer questions. Do not claim or imply that a catalog or product PDF is included anywhere in the body or wholesaleAnswers. If the customer explicitly requested a catalog, explain that you need to confirm the right products before sharing it.` : instruction,
        prompt: withoutCatalog ? JSON.stringify({ ...prompt, canAttachCatalog: false }) : serializedPrompt,
        maxOutputTokens: 8192, task: "reply", signal: request.signal,
      });
      request.signal.throwIfAborted();
      await assertAccess();
      return { plan: parseEmailReplyPlan(output) };
    } catch (error) {
      if (request.signal.aborted) return { response: new Response(null, { status: 499 }) };
      if (error instanceof AiCustomerAccessError) return { response: replyAccessDenied() };
      if (error instanceof z.ZodError || error instanceof SyntaxError) {
        return { response: aiFailureResponse(error, "Email reply", { code: "incomplete_output", status: 502 }) };
      }
      return { response: aiFailureResponse(error, "Email reply") };
    }
  };

  const firstDraft = await generateDraft();
  if ("response" in firstDraft) return firstDraft.response;
  let { plan } = firstDraft;
  let catalogRejected = !plan.attachCatalog && claimsReplyCatalogAttachment(plan);
  if (plan.attachCatalog) {
    try {
      if (!canAttachCatalog) throw new Error("AI catalog attachments are blocked in Settings.");
      const selected = replyCatalogProducts(plan, products, conversationHistory);
      plan.catalogScope = "selected";
      plan.catalogProductSkus = selected.map(product => product.sku);
    } catch {
      catalogRejected = true;
    }
  }
  if (catalogRejected) {
    const fallback = await generateDraft(true);
    if ("response" in fallback) return fallback.response;
    plan = fallback.plan;
    if (plan.attachCatalog || claimsReplyCatalogAttachment(plan)) {
      return aiFailureResponse(undefined, "Email reply", { code: "incomplete_output", status: 502 });
    }
    plan.catalogScope = "unavailable";
    plan.catalogProductSkus = [];
  }

  try {
    if (!canCreateInvoice && plan.invoiceItems.length) throw new Error("Your role cannot create invoices. Ask an operator to prepare the invoice.");
    for (const item of plan.invoiceItems) {
      const product = products.find((value) => value.sku === item.productSku);
      if (!product || (item.variantId && !product.variants.some((variant) => variant.id === item.variantId)))
        throw new Error("AI could not match the requested product. Review the product and variant before retrying.");
    }
    if (wholesaleTopics.length) plan.body = completeWholesaleReply(plan.body, wholesaleTopics, plan.wholesaleAnswers);
    if (hasLiteralReplyAmount(plan.body)) throw new Error("The draft contains an amount that could not be verified in the customer's records.");
    plan.body = plan.body.replace(/^[ \t]*\{\{commercial:([\w:-]+)\}\}[ \t]*\.?[ \t]*$/gm, (_, id: string) => {
      const reference = amountReferences.get(id);
      if (!reference) throw new Error("The draft references a price or freight charge that could not be verified.");
      return reference;
    });
    if (/\{\{\s*commercial/i.test(plan.body)) throw new Error("The draft contains an incomplete price or freight reference.");
    plan.body = applyEmailSignature(plan.body, {
      name: normalizeSignatureName(policy.data.team ? verified.assignedManagerName : undefined, normalizeSignatureName(viewer.displayName)),
      title: DEFAULT_EMAIL_TITLE, company: DEFAULT_EMAIL_COMPANY,
    });
    return Response.json({ ok: true, plan }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to prepare an AI reply." }, { status: 502 });
  }
}
