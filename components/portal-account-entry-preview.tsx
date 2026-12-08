"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { usePortalContentLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WebsiteAccountForm, type WebsiteAccountMode } from "@/components/website-account-form";
import type { PublicWebsiteDesign } from "@/lib/portal-website-design";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import "@/app/customer/customer.css";

type EntryDesign = Pick<PublicWebsiteDesign, "accent" | "brandName" | "logoUrl" | "theme" | "website">;

export function WebsiteAccountCard({ design, preview, children }: { design: EntryDesign; preview?: boolean; children: ReactNode }) {
  const presentation = portalWebsitePresentation(design);
  const localeRoot = usePortalContentLanguage(presentation.lang);
  const brand = design.website?.header?.brandName || design.brandName;
  const logo = design.website?.header?.logoUrl || design.logoUrl;
  return <main {...presentation} ref={localeRoot} className={`customer-portal portal-entry portal-website-theme${preview ? " portal-entry-preview" : ""}`} data-no-translate data-theme={design.theme}>
    <section className="portal-entry-card">
      {logo
        ? <Image src={logo} alt={brand} width={160} height={48} unoptimized referrerPolicy="no-referrer" className="portal-custom-logo" data-no-translate />
        : <strong className="portal-brand-name" data-no-translate>{brand}</strong>}
      <span className="portal-section-icon"><ShieldCheck aria-hidden="true" /></span>
      {children}
    </section>
  </main>;
}

export function PortalAccountEntryPreview({ design, initialMode = "sign-in", onWebsiteHome }: {
  design: EntryDesign;
  initialMode?: WebsiteAccountMode;
  onWebsiteHome?: () => void;
}) {
  const { lang } = portalWebsitePresentation(design);
  const siteText = (message: Parameters<typeof portalWebsiteText>[1]) => portalWebsiteText(lang, message);
  return <WebsiteAccountCard design={design} preview>
    <div>
      <h1>{siteText("Customer account")}</h1>
      <p className="portal-muted">{siteText("Sign in or create a customer account.")}</p>
    </div>
    <Tabs key={initialMode} defaultValue={initialMode} className="w-full gap-4">
      <TabsList aria-label={siteText("Customer account access")} className="w-full h-auto!">
        <TabsTrigger value="sign-in">{siteText("Sign in")}</TabsTrigger>
        <TabsTrigger value="sign-up">{siteText("Sign up")}</TabsTrigger>
      </TabsList>
      <TabsContent value="sign-in"><WebsiteAccountForm language={lang} mode="sign-in" /></TabsContent>
      <TabsContent value="sign-up"><WebsiteAccountForm language={lang} mode="sign-up" /></TabsContent>
    </Tabs>
    {onWebsiteHome && <Button type="button" variant="ghost" size="sm" onClick={onWebsiteHome}><ArrowLeft />{siteText("Back to website")}</Button>}
  </WebsiteAccountCard>;
}
