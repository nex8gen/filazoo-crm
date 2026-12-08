import { redirect } from "next/navigation";
import { WebsiteAccountCard } from "@/components/portal-account-entry-preview";
import { WebsiteAccountDashboard } from "@/components/website-account-dashboard";
import { WebsiteAccountForm } from "@/components/website-account-form";
import { readWebsiteCustomerAccount } from "@/lib/data/website-customer-account";
import { readWebsiteAccountInvoiceCandidate, readWebsiteAccountInvoices } from "@/lib/data/website-customer-invoices";
import type { PublicWebsiteDesign } from "@/lib/portal-website-design";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";

export async function WebsiteAccountPage({ design, workspaceId, basePath = "", page }: {
  design: PublicWebsiteDesign;
  workspaceId: string;
  basePath?: string;
  page: "account" | "account/sign-in" | "account/sign-up";
}) {
  const { lang } = portalWebsitePresentation(design);
  const siteText = (message: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(lang, message);
  const accountHref = `${basePath}/account`;
  const back = <a className="text-sm underline underline-offset-4" href={basePath || "/"}>{siteText("Back to website")}</a>;
  const account = await readWebsiteCustomerAccount(workspaceId);

  if (page !== "account") {
    const signup = page === "account/sign-up";
    return <WebsiteAccountCard design={design}>
      <div>
        <h1>{siteText(signup ? "Sign up" : "Sign in")}</h1>
        <p className="portal-muted">{siteText("Customer account")}</p>
      </div>
      <nav aria-label={siteText("Customer account access")} className="flex gap-4 text-sm">
        <a href={`${accountHref}/sign-in`} aria-current={signup ? undefined : "page"} className={signup ? "underline underline-offset-4" : "font-semibold"}>{siteText("Sign in")}</a>
        <a href={`${accountHref}/sign-up`} aria-current={signup ? "page" : undefined} className={signup ? "font-semibold" : "underline underline-offset-4"}>{siteText("Sign up")}</a>
      </nav>
      <WebsiteAccountForm mode={signup ? "sign-up" : "sign-in"} language={lang} workspaceId={workspaceId} accountHref={accountHref} />
      {account && <a className="text-sm underline underline-offset-4" href={accountHref}>{siteText("Go to your account")}</a>}
      <p className="portal-muted">{siteText("Received an invoice? Open the secure link or scan the QR code on your invoice.")}</p>
      {back}
    </WebsiteAccountCard>;
  }

  if (!account) redirect(`${accountHref}/sign-in`);
  const [invoices, candidate] = await Promise.all([
    readWebsiteAccountInvoices(workspaceId, account),
    readWebsiteAccountInvoiceCandidate(workspaceId, account),
  ]);
  return <WebsiteAccountCard design={design}>
    <div className="max-w-full">
      <h1>{siteText("Your customer account")}</h1>
      <p className="portal-muted break-all">{account.email}</p>
    </div>
    <WebsiteAccountDashboard workspaceId={workspaceId} accountHref={accountHref} language={lang} invoices={invoices} candidate={candidate} />
    {back}
  </WebsiteAccountCard>;
}
