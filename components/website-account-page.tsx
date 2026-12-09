import { notFound, redirect } from "next/navigation";
import { WebsiteAccountCard } from "@/components/portal-account-entry-preview";
import { WebsiteAccountDashboard } from "@/components/website-account-dashboard";
import { WebsiteAccountForm } from "@/components/website-account-form";
import { findPublishedPortalDesign } from "@/lib/data/portal-design";
import { readWebsiteCustomerAccount } from "@/lib/data/website-customer-account";
import { safeWebsiteLink } from "@/lib/portal-website-blocks";
import { portalWebsiteDesign, visibleWebsiteRoute, websiteQuoteTarget, type PublicWebsiteDesign } from "@/lib/portal-website-design";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import { websiteAccountPageId, type WebsiteAccountRoute } from "@/lib/portal-website-routes";
import { withWorkspaceContext } from "@/lib/workspace-context";

export async function WebsiteAccountPage({ design, workspaceId, basePath = "", page }: {
  design: PublicWebsiteDesign;
  workspaceId: string;
  basePath?: string;
  page: WebsiteAccountRoute;
}) {
  const { lang } = portalWebsitePresentation(design);
  const siteText = (message: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(lang, message);
  const accountHref = `${basePath}/account`;
  const back = <a className="text-sm underline underline-offset-4" href={basePath || "/"}>{siteText("Back to website")}</a>;
  const account = await readWebsiteCustomerAccount(workspaceId);

  const accountPage = websiteAccountPageId(page);
  if (!accountPage) {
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
      {back}
    </WebsiteAccountCard>;
  }

  if (!account) redirect(`${accountHref}/sign-in`);
  const published = await withWorkspaceContext(workspaceId, findPublishedPortalDesign);
  if (!published) notFound();
  const { website: publishedWebsite, ...theme } = published;
  const website = portalWebsiteDesign(design);
  const contact = websiteQuoteTarget(website);
  const contactHref = contact && safeWebsiteLink(contact.route, basePath);
  const section = contact?.sectionId ? `#section-${encodeURIComponent(contact.sectionId)}` : "";
  const salesEmail = design.supportEmail || website.footer?.supportEmail;
  return <WebsiteAccountDashboard workspaceId={workspaceId} page={accountPage} email={account.email}
    design={{ ...theme, logoUrl: design.logoUrl, sections: theme.sections.filter(item => item.enabled), website: { appearance: publishedWebsite?.appearance } }}
    websiteAccount={{
      href: accountHref,
      websiteHref: basePath || "/",
      catalogHref: visibleWebsiteRoute(website, "products") ? `${basePath}/products` : undefined,
      chatHref: visibleWebsiteRoute(website, "chat") ? `${basePath}/chat` : undefined,
      contactHref: contactHref ? `${contactHref}${section}` : salesEmail && safeWebsiteLink(`mailto:${salesEmail}`),
    }} />;
}
