"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Building2, ChevronRight, Layers, Mail, MapPin, Pencil, UserRound } from "lucide-react";
import { CompanyAvatar } from "@/components/company-avatar";
import { CompanyDetails, CopyCompanyEmailButton } from "@/components/company-details";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import type { CompanyDetails as CompanyDetailsData } from "@/lib/types";

export function CompanyOverviewPanel({ details, canWrite, children }: { details: CompanyDetailsData; canWrite: boolean; children?: ReactNode }) {
  const { company } = details;
  const titleId = useId();
  const editorTitleId = useId();
  const [view, setView] = useState<"overview" | "details" | "returning">("overview");
  const overview = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const previousScroll = useRef(0);
  const focusPending = useRef(false);
  const editing = view === "details";
  const location = [company.city, company.country === "Unknown" ? "" : company.country].filter(Boolean).join(", ");
  const contact = company.contact === "No contact yet" ? "" : company.contact;
  const facts = [
    { icon: MapPin, label: "Company location", value: location },
    { icon: Layers, label: "Lead source", value: company.sourceLabel },
    { icon: UserRound, label: "Primary contact", value: contact },
    { icon: Mail, label: "Business email", value: company.email },
  ];

  useLayoutEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    if (editing) {
      backButton.current?.focus({ preventScroll: true });
    } else {
      if (overview.current) overview.current.scrollTop = previousScroll.current;
      editButton.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  function openDetails() {
    previousScroll.current = overview.current?.scrollTop ?? 0;
    focusPending.current = true;
    setView("details");
  }

  function backToOverview() {
    focusPending.current = true;
    setView("returning");
  }

  return <div className="company-overview-panel">
    <div ref={overview} hidden={editing} className="company-overview-pane" data-company-overview-view="overview" data-enter-from={view === "returning" ? "left" : undefined}>
      <div className="company-overview p-4 sm:p-6">
        <div className="company-overview-layout grid min-w-0 items-start gap-4">
          <section className="min-w-0" aria-labelledby={titleId}>
            <Card size="sm" className="gap-4">
              <CardHeader>
                <CardTitle>
                  <h3 id={titleId} className="flex items-center gap-2"><Building2 aria-hidden="true" className="size-4 text-muted-foreground" />Basic information</h3>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex min-w-0 items-center gap-3">
                  <CompanyAvatar company={company} size="lg" />
                  <div className="min-w-0">
                    <p data-no-translate className="text-sm font-semibold leading-5 [overflow-wrap:anywhere]">{company.name}</p>
                    {company.segment ? <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{company.segment}</p> : null}
                  </div>
                </div>
                <dl className="divide-y border-t">
                  {facts.map(({ icon: Icon, label, value }) => <div key={label} className="py-2 last:pb-0">
                    <dt className="flex items-center gap-2 text-xs text-muted-foreground"><Icon aria-hidden="true" className="size-4 shrink-0" />{label}</dt>
                    <dd className="mt-0.5 flex items-start justify-between gap-2 pl-6 text-sm leading-5">
                      {value ? <span data-no-translate className="min-w-0 [overflow-wrap:anywhere]">{value}</span> : <span className="text-muted-foreground">Not added</span>}
                      {label === "Business email" && value ? <CopyCompanyEmailButton email={value} /> : null}
                    </dd>
                  </div>)}
                </dl>
              </CardContent>
              <CardFooter>
                <Button ref={editButton} type="button" variant="outline" size="sm" className="w-full" onClick={openDetails}>
                  {canWrite ? <Pencil aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}{canWrite ? "Edit details" : "View details"}
                </Button>
              </CardFooter>
            </Card>
          </section>
          {children}
        </div>
      </div>
    </div>
    {editing ? <section className="company-overview-pane" data-company-overview-view="details" data-enter-from="right" aria-labelledby={editorTitleId} onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node) || event.currentTarget.querySelector('[aria-haspopup][aria-expanded="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      backToOverview();
    }}>
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-card px-3 py-2 sm:px-4">
        <Button ref={backButton} type="button" variant="ghost" size="icon-sm" aria-label="Back to overview" title="Back to overview" onClick={backToOverview}><ArrowLeft aria-hidden="true" /></Button>
        <h3 id={editorTitleId} className="text-sm font-semibold">{canWrite ? "Edit company details" : "Company details"}</h3>
      </header>
      <CompanyDetails details={details} canWrite={canWrite} onCompose={() => setView("overview")} />
    </section> : null}
  </div>;
}
