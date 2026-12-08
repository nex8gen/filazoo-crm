import "server-only";
import { portalEmail } from "../customer-portal-crypto";
import { invoiceLabel } from "../invoices";
import { createSupabaseAdmin } from "../supabase/admin";
import { withWorkspaceContext } from "../workspace-context";
import { issuePortalSession, portalAccount, portalSession, PortalError } from "./customer-portal";

type WebsiteAccount = { id: string; email: string };
type InvoiceChoice = { id: string; label: string };
type InvoiceLink = {
  invoice: { id: string; number: number; order_managed: boolean; purchase_order_id: string | null; customer_email: string | null };
};

async function readCurrentInvoiceLinks(account: WebsiteAccount, invoiceId?: string) {
  const credential = await portalAccount(account.email);
  if (!credential?.password_hash) return { invoices: [], version: null };
  let query = createSupabaseAdmin().from("website_customer_invoice_links")
    .select("invoice:invoices!inner(id,number,order_managed,purchase_order_id,customer_email:document->>customerEmail)")
    .eq("website_account_id", account.id).eq("credential_version", credential.credential_version)
    .neq("invoice.status", "draft").order("invoice_id");
  if (invoiceId) query = query.eq("invoice_id", invoiceId);
  const { data, error } = await query.overrideTypes<InvoiceLink[], { merge: false }>();
  if (error) throw error;
  const invoices = data.flatMap(({ invoice }) => invoice.customer_email && portalEmail(invoice.customer_email) === account.email
    ? [{ id: invoice.id, label: invoiceLabel(invoice) }] : []);
  return { invoices, version: credential.credential_version };
}

export async function readWebsiteAccountInvoices(workspaceId: string, account: WebsiteAccount): Promise<InvoiceChoice[]> {
  return withWorkspaceContext(workspaceId, async () => (await readCurrentInvoiceLinks(account)).invoices);
}

async function invoiceMemberSession(account: WebsiteAccount, invoiceId?: string) {
  try {
    const access = await portalSession(invoiceId);
    if (!access.session.website_session_hash && access.session.kind === "member" && access.account.password_hash
      && access.session.credential_version === access.account.credential_version && access.account.email === account.email) return access;
  } catch (error) {
    if (!(error instanceof PortalError) || ![401, 403].includes(error.status)) throw error;
  }
  return null;
}

export async function readWebsiteAccountInvoiceCandidate(workspaceId: string, account: WebsiteAccount): Promise<InvoiceChoice | null> {
  return withWorkspaceContext(workspaceId, async () => {
    const access = await invoiceMemberSession(account);
    if (!access) return null;
    const { invoices } = await readCurrentInvoiceLinks(account, access.invoice.id);
    return invoices.length ? null : { id: access.invoice.id, label: invoiceLabel(access.invoice) };
  });
}

export async function attachWebsiteAccountInvoice(account: WebsiteAccount, invoiceId: string) {
  const access = await invoiceMemberSession(account, invoiceId);
  if (!access) throw new PortalError("Open the invoice from its secure link and sign in with the matching billing email before linking it.", 403);
  const { error } = await createSupabaseAdmin().from("website_customer_invoice_links").upsert({
    website_account_id: account.id, invoice_id: access.invoice.id, credential_version: access.account.credential_version,
  }, { onConflict: "workspace_id,website_account_id,invoice_id" });
  if (error) throw error;
}

export async function openWebsiteAccountInvoice(account: WebsiteAccount & { sessionHash: string }, invoiceId: string) {
  const { invoices, version } = await readCurrentInvoiceLinks(account, invoiceId);
  if (!invoices.length || version === null) throw new PortalError("This invoice is unavailable in your website account.", 403);
  await issuePortalSession(invoiceId, account.email, version, "member", account.sessionHash);
}
