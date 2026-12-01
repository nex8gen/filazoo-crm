"use client";

import type { ReactNode, RefObject } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Globe2, Sparkles, UsersRound, X } from "lucide-react";
import { LeadCompanyAvatar } from "@/components/lead-company-avatar";
import { CountryFlag } from "@/components/company-country";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import { publicResearchUrl } from "@/lib/ai/public-research-url";
import type { LeadCatalogCompany, LeadCatalogCompanyDetails, LeadCatalogResult } from "@/lib/ai-lead-catalog";
import { getLeadCatalogCategoryLabel } from "@/lib/lead-catalog-categories";
import "./lead-catalog-company-sheet.css";

type Props = {
  open: boolean;
  company: LeadCatalogCompany | null;
  search: Pick<LeadCatalogResult, "product" | "productCategory" | "matchMethod"> | null;
  details?: LeadCatalogCompanyDetails | null;
  detailsLoading?: boolean;
  detailsError?: string | null;
  action?: ReactNode;
  finalFocus?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onRetryDetails?: () => void;
  onContactPageChange?: (page: number) => void;
};

function methodHref(value: string, kind: "email" | "phone") {
  if (kind === "phone") {
    if (!/^\+?[\d(). -]{5,40}$/u.test(value)) return;
    const digits = value.replace(/\D/g, "");
    return digits.length >= 5 ? `tel:${value.startsWith("+") ? "+" : ""}${digits}` : undefined;
  }

  const [local, domain, extra] = value.split("@");
  if (!local || !domain || extra !== undefined || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return;
  return `mailto:${encodeURIComponent(local)}@${domain}`;
}

export function LeadCatalogContactMethods({ values, kind }: { values: string[]; kind: "email" | "phone" | "fax" }) {
  if (!values.length) return null;
  return <ul className="lead-company-contact-methods" data-no-translate>
    {[...new Set(values)].map(value => {
      const href = kind === "fax" ? undefined : methodHref(value, kind);
      return <li key={value}>{href ? <a href={href}>{value}</a> : <span>{value}</span>}</li>;
    })}
  </ul>;
}

function DirectoryContacts({ contacts, loading, failed, onPageChange }: {
  contacts: LeadCatalogCompanyDetails["contacts"] | undefined;
  loading?: boolean;
  failed: boolean;
  onPageChange?: (page: number) => void;
}) {
  const { language, t } = useLanguage();
  const start = contacts ? (contacts.page - 1) * contacts.pageSize + 1 : 0;
  const hasRoles = contacts?.items.some(contact => Boolean(contact.role));

  return <section className="lead-company-section" aria-labelledby="lead-company-contacts" aria-busy={loading && Boolean(contacts?.items.length)}>
    <div className="lead-company-section-header">
      <h3 id="lead-company-contacts"><UsersRound aria-hidden="true" />{t("Contacts")}</h3>
      {contacts && contacts.total > 0 ? <span className="lead-company-contact-count" aria-live="polite">{new Intl.NumberFormat(language).format(contacts.total)}</span> : null}
    </div>
    {contacts?.items.length ? <>
      <Table className="lead-company-contact-table">
        <caption className="sr-only">{t("Directory contacts")}</caption>
        <TableHeader>
          <TableRow><TableHead>{t("Contact name")}</TableHead>{hasRoles ? <TableHead>{t("Job title")}</TableHead> : null}<TableHead>{t("Email")}</TableHead><TableHead>{t("Phone")}</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {contacts.items.map(contact => <TableRow key={contact.id}>
            <TableCell className="font-medium" data-no-translate>{contact.name || "—"}</TableCell>
            {hasRoles ? <TableCell data-no-translate>{contact.role || "—"}</TableCell> : null}
            <TableCell>{contact.emails.length
              ? <LeadCatalogContactMethods values={contact.emails} kind="email" />
              : <span className="text-muted-foreground">{t("No email listed")}</span>}</TableCell>
            <TableCell>
              <LeadCatalogContactMethods values={contact.phones} kind="phone" />
              {contact.faxes.length ? <div className="lead-company-extra-channel"><span>{t("Fax")}</span><LeadCatalogContactMethods values={contact.faxes} kind="fax" /></div> : null}
              {!contact.phones.length && !contact.faxes.length ? "—" : null}
            </TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
      {contacts.total > contacts.pageSize && onPageChange ? <TablePagination className="lead-company-contact-pagination" page={contacts.page}
        pageCount={Math.ceil(contacts.total / contacts.pageSize)} total={contacts.total} start={start} end={start + contacts.items.length - 1}
        itemLabel="contacts" disabled={loading} onPrevious={() => onPageChange(contacts.page - 1)} onNext={() => onPageChange(contacts.page + 1)} /> : null}
    </> : loading ? <p className="lead-company-status" role="status">{t("Loading company details…")}</p>
      : failed ? null : <p className="text-muted-foreground">{t("No contacts in this directory entry.")}</p>}
  </section>;
}

export function LeadCatalogCompanySheet({ open, company, search, details, detailsLoading, detailsError, action, finalFocus, onClose, onPrevious, onNext, onRetryDetails, onContactPageChange }: Props) {
  const { language, t } = useLanguage();
  if (!company) return null;

  const city = details?.city || company.city;
  const website = publicResearchUrl(details?.website ?? company.website ?? undefined);
  const categories = [...new Set([company.category, ...(details?.categories ?? [])].filter(Boolean))];
  const matchMethod = search?.matchMethod === "ai" ? t("AI category match") : search?.matchMethod === "keyword" ? t("Category keyword match") : null;
  const profile = details?.profile;
  const companyFields = [
    { label: "Company address", values: profile?.addresses, full: true },
    { label: "Postal code", values: profile?.postalCodes },
    { label: "Products", values: profile?.products, full: true },
  ];

  return (
    <Sheet open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <SheetContent side="right" className="lead-company-sheet" overlayClassName="lead-company-overlay" showCloseButton={false} finalFocus={finalFocus}>
        <header className="lead-company-header">
          <LeadCompanyAvatar website={website} size="lg" />
          <div className="lead-company-identity" aria-live="polite">
            <SheetTitle data-no-translate>{company.name}</SheetTitle>
            <SheetDescription className="sr-only">{t("Company preview")}</SheetDescription>
            <div className="lead-company-location">
              <span data-no-translate><CountryFlag country={company.country} /></span>
              {city ? <span data-no-translate>{city}</span> : null}
            </div>
          </div>
          <SheetClose render={<Button type="button" size="icon-sm" variant="ghost" aria-label={t("Close")} />}>
            <X aria-hidden="true" />
          </SheetClose>
        </header>

        <div className="lead-company-body">
          <section className="lead-company-section" aria-labelledby="lead-company-information">
            <div className="lead-company-section-header">
              <h3 id="lead-company-information">{t("Company information")}</h3>
              {action ? <div className="lead-company-action">{action}</div> : null}
            </div>
            <dl className="lead-company-fields">
              <div>
                <dt>{t(categories.length > 1 ? "Directory categories" : "Company category")}</dt>
                <dd>
                  <ul className="lead-company-categories">
                    {categories.map(category => <li key={category} data-no-translate>{getLeadCatalogCategoryLabel(category, language)}</li>)}
                  </ul>
                </dd>
              </div>
              <div>
                <dt>{t("Website")}</dt>
                <dd>
                  {website ? <a className="lead-company-website" href={website} target="_blank" rel="noopener noreferrer">
                    <Globe2 aria-hidden="true" /><span data-no-translate>{new URL(website).hostname}</span><ArrowUpRight aria-hidden="true" />
                  </a> : <span className="text-muted-foreground">{detailsLoading ? "—" : t("Website unavailable")}</span>}
                </dd>
              </div>
              {companyFields.map(({ label, values, full }) => values?.length ? <div key={label} className={full ? "lead-company-full-field" : undefined}>
                <dt>{t(label)}</dt><dd><ul className="lead-company-values" data-no-translate>{values.map(value => <li key={value}>{value}</li>)}</ul></dd>
              </div> : null)}
            </dl>
            {detailsError ? <div className="lead-company-status">
              <p role="alert">{t(detailsError)}</p>
              {onRetryDetails ? <Button type="button" size="xs" variant="outline" onClick={onRetryDetails}>{t("Retry")}</Button> : null}
            </div> : null}
          </section>

          <DirectoryContacts contacts={details?.contacts} loading={detailsLoading} failed={Boolean(detailsError)} onPageChange={onContactPageChange} />

          {search ? <section className="lead-company-section" aria-labelledby="lead-company-match">
            <div className="lead-company-section-header">
              <h3 id="lead-company-match"><Sparkles aria-hidden="true" />{t("Search match")}</h3>
            </div>
            <dl className="lead-company-fields">
              <div><dt>{t("Search product")}</dt><dd data-no-translate>{search.product}</dd></div>
              {search.productCategory ? <div><dt>{t("Product category")}</dt><dd data-no-translate>{getLeadCatalogCategoryLabel(search.productCategory, language)}</dd></div> : null}
              {matchMethod ? <div><dt>{t("Match method")}</dt><dd>{matchMethod}</dd></div> : null}
            </dl>
          </section> : null}

        </div>

        <SheetFooter className="lead-company-footer">
          <Button type="button" size="sm" variant="outline" disabled={!onPrevious} onClick={onPrevious}><ChevronLeft aria-hidden="true" />{t("Previous company")}</Button>
          <Button type="button" size="sm" variant="outline" disabled={!onNext} onClick={onNext}>{t("Next company")}<ChevronRight aria-hidden="true" /></Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
