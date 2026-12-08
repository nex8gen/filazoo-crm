"use client";

import { useState } from "react";
import { PortalExperience, type PortalExperienceData, type PortalWebsiteAccountLinks } from "@/components/portal-experience";
import { submitWebsiteAccount } from "@/components/website-account-form";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import "@/app/customer/customer.css";

export function WebsiteAccountDashboard({ workspaceId, page, email, design, websiteAccount }: {
  workspaceId: string;
  page: string;
  email: string;
  design: PortalExperienceData["design"];
  websiteAccount: PortalWebsiteAccountLinks;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await submitWebsiteAccount(workspaceId, { action: "sign-out" });
      window.location.replace(`${websiteAccount.href}/sign-in`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : portalWebsiteText(portalWebsitePresentation(design).lang, "Something went wrong. Please try again."));
      setBusy(false);
    }
  }

  return <PortalExperience page={page} websiteAccount={websiteAccount} busy={busy} onSignout={signOut} onRefresh={() => window.location.reload()}
    notifications={error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
    data={{ design, email, customerName: "", needsPassword: false, label: "", reference: "", invoice: null, overview: null, messages: [], shipment: null, order: null }} />;
}
