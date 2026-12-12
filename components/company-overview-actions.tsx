"use client";

import Link from "next/link";
import { Mail } from "lucide-react";
import { AiIcon } from "@/components/ai-icon";
import { CompanyFollowupBar } from "@/components/company-followup-bar";
import { Button, buttonVariants } from "@/components/ui/button";
import { launchWorkspaceAi } from "@/lib/ai/launch";
import type { Company } from "@/lib/types";

export function CompanyOverviewActions({ company, canWrite, canGenerateDraft }: { company: Company; canWrite: boolean; canGenerateDraft: boolean }) {
  if (!canWrite) return null;

  function generateDraft() {
    launchWorkspaceAi({
      mode: "chat",
      submit: true,
      prompt: `Write a short follow-up email draft to the verified primary contact of the open company (CRM ID ${company.id}). Use only authorized records for this company. Provide a subject and message for me to review. If the company or its contact cannot be verified, say so.`,
    });
  }

  return <div className="flex flex-wrap items-center gap-2">
    {company.email.trim() ? canGenerateDraft ? <Button type="button" variant="outline" size="sm" onClick={generateDraft}>
      <AiIcon />Generate email draft
    </Button> : <Link href={`/companies/${encodeURIComponent(company.id)}?tab=conversations&compose=1`} className={buttonVariants({ variant: "outline", size: "sm" })} prefetch={false}>
      <Mail aria-hidden="true" />Draft email
    </Link> : null}
    <CompanyFollowupBar companyId={company.id} nextFollowupAt={company.nextFollowupAt} canWrite={canWrite} actionOnly />
  </div>;
}
