"use client";

import { useId, useRef, type FormEvent } from "react";
import { Building2, Globe2, Loader2, Search, UsersRound } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { LeadCountryPicker } from "@/components/lead-country-picker";
import { Button } from "@/components/ui/button";
import { GeoGlobe } from "@/components/ui/geo-globe";
import { GrainBackdrop } from "@/components/ui/grain-backdrop";
import { Switch } from "@/components/ui/switch";
import { LEAD_CATALOG_PRODUCT_MAX_LENGTH } from "@/lib/ai-lead-catalog";
import "./ai-leads-search.css";

type SearchMode = "companies" | "contacts";

type Props = {
  countries: string[];
  stats?: { companies: number; contacts: number; countries: number };
  mode: SearchMode;
  country: string;
  query: string;
  precise: boolean;
  searched: boolean;
  pending: boolean;
  unavailable?: boolean;
  onModeChange: (mode: SearchMode) => void;
  onCountryChange: (value: string) => void;
  onQueryChange: (value: string) => void;
  onPreciseChange: (value: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

export function AiLeadsSearch({
  countries, stats, mode, country, query, precise, searched, pending, unavailable = false,
  onModeChange, onCountryChange, onQueryChange, onPreciseChange, onSubmit,
}: Props) {
  const { language, t } = useLanguage();
  const preciseId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const format = new Intl.NumberFormat(language);
  const disabled = pending || unavailable;
  const isCompany = mode === "companies";

  return (
    <section className="lead-catalog-hero lead-search-hero" data-compact={searched} aria-labelledby={searched ? undefined : "lead-catalog-heading"}>
      <div className="lead-catalog-hero-content lead-search-content">
        <div className="lead-catalog-intro" aria-hidden={searched}>
          <div className="lead-catalog-intro-content">
            <div className="lead-search-title">
              <h2 id="lead-catalog-heading">{t("Find overseas buyers")}</h2>
              {stats ? <span className="lead-search-market"><Globe2 aria-hidden="true" />{format.format(stats.countries)} {t("Markets")}</span> : null}
            </div>
            <p>{t("Search by product, company name, or contact details across all countries.")}</p>
            {stats ? <div className="lead-search-data">
              <dl>
                <div><dt>{t("Company records")}</dt><dd>{format.format(stats.companies)}</dd></div>
                <div><dt>{t("Contact records")}</dt><dd>{format.format(stats.contacts)}</dd></div>
              </dl>
            </div> : null}
          </div>
        </div>

        <div className="lead-search-tools">
          <div className="lead-search-modes" role="group" aria-label={t("Search mode")}>
            <Button type="button" size="sm" variant="ghost" aria-pressed={isCompany} disabled={pending} onClick={() => onModeChange("companies")}>
              <Building2 aria-hidden="true" />{t("Find companies")}
            </Button>
            <Button type="button" size="sm" variant="ghost" aria-pressed={!isCompany} disabled={pending} onClick={() => onModeChange("contacts")}>
              <UsersRound aria-hidden="true" />{t("Find contacts")}
            </Button>
          </div>
        </div>

        <form ref={formRef} className="lead-catalog-search lead-search-form" aria-label={t("Company directory search")} onSubmit={onSubmit}>
          <LeadCountryPicker countries={countries} value={country} disabled={disabled} onValueChange={onCountryChange} anchor={formRef} />
          <label className="lead-catalog-field lead-search-query">
            <Search aria-hidden="true" />
            <span className="lead-catalog-field-content">
              <span>{t(isCompany ? "Product or company name" : "Contact name, email, or company")}</span>
              <input
                value={query}
                onChange={event => onQueryChange(event.target.value)}
                placeholder={t(isCompany ? "e.g. 3D printing filament" : "e.g. name@example.com")}
                autoComplete="off"
                disabled={disabled}
                required
                minLength={2}
                maxLength={LEAD_CATALOG_PRODUCT_MAX_LENGTH}
              />
            </span>
          </label>
          <div className="lead-search-exact" title={t("Require an exact match")}>
            <label htmlFor={preciseId}>{t("Precise")}</label>
            <Switch id={preciseId} checked={precise} disabled={disabled} onCheckedChange={onPreciseChange} />
          </div>
          <Button className="lead-catalog-submit" type="submit" disabled={disabled}>
            {pending ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
            {pending ? t("Searching…") : t("Search")}
          </Button>
        </form>
      </div>
      <div className="lead-search-art" inert={searched}>
        <div className="workspace-grain-backdrop inset-0" aria-hidden="true">
          {searched ? null : <GrainBackdrop tone="light" />}
        </div>
        <GeoGlobe className="lead-search-live-globe" routeStyle="streak" autoRotate zoomable={false} />
      </div>
    </section>
  );
}
