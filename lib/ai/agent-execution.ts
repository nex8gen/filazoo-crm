import "server-only";
import { getAiSettings } from "../data/ai-settings";
import { aiActionApproval } from "../ai-policy";
import { revalidatePath } from "next/cache";
import { createCompany, updateCompanyFields, addCompanyComment } from "@/app/crm-actions";
import { POST as sendEmail } from "@/app/api/email/send/route";
import type { WorkspaceViewer } from "../auth";
import { createSupabaseAdmin } from "../supabase/admin";
import { createInvoice, getInvoice, mutateInvoice } from "../data/invoices";
import { invoiceBootstrap, invoiceProducts, validateInvoiceConnections } from "../data/invoice-connections";
import { invoiceBankAccounts } from "../data/invoice-banks";
import { invoicePaymentMethods } from "../data/invoice-payment-methods";
import { createFlow } from "../data/flows";
import { requireWorkspaceFeature } from "../billing/feature-access";
import { flowInputSchema } from "../flows";
import { getEffectiveMailbox, getViewerMailbox, mailboxHasSmtp } from "../data/mailboxes";
import { canEditInvoice } from "../invoice-permissions";
import { invoiceLabel, invoiceTotals, type InvoiceDocument } from "../invoices";
import { buildAgentInvoice, groundInvoiceVariant, groundInvoiceEmailIntent, type AgentPlanningContext, type AgentProposal, type PreparedAgentAction } from "./agent-actions";
import type { WorkspaceAction } from "./workspace-assistant";
import { actionWorkProgress, type AgentWorkProgress } from "./agent-progress";
import { loadAgentCompany, loadAgentEmails, prepareAgentEmail } from "./agent-records";
import { assertAiCustomerAccess } from "./customer-access.ts";
import { threadKeyForEmail } from "../email-threading";
import { prepareCrmAction, executeCrmAction } from "./crm-execution";
import { crmManualApproval, crmViewerOperationAllowed } from "./crm-tools";
import { deriveCompanyAddressFields } from "../company-profile-fields";
import { prepareAgentCatalog, agentCatalogAttachments } from "./agent-catalog";
import { assertDocumentIntent } from "./document-intent";
import { agentOrderFromInvoice, orderInvoiceMatchesReview } from "./order-actions";
import { savePurchaseOrder, createOrderInvoice } from "@/app/purchase-order-actions";
import { assertWorkflowCoverage } from "./workflow-contract";

async function validateCustomerEmailSource(action: { companyId: string; sourceEmailId?: string }, viewer: WorkspaceViewer) {
  if (!action.sourceEmailId) return;
  const source = await loadAgentEmails(viewer, action.sourceEmailId);
  if (source.companyId !== action.companyId || source.current?.direction !== "inbound") {
    throw new Error("The source email does not uniquely match this customer. Choose the correct customer conversation before updating its profile.");
  }
}

export async function prepareAgentActions(actions: WorkspaceAction[], viewer: WorkspaceViewer, approvalMode: "ask" | "auto", context?: AgentPlanningContext, options: { persist?: boolean; beforePersist?: () => Promise<void> } = {}) {
  assertDocumentIntent(actions, context);
  if (options.persist !== false) assertWorkflowCoverage(actions, context);
  if (viewer.role === "viewer" && actions.some((action) => action.type !== "crm_action" || !crmViewerOperationAllowed(action.operation))) throw new Error("Your workspace role is read-only outside your private products, quotations and personal settings.");
  const { policy } = await getAiSettings();
  for (const action of actions) aiActionApproval(policy, action, approvalMode);
  const proposals: AgentProposal[] = [];
  for (const candidate of actions) {
    let action = groundInvoiceEmailIntent(candidate, context);
    if (viewer.role !== "admin" && "companyId" in action) await assertAiCustomerAccess(viewer, action.companyId, createSupabaseAdmin());
    if (context && ((action.type === "crm_action" && ["create_quotation", "create_catalog"].includes(action.operation.op)) || ("email" in action && action.email?.attachCatalog))) action = await (await import("./quotation-selection-server")).groundQuotationSelection(action, viewer, context);
    if (action.type === "create_order") action = { ...action, type: "create_invoice" };
    const policyApproval = aiActionApproval(policy, action, approvalMode);
    let prepared: PreparedAgentAction;
    if (action.type === "run_workflow") prepared = await (await import("./workflow-execution")).prepareWorkflow(action, viewer, context, async child => (await prepareAgentActions([child], viewer, approvalMode, context, { persist: false }))[0]);
    else if (action.type === "crm_action") prepared = await prepareCrmAction(action.operation, viewer);
    else if (action.type === "create_flow") {
      await requireWorkspaceFeature(viewer.workspaceId, "workflow");
      prepared = action;
    } else if (action.type === "create_company") prepared = action;
    else if (action.type === "update_company" || action.type === "add_company_note") {
      await validateCustomerEmailSource(action, viewer);
      const company = await loadAgentCompany(action.companyId, policy.data.billing, viewer);
      prepared = action.type === "update_company" ? { ...action, changes: action.deriveAddressFields ? deriveCompanyAddressFields(action.changes, company.fields) : action.changes, companyName: company.fields.name, fingerprint: company.fingerprint } : { ...action, companyName: company.fields.name };
    } else if (action.type === "write_email" && !action.invoiceId) {
      const email = await prepareAgentCatalog(await prepareAgentEmail(action.email, viewer), viewer);
      if (action.email.delivery !== "draft") {
        const mailbox = "mailboxId" in email ? await getViewerMailbox(viewer.id, email.mailboxId as string) : await getEffectiveMailbox(viewer.id);
        if (!mailboxHasSmtp(mailbox)) throw new Error("Connect an active SMTP mailbox in Settings before sending email.");
      }
      prepared = { type: action.type, email };
    }
    else {
      const existing = action.type === "create_invoice" ? null : action.invoiceId ? await getInvoice(action.invoiceId) : null;
      if (viewer.role !== "admin" && existing?.document.companyId) await assertAiCustomerAccess(viewer, existing.document.companyId, createSupabaseAdmin());
      if (action.type !== "create_invoice" && !existing) throw new Error("The selected invoice no longer exists.");
      if (existing?.status === "void") throw new Error("A void invoice cannot be updated or sent.");
      if (action.type === "update_invoice" && existing && !canEditInvoice(viewer, existing)) throw new Error("You can only update draft invoices permitted by your workspace role.");
      if (action.email && action.email.delivery !== "draft") {
        const mailbox = await getEffectiveMailbox(viewer.id);
        if (!mailboxHasSmtp(mailbox)) throw new Error("Connect an active SMTP mailbox in Settings before sending an invoice.");
      }
      if ((action.type === "send_invoice" || action.type === "write_email") && existing) {
        prepared = { type: "send_invoice", invoiceId: existing.id, email: await prepareAgentCatalog(await prepareAgentEmail(action.email, viewer), viewer), revision: existing.revision, document: existing.document };
      } else if (action.type === "create_invoice" || action.type === "update_invoice") {
        if (existing && existing.document.companyId !== action.companyId) throw new Error("The invoice belongs to a different company. Open that company to create a new invoice.");
        if (action.items && existing?.document.purchaseOrderId) throw new Error("Update this order-linked invoice's products in its editor to preserve the agreed order pricing.");
        if (action.items && existing?.document.items.some((item) => !item.productSku || item.pricingMode !== "catalog")) throw new Error("This invoice contains custom or agreed pricing. Omit items to update its details, or change products in the invoice editor to preserve those prices.");
        const sourceEmailId = action.sourceEmailId || action.email?.sourceEmailId;
        const source = sourceEmailId ? await loadAgentEmails(viewer, sourceEmailId) : null;
        if (source && source.companyId !== action.companyId) throw new Error("The email does not match this customer uniquely. Choose the correct customer before creating its invoice.");
        const skus = [...new Set(action.items?.map((item) => item.productSku) ?? [])];
        const [bootstrap, catalog, banks, payments] = await Promise.all([
          invoiceBootstrap({ companyId: action.companyId, ...(source?.current ? { email: source.current.contact, threadId: threadKeyForEmail(source.current) } : {}) }),
          skus.length ? invoiceProducts("", 0, "", skus) : Promise.resolve({ products: [] }),
          invoiceBankAccounts(),
          invoicePaymentMethods(),
        ]);
        const base = existing?.document ?? bootstrap.document;
        let document = buildAgentInvoice(base, groundInvoiceVariant(action, catalog.products, context), catalog.products, banks, payments, { creating: action.type === "create_invoice" });
        const workflow = action.type === "create_invoice" ? agentOrderFromInvoice(document) : undefined;
        if (workflow) {
          if (action.bankAccountId) throw new Error("Order billing uses saved payment methods. Choose a payment method instead of a bank account.");
          document = workflow.document;
        }
        await validateInvoiceConnections(document);
        prepared = action.type === "create_invoice"
          ? { type: action.type, document, order: workflow!.order, ...(action.email ? { email: await prepareAgentCatalog(await prepareAgentEmail(action.email, viewer), viewer) } : {}) }
          : { type: action.type, invoiceId: action.invoiceId, revision: existing!.revision, document, ...(action.email ? { email: await prepareAgentCatalog(await prepareAgentEmail(action.email, viewer), viewer) } : {}) };
      } else throw new Error("Invalid invoice action.");
    }
    proposals.push({ id: crypto.randomUUID(), action: prepared, approvalMode: action.type === "crm_action" && crmManualApproval(action.operation) ? "ask" : policyApproval, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() });
  }
  if (proposals.length && options.persist !== false) {
    await options.beforePersist?.();
    const { error } = await createSupabaseAdmin().from("workspace_agent_actions").insert(proposals.map((proposal) => ({
      id: proposal.id, user_id: viewer.id, action: proposal.action, approval_mode: proposal.approvalMode, expires_at: proposal.expiresAt,
    })));
    if (error) throw new Error("Unable to save the action for approval. Check the workspace_agent_actions database migration.");
  }
  return proposals;
}

async function validateSavedBank(document: InvoiceDocument) {
  if (document.bankAccountId) {
    const bank = (await invoiceBankAccounts()).find((account) => account.id === document.bankAccountId);
    if (!bank || JSON.stringify(bank) !== JSON.stringify(document.bankAccount)) throw new Error("The selected bank details changed. Ask the agent to prepare a fresh proposal.");
  }
  if (document.paymentMethods?.length) {
    const current = await invoicePaymentMethods();
    for (const method of document.paymentMethods) {
      if (JSON.stringify(current.find((value) => value.id === method.id)) !== JSON.stringify(method)) throw new Error("The selected payment details changed. Ask the agent to prepare a fresh proposal.");
    }
  }
}

/** The caller has atomically claimed this stored proposal; never retry SMTP implicitly. */
export async function executeAgentAction(id: string, action: PreparedAgentAction, viewer: WorkspaceViewer, request: Request) {
  const { policy } = await getAiSettings();
  aiActionApproval(policy, action, "ask");
  if (action.type === "run_workflow") return (await import("./workflow-execution")).executeWorkflow(id, action, viewer, request, async child => (await prepareAgentActions([child], viewer, "auto", { messages: action.messages }, { persist: false }))[0]);
  const db = createSupabaseAdmin();
  const activity = actionWorkProgress(action);
  let savedResult: Record<string, unknown> = {};
  if (action.type === "create_invoice" && action.order) {
    const checkpoint = await db.from("workspace_agent_actions").select("result").eq("id", id).eq("user_id", viewer.id).maybeSingle();
    if (checkpoint.error) throw new Error("Unable to read the saved workflow progress.");
    savedResult = checkpoint.data?.result ?? {};
    if (savedResult.stage === "sending") throw new Error("Email delivery needs checking in Sent before another send can be prepared.");
  }
  async function checkpoint(result: Record<string, unknown>) {
    savedResult = { ...savedResult, ...result };
    const saved = await db.from("workspace_agent_actions").update({ result: savedResult }).eq("id", id).eq("user_id", viewer.id).eq("status", "running");
    if (saved.error) throw new Error("Unable to save workflow progress. Check the saved action before continuing.");
  }
  async function reportProgress(progress: AgentWorkProgress) {
    const { error } = await db.from("workspace_agent_actions").update({ result: { ...savedResult, progress } }).eq("id", id).eq("user_id", viewer.id).eq("status", "running");
    if (error) throw new Error("Unable to record action progress. Check the action result before retrying.");
  }
  if (action.type === "crm_action") {
    await reportProgress(activity);
    return executeCrmAction(action, viewer, id, request);
  }
  if (action.type === "create_flow") {
    await reportProgress(activity);
    const flow = await createFlow(viewer.id, flowInputSchema.parse(action.flow));
    revalidatePath("/workflow");
    return { success: `${flow.name} created as ${flow.status === "live" ? "a live workflow" : "a draft workflow"}.`, flowId: flow.id, href: `/workflow?flow=${flow.id}` };
  }
  if (action.type === "create_company") {
    if (!action.company.contactEmail) throw new Error("Ask the agent to prepare a new company proposal with a valid contact email.");
    await reportProgress(activity);
    const data = new FormData();
    Object.entries(action.company).forEach(([key, value]) => data.set(key, value));
    const result = await createCompany(undefined, data);
    if (result?.error) throw new Error(result.error);
    if (!result?.success) throw new Error("The CRM did not confirm company creation. Check Companies before retrying.");
    return { success: result.success, ...(result.companyId ? { companyId: result.companyId } : {}), href: result.companyId ? `/companies/${result.companyId}` : "/companies" };
  }
  if (action.type === "update_company" || action.type === "add_company_note") {
    await reportProgress(activity);
    await validateCustomerEmailSource(action, viewer);
    const company = await loadAgentCompany(action.companyId, policy.data.billing, viewer);
    const data = new FormData();
    if (action.type === "add_company_note") data.set("comment", action.note);
    else {
      if (company.fingerprint !== action.fingerprint) throw new Error("This customer profile changed after the proposal. Ask the agent to prepare it again.");
    }
    const result = action.type === "add_company_note" ? await addCompanyComment(action.companyId, undefined, data) : await updateCompanyFields(action.companyId, action.changes);
    if (result?.error) throw new Error(result.error);
    return { success: result?.success || "Customer profile updated.", companyId: action.companyId, href: `/companies/${action.companyId}` };
  }
  if (action.type === "write_email") {
    await reportProgress(activity);
    const email = await prepareAgentEmail(action.email, viewer);
    const attachments = await agentCatalogAttachments(action.email, viewer);
    if (email.delivery === "draft") return { success: `Email draft prepared${attachments.length ? " with its catalog PDF" : ""} in the inbox composer.`, href: `/email?agentDraft=${id}`, draft: { ...email, ...(action.email.catalogSnapshot ? { catalogSnapshot: action.email.catalogSnapshot } : {}) } };
    const response = await sendEmail(new Request(new URL("/api/email/send", request.url), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...email, requestId: id, attachments }) }));
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "Email was not confirmed sent. Check Sent before retrying.");
    revalidatePath("/email");
    return { success: `Email sent to ${action.email.to}.${result.saved === false ? " The mailbox accepted it, but the Sent record could not be saved." : ""}`, href: "/email" };
  }
  await reportProgress({ ...activity, label: "Checking invoice details…" });
  // Validate and render attachments before creating/updating an invoice.
  const catalogAttachments = action.email ? await agentCatalogAttachments(action.email, viewer) : [];
  let invoice = action.type === "create_invoice" ? null : await getInvoice(action.invoiceId);
  if (action.type !== "create_invoice" && (!invoice || invoice.revision !== action.revision || invoice.status === "void")) throw new Error("This invoice changed after the proposal. Ask the agent to prepare it again.");
  if (action.type === "update_invoice" && invoice && !canEditInvoice(viewer, invoice)) throw new Error("You no longer have permission to edit this invoice.");
  if (action.type === "create_invoice" && action.order) {
    // The proposal ID is also the order's idempotency key. If a write response
    // is lost, resuming checks that same order instead of creating another.
    if (!savedResult.orderId || savedResult.stage === "order_starting") {
      await validateSavedBank(action.document);
      await validateInvoiceConnections(action.document);
      await checkpoint({ stage: "order_starting", orderId: id, canResume: true });
      await reportProgress({ ...activity, label: "Saving order and linked invoice…" });
      const order = await savePurchaseOrder(action.document.companyId!, null, 0, action.order, id);
      if (order.error || !order.orderId) throw new Error(order.error || "The order save was not confirmed.");
      await checkpoint({ stage: "order_saved", orderId: order.orderId, href: `/purchase-orders/${order.orderId}`, success: "Order saved. Preparing its invoice.", canResume: true });
    }
    const result = savedResult.invoiceId ? { invoiceId: String(savedResult.invoiceId) } : await createOrderInvoice(action.document.companyId!, String(savedResult.orderId));
    if (result.error || !result.invoiceId) throw new Error(result.error || "The linked draft invoice is not ready yet.");
    invoice = await getInvoice(result.invoiceId);
    if (!invoice || invoice.document.purchaseOrderId !== savedResult.orderId || invoice.document.companyId !== action.document.companyId || invoice.status !== "draft" || !orderInvoiceMatchesReview(invoice.document, action.document)) throw Object.assign(new Error("The saved order invoice changed. Open the order and prepare a fresh review."), { name: "AgentReviewRequiredError" });
    if (savedResult.invoiceRevision && invoice.revision !== savedResult.invoiceRevision) throw Object.assign(new Error("The invoice changed since this workflow paused. Prepare a fresh review before emailing it."), { name: "AgentReviewRequiredError" });
    await checkpoint({ stage: "invoice_ready", invoiceId: invoice.id, invoiceRevision: invoice.revision, canResume: true });
  } else if (action.type !== "send_invoice") {
    await validateSavedBank(action.document);
    await validateInvoiceConnections(action.document);
    await reportProgress(activity);
    invoice = action.type === "create_invoice"
      ? await createInvoice(action.document, viewer.id, id)
      : await mutateInvoice(action.invoiceId, viewer.id, { action: "save", revision: action.revision, document: action.document, totalMinor: invoiceTotals(action.document).total });
  }
  if (!invoice) throw new Error("Unable to read the saved invoice. Check Invoices before starting another task.");
  const href = `/invoices/${invoice.id}`;
  const saved = { ...savedResult, invoiceId: invoice.id, href, success: `${action.type === "create_invoice" && action.order ? "Order saved. " : ""}${invoiceLabel(invoice)} ${action.type === "send_invoice" ? "ready" : action.type === "create_invoice" ? "created as a draft" : "updated"}.` };
  savedResult = saved;
  // Checkpoint creation before attempting email, so a mail error still links to the saved invoice.
  await checkpoint(saved);
  revalidatePath("/invoices");
  revalidatePath(href);
  if (invoice.document.companyId) revalidatePath(`/companies/${invoice.document.companyId}`);
  if (!action.email) return { ...saved, stage: "completed", canResume: false };
  // Recheck access to the source conversation at execution time.
  await prepareAgentEmail(action.email, viewer);
  if (action.email.delivery === "draft") return {
    ...saved, stage: "completed", canResume: false, success: `${saved.success} Email draft prepared with its invoice PDF${catalogAttachments.length ? " and catalog PDF" : ""}.`, href: `/email?agentDraft=${id}`,
    draft: { ...action.email, invoiceId: invoice.id, revision: invoice.revision },
  };
  await reportProgress({ area: "invoice", label: "Preparing invoice PDF…", detail: `${invoiceLabel(invoice)} · ${invoice.document.customerName}`, relatedAreas: ["email"] });
  const { renderInvoicePdf } = await import("../invoice-pdf");
  const { invoicePdfFilename } = await import("../invoice-pdf-meta");
  const pdf = await renderInvoicePdf(invoice, new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date()));
  await reportProgress({ area: "email", label: "Sending invoice email…", detail: `${invoiceLabel(invoice)} · ${action.email.to}`, relatedAreas: ["invoice"] });
  await checkpoint({ stage: "sending", canResume: false });
  const response = await sendEmail(new Request(new URL("/api/email/send", request.url), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...action.email, requestId: id, attachments: [{ filename: invoicePdfFilename(invoice), contentType: "application/pdf", content: pdf.toString("base64") }, ...catalogAttachments] }),
  }));
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`${saved.success} Email was not confirmed sent: ${result.error || "Mailbox request failed."} Check Sent before preparing another send.`);
  revalidatePath("/email");
  return { ...saved, stage: "completed", canResume: false, success: `${invoiceLabel(invoice)} sent to ${action.email.to} with its PDF attached.${result.saved === false ? " The mailbox accepted it, but the Sent record could not be saved." : ""}` };
}
