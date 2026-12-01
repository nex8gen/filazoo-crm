"use client";

import { useState, useTransition } from "react";
import { Activity, ExternalLink, LoaderCircle } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { AiFailure } from "@/components/ui/ai-failure";
import { Button } from "@/components/ui/button";
import { checkAiAvailability } from "./ai-availability-actions";

const creditStatus = { available: "Credits available", empty: "No credits available", unknown: "Balance could not be verified" } as const;
const credentialStatus = { "api-key": "Gateway API key", oidc: "Vercel OIDC", missing: "Credentials missing" } as const;
const admissionStatus = { available: "Allowed under Gateway defaults", blocked: "Blocked under Gateway defaults", unknown: "Request access could not be verified" } as const;

export function AiAvailabilityPanel() {
  const { t } = useLanguage();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Awaited<ReturnType<typeof checkAiAvailability>>>();
  const [failed, setFailed] = useState(false);

  function check() {
    startTransition(async () => {
      setResult(undefined);
      setFailed(false);
      try { setResult(await checkAiAvailability()); }
      catch { setFailed(true); }
    });
  }

  const credits = result && "credits" in result.gateway ? result.gateway.credits : undefined;
  const failure = result?.gateway.failure;
  return <section id="ai-availability" aria-labelledby="ai-availability-title" className="settings-panel scroll-mt-4 space-y-4 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="ai-availability-title" className="flex items-center gap-2 text-sm font-semibold"><Activity aria-hidden="true" className="size-4" />{t("AI availability")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("Check workspace AI settings, Vercel Gateway access, and team credits without generating content or spending credits.")}</p>
      </div>
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={check}>
        {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : null}
        {t(pending ? "Checking AI availability…" : "Check AI availability")}
      </Button>
    </div>
    <div aria-live="polite">
      {failed ? <p className="text-sm text-destructive">{t("The availability check could not finish. Reload Settings and try again.")}</p> : null}
      {result ? <dl className="grid gap-3 rounded-lg bg-muted/45 p-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted-foreground">{t("Workspace AI")}</dt><dd>{t(result.workspaceEnabled === null ? "AI settings could not be verified" : result.workspaceEnabled ? "Enabled for this workspace" : "Paused in Access and behavior")}</dd></div>
        <div><dt className="text-xs text-muted-foreground">{t("Gateway credentials")}</dt><dd>{t(credentialStatus[result.gateway.credentials])}</dd></div>
        <div><dt className="text-xs text-muted-foreground">{t("Vercel team Gateway credits")}</dt><dd>{t(creditStatus[credits?.balance ?? "unknown"])}</dd></div>
        <div><dt className="text-xs text-muted-foreground">{t("Gateway request access")}</dt><dd>{t(admissionStatus[result.gateway.admission])}</dd></div>
        {credits && credits.tokenPass !== "inactive" ? <div><dt className="text-xs text-muted-foreground">{t("Token Pass credits")}</dt><dd>{t(creditStatus[credits.tokenPass])}</dd></div> : null}
      </dl> : null}
    </div>
    {failure ? <AiFailure diagnostic={failure} /> : null}
    <div className="space-y-2 text-xs leading-5 text-muted-foreground">
      {credits?.balance === "empty" && (credits.tokenPass === "empty" || credits.tokenPass === "inactive") ? <p className="text-destructive">{t("Review billing or add credits to the Vercel team in AI Gateway.")}</p> : null}
      {result?.gateway.admission === "blocked" ? <p className="text-destructive">{t("Review the team's payment verification, access rules, and applicable spending limits in Vercel.")}</p> : null}
      <p>{t("This CRM sends AI requests through Vercel AI Gateway. Model access, provider routing, and team, project or key spending limits need a separate check in Vercel.")}</p>
      <a className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2" href="https://vercel.com/d?title=Go+to+AI+Gateway&to=%2F%5Bteam%5D%2F~%2Fai-gateway" target="_blank" rel="noopener noreferrer">
        {t("Open Vercel AI Gateway")}<ExternalLink aria-hidden="true" className="size-3" />
      </a>
    </div>
  </section>;
}
