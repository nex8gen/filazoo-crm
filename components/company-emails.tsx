import { EmailInboxWorkspace } from "@/components/company-section-views";
import { getCompanyEmailBackendData } from "@/lib/data/company-emails";
import { getCompanyMessageSources } from "@/lib/data/company-messages";
import { filterCompanyEmails, type CompanyEmailScope } from "@/lib/company-email";
import { listCatalogs, listProducts } from "@/lib/data/crm";
import { canCreateInvoices } from "@/lib/invoice-permissions";

export async function CompanyEmails({ company, viewer, composeTo }: { company: CompanyEmailScope; viewer: { id: string; role: string }; composeTo?: string }) {
  const [data, companyMessages, productResult, catalogResult] = await Promise.all([
    getCompanyEmailBackendData(company),
    getCompanyMessageSources(company.id).catch(() => ({ threads: [], unavailable: true })),
    listProducts().catch(() => ({ products: [] })),
    listCatalogs().catch(() => ({ catalogs: [] })),
  ]);

  return <div className="company-email-section flex min-h-0 flex-col gap-3">
    <EmailInboxWorkspace
      mailboxes={data.mailboxes}
      selectedMailboxId={data.selectedMailboxId}
      defaultSenderId={data.defaultSenderId}
      mailboxConfigured={data.mailboxConfigured}
      sendConfigured={data.sendConfigured}
      inboxConfigured={data.inboxConfigured}
      inboxError={data.inboxError}
      mailboxReadFailed={data.mailboxReadFailed}
      mailboxSnapshotPartial={data.mailboxSnapshotPartial}
      lastMailboxSync={data.lastMailboxSync}
      syncHealth={data.syncHealth}
      aiConfigured={data.aiConfigured}
      defaultMailboxEmail={data.defaultMailboxEmail}
      initialEmails={filterCompanyEmails(data.emails, company)}
      initialComposeTo={composeTo}
      dataMode={data.mode}
      initialAutomation={data.automation}
      companyScope={company}
      companyMessages={companyMessages}
      canCreateInvoices={canCreateInvoices(viewer.role)}
      invoiceViewer={viewer}
      products={productResult.products}
      catalogs={catalogResult.catalogs}
    />
  </div>;
}
