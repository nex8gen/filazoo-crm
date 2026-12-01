"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Building2, ChevronDown, CircleAlert, Loader2, Search, Sparkles, UsersRound } from "lucide-react";
import { AiLeadsSearch } from "@/components/ai-leads-search";
import { CountryFlag } from "@/components/company-country";
import { AddCompanyButton } from "@/components/crm-action-dialogs";
import { EmptyState } from "@/components/data-state";
import { useLanguage } from "@/components/language-provider";
import { LeadCompanyAvatar } from "@/components/lead-company-avatar";
import { LeadCatalogCompanySheet, LeadCatalogContactMethods } from "@/components/lead-catalog-company-sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination } from "@/components/ui/table-pagination";
import type { LeadCatalogCompany, LeadCatalogCompanyDetails, LeadCatalogCompanyLookupPage, LeadCatalogContactPage, LeadCatalogPage, LeadCatalogResult, LeadCatalogSearchMode, LeadCatalogTotals } from "@/lib/ai-lead-catalog";
import { companyPortrait } from "@/lib/company-avatar";
import { getLeadCatalogCategoryLabel } from "@/lib/lead-catalog-categories";
import { catalogRequest } from "@/lib/lead-catalog-client";
import "./ai-leads-catalog.css";

type Props = {
  countries: string[];
  stats?: LeadCatalogTotals;
  canWrite: boolean;
  catalogError?: string;
};

const endpoint = "/api/ai/leads/catalog";
const lookupEndpoint = `${endpoint}/lookup`;

type SearchInput = {
  country: string;
  query: string;
  precise: boolean;
  mode: LeadCatalogSearchMode;
};

type DirectoryResults = { input: SearchInput } & (
  { kind: "contacts"; page: LeadCatalogContactPage } |
  { kind: "companies"; direct: LeadCatalogCompanyLookupPage; classified: LeadCatalogResult | null; view: "direct" | "classified" }
);

async function searchDirectory(input: SearchInput, signal: AbortSignal): Promise<DirectoryResults> {
  if (input.mode === "contacts") {
    const page = await catalogRequest<LeadCatalogContactPage>(lookupEndpoint, { ...input, page: 1 }, signal);
    return { kind: "contacts", input, page };
  }

  const direct = await catalogRequest<LeadCatalogCompanyLookupPage>(lookupEndpoint, { ...input, page: 1 }, signal);
  let classified: LeadCatalogResult | null = null;
  if (!(input.precise || direct.exactNameMatch)) {
    try {
      classified = await catalogRequest<LeadCatalogResult>(endpoint, { country: input.country, product: input.query }, signal);
    } catch (error) {
      if (!direct.total || signal.aborted) throw error;
    }
  }

  return { kind: "companies", input, direct, classified, view: classified && (classified.total || !direct.total) ? "classified" : "direct" };
}

function websiteLink(value: string | null) {
  const address = value?.trim();
  if (!address) return null;
  try {
    const parsed = new URL(/^[a-z][\w+.-]*:/i.test(address) ? address : `https://${address}`);
    return !parsed.username && !parsed.password && (parsed.protocol === "https:" || parsed.protocol === "http:")
      ? { href: parsed.href, label: parsed.hostname }
      : null;
  } catch {
    return null;
  }
}

export function AiLeadsCatalog({ countries, stats, canWrite, catalogError }: Props) {
  const { language, t } = useLanguage();
  const [country, setCountry] = useState("");
  const countryFilter = countries.includes(country) ? country : "";
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<LeadCatalogSearchMode>("companies");
  const [precise, setPrecise] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [result, setResult] = useState<DirectoryResults | null>(null);
  const [pending, setPending] = useState<"search" | "page" | null>(null);
  const [error, setError] = useState("");
  const [addedCompanies, setAddedCompanies] = useState<Record<string, string>>({});
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [details, setDetails] = useState<LeadCatalogCompanyDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const activeDetailsRequest = useRef<AbortController | null>(null);
  const requestedContactPage = useRef<number | undefined>(undefined);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => () => {
    activeRequest.current?.abort();
    activeDetailsRequest.current?.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRequest.current || catalogError) return;
    const value = query.trim();
    if (value.length < 2) {
      setError("Enter at least two characters to search.");
      return;
    }
    const input = { country: countryFilter, query: value, mode, precise };
    await runRequest("search", signal => searchDirectory(input, signal));
  }

  async function runRequest(kind: "search" | "page", request: (signal: AbortSignal) => Promise<DirectoryResults>) {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setPending(kind);
    setError("");
    if (kind === "search") {
      setHasSearched(true);
      setResult(null);
    }

    try {
      const matches = await request(controller.signal);
      if (!controller.signal.aborted) setResult(matches);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : t("The company search could not be completed."));
      }
    } finally {
      activeRequest.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }

  function showPage(page: number) {
    if (!result) return;
    void runRequest("page", async signal => {
      if (result.kind === "contacts") {
        const contacts = await catalogRequest<LeadCatalogContactPage>(lookupEndpoint, { ...result.input, page }, signal);
        return { ...result, page: contacts };
      }
      if (result.view === "classified" && result.classified) {
        const companies = await catalogRequest<LeadCatalogPage>(endpoint, {
          country: result.input.country, categories: result.classified.categories, page,
        }, signal);
        return { ...result, classified: { ...result.classified, ...companies } };
      }
      const direct = await catalogRequest<LeadCatalogCompanyLookupPage>(lookupEndpoint, { ...result.input, page }, signal);
      return { ...result, direct };
    });
  }

  function switchMode(next: LeadCatalogSearchMode) {
    if (next === mode) return;
    setMode(next);
    setResult(null);
    setError("");
    setQuery("");
  }

  async function loadCompanyDetails(companyId: string, contactPage?: number) {
    activeDetailsRequest.current?.abort();
    const controller = new AbortController();
    activeDetailsRequest.current = controller;
    requestedContactPage.current = contactPage;
    if (contactPage === undefined) setDetails(null);
    setDetailsError(null);
    setDetailsLoading(true);

    try {
      const suffix = contactPage === undefined ? "" : `?contactPage=${contactPage}`;
      const response = await fetch(`${endpoint}/${encodeURIComponent(companyId)}${suffix}`, { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (response.ok && body?.details) setDetails(body.details);
      else setDetailsError(typeof body?.error === "string" ? body.error : "Company details could not be loaded.");
    } catch {
      if (!controller.signal.aborted) setDetailsError("Company details could not be loaded.");
    } finally {
      if (!controller.signal.aborted) {
        activeDetailsRequest.current = null;
        setDetailsLoading(false);
      }
    }
  }

  function selectCompany(companyId: string, opener?: HTMLButtonElement | null) {
    if (activeRequest.current) return;
    if (opener !== undefined) previewOpener.current = opener;
    setPreviewId(companyId);
    setPreviewOpen(true);
    void loadCompanyDetails(companyId);
  }

  function closePreview() {
    setPreviewOpen(false);
    activeDetailsRequest.current?.abort();
    activeDetailsRequest.current = null;
  }

  function companyAction(company: LeadCatalogCompany, website?: string) {
    if (!canWrite) return null;
    const addedId = addedCompanies[company.id];
    return addedId ? <Link
      href={`/companies/${addedId}`}
      prefetch={false}
      className={buttonVariants({ size: "sm", variant: "outline" })}
      aria-label={`${t("Open company")} ${company.name}`}
      onClick={previewOpen ? closePreview : undefined}
    >{t("Open company")}</Link> : <AddCompanyButton
      canWrite={canWrite}
      label={t("Add to CRM")}
      ariaLabel={`${t("Add to CRM")} ${company.name}`}
      variant="outline"
      initialCompany={{ name: company.name, country: company.country, city: company.city, website }}
      onCreated={id => setAddedCompanies(previous => ({ ...previous, [company.id]: id }))}
    />;
  }

  const emptyCatalog = countries.length === 0;
  const classified = result?.kind === "companies" && result.view === "classified" ? result.classified : null;
  const companyPage = result?.kind === "companies" ? classified ?? result.direct : null;
  const contactPage = result?.kind === "contacts" ? result.page : null;
  const page = companyPage ?? contactPage;
  const visibleCompanies = companyPage?.companies ?? [...new Map(contactPage?.contacts.map(({ company }) => [company.id, company])).values()];
  const previewIndex = visibleCompanies.findIndex(company => company.id === previewId);
  const previewCompany = visibleCompanies[previewIndex] ?? null;
  const previousCompany = visibleCompanies[previewIndex - 1];
  const nextCompany = previewCompany ? visibleCompanies[previewIndex + 1] : undefined;
  const resultHeading = contactPage ? "Matching contacts" : classified ? "Companies in matched categories" : "Matching companies";

  return (
    <div className="lead-catalog" data-view={hasSearched ? "results" : "landing"}>
      <AiLeadsSearch countries={countries} stats={stats}
        country={countryFilter} query={query} mode={mode} precise={precise} searched={hasSearched} pending={Boolean(pending)}
        unavailable={Boolean(catalogError)} onCountryChange={setCountry} onQueryChange={setQuery} onModeChange={switchMode} onPreciseChange={setPrecise}
        onSubmit={event => void submit(event)} />

      {catalogError || error ? <p role="alert" className="lead-catalog-error"><CircleAlert aria-hidden="true" />{t(error || catalogError || "")}</p> : null}

      <section className="lead-catalog-results" aria-label={t(mode === "contacts" ? "Contact search results" : "Company search results")} aria-busy={Boolean(pending)}>
        {pending === "search" ? <div className="lead-catalog-loading" role="status">
          <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
          <span>{t("Searching the directory…")}</span>
        </div> : page ? <>
          <div className="lead-catalog-result-meta">
            <div className="lead-catalog-results-heading">
              <h2>{t(resultHeading)}</h2>
              <span role="status"><span className="sr-only">{t(resultHeading)} </span>{new Intl.NumberFormat(language).format(page.total)}</span>
            </div>
            {result?.kind === "companies" && Boolean(result.direct.total && result.classified?.total) ? (
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t("Company results view")}>
                <Button type="button" size="xs" variant={classified ? "secondary" : "ghost"} aria-pressed={Boolean(classified)} disabled={Boolean(pending)} onClick={() => setResult({ ...result, view: "classified" })}>{t("Product matches")}</Button>
                <Button type="button" size="xs" variant={classified ? "ghost" : "secondary"} aria-pressed={!classified} disabled={Boolean(pending)} onClick={() => setResult({ ...result, view: "direct" })}>{t("Company name matches")}</Button>
              </div>
            ) : null}
            {classified ? <details className="lead-catalog-match-details">
              <summary><Sparkles aria-hidden="true" />{t("Match details")}<ChevronDown aria-hidden="true" /></summary>
              <dl className="lead-catalog-summary">
                <div>
                  <dt>{t("Product category")}</dt>
                  <dd>
                    {classified.productCategory ? <span data-no-translate>{getLeadCatalogCategoryLabel(classified.productCategory, language)}</span> : t("Unclassified")}
                    {classified.productCategory !== classified.product ? <p data-no-translate>{classified.product}</p> : null}
                  </dd>
                </div>
                <div>
                  <dt>{t("Country filter")}</dt>
                  <dd data-no-translate={Boolean(classified.country) || undefined}>{classified.country || t("All countries")}</dd>
                </div>
                <div>
                  <dt>{t("Matched company categories")}</dt>
                  <dd>
                    {classified.categories.length ? <ul className="lead-catalog-categories">{classified.categories.map(category => <li key={category} data-no-translate>{getLeadCatalogCategoryLabel(category, language)}</li>)}</ul> : t("No category match")}
                    {classified.matchMethod === "keyword" ? <p>{t("Searched saved category keywords.")}</p> : null}
                  </dd>
                </div>
              </dl>
            </details> : null}
          </div>
          {companyPage?.companies.length ? (
            <Card className="crm-table-frame gap-0 py-0">
              <div className="crm-table-flex-body">
                <Table>
                  <caption className="sr-only">{t(resultHeading)}</caption>
                  <TableHeader><TableRow className="hover:bg-transparent">
                    <TableHead>{t("Company / customer")}</TableHead>
                    <TableHead>{t("Company category")}</TableHead>
                    <TableHead>{t("Country")}</TableHead>
                    <TableHead>{t("Website")}</TableHead>
                    {canWrite ? <TableHead className="w-px text-right">{t("Actions")}</TableHead> : null}
                  </TableRow></TableHeader>
                  <TableBody>{companyPage.companies.map(company => {
                    const website = websiteLink(company.website);
                    return <TableRow key={company.id} className={pending ? undefined : "cursor-pointer"} onClick={event => {
                      const target = event.target;
                      if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest("a, button, input, select, textarea, [role=button]")) return;
                      selectCompany(company.id, event.currentTarget.querySelector<HTMLButtonElement>("[data-company-preview]"));
                    }}>
                      <TableCell>
                        <div className="flex min-w-44 items-center gap-3.5 md:min-w-60">
                          <LeadCompanyAvatar website={company.website} />
                          <button
                            type="button"
                            data-company-preview
                            aria-haspopup="dialog"
                            aria-label={`${t("Preview company")} ${company.name}`}
                            disabled={Boolean(pending)}
                            onClick={event => selectCompany(company.id, event.currentTarget)}
                            className="min-h-8 max-w-72 cursor-pointer truncate rounded-sm text-left text-sm leading-5 font-semibold text-primary outline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
                            title={company.name}
                          ><span data-no-translate>{company.name}</span></button>
                        </div>
                      </TableCell>
                      <TableCell><span className="block max-w-56 truncate" data-no-translate>{getLeadCatalogCategoryLabel(company.category, language)}</span></TableCell>
                      <TableCell><CountryFlag country={company.country} /></TableCell>
                      <TableCell>
                        {website ? <a className="lead-catalog-website" href={website.href} target="_blank" rel="noopener noreferrer"><span data-no-translate>{website.label}</span><ArrowUpRight aria-hidden="true" /></a> : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      {canWrite ? <TableCell className="text-right">{companyAction(company, website?.href)}</TableCell> : null}
                    </TableRow>;
                  })}</TableBody>
                </Table>
              </div>
            </Card>
          ) : contactPage?.contacts.length ? (
            <Card className="crm-table-frame gap-0 py-0">
              <div className="crm-table-flex-body">
                <Table>
                  <caption className="sr-only">{t("Matching contacts")}</caption>
                  <TableHeader><TableRow className="hover:bg-transparent">
                    <TableHead>{t("Contact name")}</TableHead>
                    <TableHead>{t("Company / customer")}</TableHead>
                    <TableHead>{t("Email")}</TableHead>
                    <TableHead>{t("Phone")}</TableHead>
                    {canWrite ? <TableHead className="w-px text-right">{t("Actions")}</TableHead> : null}
                  </TableRow></TableHeader>
                  <TableBody>{contactPage.contacts.map(contact => <TableRow key={contact.id}>
                    <TableCell className="min-w-36">
                      <div className="flex items-center gap-3.5">
                        <Image src={companyPortrait(contact.id)} alt="" width={32} height={32} unoptimized className="size-8 shrink-0 rounded-full bg-muted object-cover ring-1 ring-border/70" />
                        <div className="min-w-0">
                          <span className="font-medium" data-no-translate>{contact.name || "—"}</span>
                          {contact.role ? <p className="text-xs text-muted-foreground" data-no-translate>{contact.role}</p> : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-44">
                      <button type="button" aria-haspopup="dialog" aria-label={`${t("Preview company")} ${contact.company.name}`}
                        disabled={Boolean(pending)} onClick={event => selectCompany(contact.company.id, event.currentTarget)}
                        className="max-w-64 cursor-pointer truncate rounded-sm text-left font-semibold text-primary outline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        data-no-translate>{contact.company.name}</button>
                    </TableCell>
                    <TableCell className="min-w-44">
                      {contact.emails.length ? <LeadCatalogContactMethods values={contact.emails} kind="email" />
                        : <span className="text-muted-foreground">{t("No email listed")}</span>}
                    </TableCell>
                    <TableCell className="min-w-36">
                      <LeadCatalogContactMethods values={contact.phones} kind="phone" />
                      {contact.faxes.length ? <div className="lead-company-extra-channel"><span>{t("Fax")}</span><LeadCatalogContactMethods values={contact.faxes} kind="fax" /></div> : null}
                      {!contact.phones.length && !contact.faxes.length ? "—" : null}
                    </TableCell>
                    {canWrite ? <TableCell className="text-right">{companyAction(contact.company, websiteLink(contact.company.website)?.href)}</TableCell> : null}
                  </TableRow>)}</TableBody>
                </Table>
              </div>
            </Card>
          ) : <EmptyState
            icon={Search}
            title={t(contactPage ? "No matching contacts" : "No matching companies")}
            description={t("Try a different search term or adjust your filters.")}
          />}
          {page.total > page.pageSize ? <TablePagination
            page={page.page}
            pageCount={Math.ceil(page.total / page.pageSize)}
            start={(page.page - 1) * page.pageSize + 1}
            end={(page.page - 1) * page.pageSize + (companyPage?.companies.length ?? contactPage?.contacts.length ?? 0)}
            total={page.total}
            itemLabel={t(contactPage ? "contacts" : "companies")}
            disabled={Boolean(pending)}
            className="lead-catalog-pagination"
            onPrevious={() => showPage(page.page - 1)}
            onNext={() => showPage(page.page + 1)}
          /> : null}
        </> : !error && !catalogError ? <EmptyState
          className="lead-catalog-empty"
          icon={mode === "contacts" ? UsersRound : Building2}
          title={t(emptyCatalog ? "No overseas companies available" : mode === "contacts" ? "Search directory contacts" : "Search your company directory")}
          description={t(emptyCatalog ? "Imported companies appear here when they have a country and category." : mode === "contacts"
            ? "Enter a contact name, email, or company."
            : "Enter a product or company name.")}
        /> : null}
      </section>
      <LeadCatalogCompanySheet
        open={previewOpen}
        company={previewCompany}
        search={classified}
        details={details}
        detailsLoading={detailsLoading}
        detailsError={detailsError}
        onRetryDetails={previewCompany ? () => void loadCompanyDetails(previewCompany.id, requestedContactPage.current) : undefined}
        onContactPageChange={previewCompany ? page => void loadCompanyDetails(previewCompany.id, page) : undefined}
        action={previewCompany ? companyAction({ ...previewCompany, city: details?.city ?? previewCompany.city }, websiteLink(details?.website ?? previewCompany.website)?.href) : null}
        onClose={closePreview}
        onPrevious={previousCompany ? () => selectCompany(previousCompany.id) : undefined}
        onNext={nextCompany ? () => selectCompany(nextCompany.id) : undefined}
        finalFocus={previewOpener}
      />
    </div>
  );
}
