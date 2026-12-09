"use client";

import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, ClipboardList, Globe, LoaderCircle, Mail, Package2, PackageSearch } from "lucide-react";
import { AiIcon } from "@/components/ai-icon";
import { useLanguage } from "@/components/language-provider";
import { AiFailure } from "@/components/ui/ai-failure";
import { SourceIcon, SourceList } from "@/components/ui/customer-research";
import { NotificationToast } from "@/components/ui/notification-toast";
import type { EmailSummary } from "@/lib/ai/email-summary";
import type { EmailSummaryProgress } from "@/lib/ai/email-summary-progress";
import { createAiFailureDiagnostic, readAiFailureDiagnostic, type AiFailureDiagnostic } from "@/lib/ai/failure";
import { ResearchResponseError } from "@/lib/ai/research-progress";
import { citationUrl } from "@/lib/ai/source-citations";
import { requestEmailSummary } from "@/lib/email-summary-client";

type CompanyPreview = Pick<EmailSummary, "companyFindings" | "research">;
type ProductPreview = Pick<EmailSummary, "products" | "productRecommendations" | "productMatchStatus" | "unresolvedProducts">;
type SummarySource = NonNullable<EmailSummary["research"]>["sources"][number];

const reveal = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300";

function SummaryCitations({ ids, sources, zh }: { ids: string[]; sources: SummarySource[]; zh: boolean }) {
  const links = ids.flatMap(id => {
    const source = sources.find(source => source.id === id);
    const url = citationUrl(source?.url);
    return source && url ? [<a
      key={id}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={source.label}
      aria-label={zh ? `来源 ${source.label}` : `Source ${source.label}`}
      className="relative inline-flex size-5 items-center justify-center rounded-full border border-border bg-background hover:z-10 hover:border-ai-border focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring"
    ><SourceIcon source={source} /></a>] : [];
  });
  return links.length ? <span className="ml-1 inline-flex isolate items-center -space-x-1 align-middle">{links}</span> : null;
}

function SummaryCompanyResearch({ company, zh }: { company: CompanyPreview; zh: boolean }) {
  const { research, companyFindings } = company;
  if (!research) return null;
  if (companyFindings?.length) {
    return <ul data-no-translate className="list-disc space-y-2 pl-4">
      {companyFindings.map((finding, index) => <li key={index}>{finding.text}<SummaryCitations ids={finding.sourceIds} sources={research.sources} zh={zh} /></li>)}
    </ul>;
  }
  const messages = {
    disabled: zh ? "公司调研已在 AI 设置中关闭。" : "Company research is disabled in AI settings.",
    no_identity: zh ? "需要公司名称或网站才能核实业务信息。" : "Add a company name or website to verify the business.",
    no_results: zh ? "未能核实该公司的公开信息。" : "Public company information could not be verified.",
    unavailable: zh ? "公司调研暂时不可用。" : "Company research is temporarily unavailable.",
    complete: zh ? "未找到可确认属于该公司的信息。" : "No company findings could be confidently matched to this lead.",
  };
  return <>
    <p className="text-muted-foreground">{messages[research.status]}</p>
    {research.diagnostic ? <AiFailure diagnostic={research.diagnostic} className="mt-2" /> : null}
  </>;
}

function SummaryProductCard({ product, zh }: { product: NonNullable<EmailSummary["products"]>[number]; zh: boolean }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const hasImage = product.imageUrl && failedImage !== product.imageUrl;
  return <Link
    href={`/products/${encodeURIComponent(product.sku)}`}
    prefetch={false}
    aria-label={zh ? `查看产品 ${product.title}` : `View product ${product.title}`}
    className="flex min-w-0 items-center gap-2.5 rounded-lg border border-border/70 bg-background p-2 transition-colors hover:border-ai-border hover:bg-ai-soft focus-visible:outline-2 focus-visible:outline-ring"
  >
    <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
      {hasImage
        // Private and external catalog images use the same URLs as the product page.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={product.imageUrl!} alt="" width={40} height={40} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedImage(product.imageUrl)} className="size-full object-contain" />
        : <Package2 aria-hidden="true" className="size-4 text-muted-foreground" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block break-words font-semibold" data-no-translate>{product.title}</span>
      <span className="block text-muted-foreground">{product.price || (zh ? "询价" : "Price on request")}</span>
    </span>
    <ArrowUpRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
  </Link>;
}

function SummaryProducts({ matches, sources, zh }: { matches: ProductPreview; sources: SummarySource[]; zh: boolean }) {
  const products = matches.products ?? [];
  const unresolved = matches.unresolvedProducts ?? [];
  const emptyMessage = {
    unavailable: zh ? "产品目录暂时无法加载，尚未核实产品匹配。" : "The product catalog could not be loaded. Product matches are unverified.",
    disabled: zh ? "AI 产品访问已关闭。" : "AI product access is disabled.",
    no_match: zh ? "尚未确认匹配产品。" : "No confirmed product match.",
  };
  const status = matches.productMatchStatus;
  return <>
    {products.length ? <ul className="space-y-2">
      {products.map(product => {
        const recommendation = matches.productRecommendations?.find(item => item.sku === product.sku && item.basis === "opportunity");
        return <li key={product.sku}>
          <SummaryProductCard product={product} zh={zh} />
          {recommendation ? <p className="mt-1 px-1 text-muted-foreground" data-no-translate>
            {recommendation.reason}<SummaryCitations ids={recommendation.sourceIds} sources={sources} zh={zh} />
          </p> : null}
        </li>;
      })}
    </ul> : status && status !== "matched" ? <p className="text-muted-foreground">{emptyMessage[status]}</p> : null}
    {unresolved.length ? <p className="mt-2 text-muted-foreground">
      {zh ? "待确认：" : "Needs confirmation: "}{unresolved.map(item => `${item.term} (${item.reason === "not_found" ? zh ? "无精确目录匹配" : "no exact catalog match" : zh ? "请确认规格或表面效果" : "confirm grade or finish"})`).join(" · ")}
    </p> : null}
  </>;
}

function AnalysisStage({ title, icon: Icon, active, complete, children }: {
  title: string;
  icon: typeof Mail;
  active: boolean;
  complete: boolean;
  children?: ReactNode;
}) {
  const marker = active
    ? "border-ai-accent/50 bg-ai-soft text-ai-foreground ring-3 ring-ai-accent/15 motion-safe:animate-in motion-safe:zoom-in-90 motion-safe:duration-300"
    : complete ? "border-ai-border bg-card text-ai-foreground" : "border-border bg-card text-muted-foreground";
  return <li aria-current={active ? "step" : undefined} className="relative flex min-w-0 gap-3 pb-4 last:pb-0 before:absolute before:inset-y-0 before:left-[0.8125rem] before:w-px before:bg-ai-border last:before:hidden">
    <span aria-hidden="true" className={`relative grid size-7 shrink-0 place-items-center rounded-lg border transition-colors motion-reduce:transition-none ${marker}`}>
      {active ? <LoaderCircle className="size-3.5 motion-safe:animate-spin" /> : <Icon className="size-3.5" />}
      {complete && !active ? <span className="absolute -right-1 -bottom-0.5 grid size-3 place-items-center rounded-full bg-ai-foreground text-ai-contrast ring-1 ring-(--ai-canvas)">
        <Check className="size-2" strokeWidth={3} />
      </span> : null}
    </span>
    <div className={`relative isolate min-w-0 flex-1 before:pointer-events-none before:absolute before:-inset-x-1.5 before:-inset-y-1 before:-z-10 before:rounded-lg before:border before:transition-colors motion-reduce:before:transition-none ${active ? "before:border-ai-border before:bg-ai-soft/65" : "before:border-transparent"}`}>
      <h4 className={`flex min-h-7 items-center text-xs font-semibold ${active || complete ? "text-ai-foreground" : "text-muted-foreground"}`}>{title}</h4>
      {children ? <div className="mt-0.5 break-words text-xs leading-5">{children}</div> : null}
    </div>
  </li>;
}

const stages = ["email", "company", "products", "next-step"] as const;

function AnalysisTimeline({ summary, progress, loading, zh }: { summary?: EmailSummary; progress?: EmailSummaryProgress; loading: boolean; zh: boolean }) {
  const { t } = useLanguage();
  const email = summary ?? progress?.email;
  const company = summary ?? progress?.company;
  const products = summary ?? progress?.productMatches;
  const sources = company?.research?.sources ?? progress?.sources ?? [];
  const query = progress?.queries?.at(-1);
  const stage = loading ? stages.indexOf(progress?.stage ?? "email") : -1;
  const stageMessages = zh
    ? [progress ? "正在阅读邮件并撰写摘要…" : "正在准备邮件分析…", query ? "正在搜索 Google…" : "正在调研公司…", "正在搜索产品目录…", "正在整理建议下一步…"]
    : [progress ? "Reading the email and writing a summary…" : "Preparing email analysis…", query ? "Searching Google…" : "Researching the company…", "Searching the product catalog…", "Preparing the suggested next step…"];
  const status = stageMessages[stage] ?? (summary ? zh ? "分析完成。" : "Analysis complete." : "");
  const working = (step: number) => <p className={`text-muted-foreground ${reveal}`}>{stageMessages[step]}</p>;
  return <>
    <p className="sr-only" role="status" aria-atomic="true">{status}</p>
    <ol aria-label={t("Email analysis progress")}>
      <AnalysisStage title={t("Email summary")} icon={Mail} active={stage === 0} complete={Boolean(email)}>
        {email ? <div className={reveal} data-no-translate>
          <p className="text-sm font-semibold leading-5">{email.title}</p>
          <p className="mt-1.5">{email.summary}</p>
          {email.keyPoints?.length ? <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {email.keyPoints.map((point, index) => <li key={index}>{point}</li>)}
          </ul> : null}
        </div> : stage === 0 ? working(0) : null}
      </AnalysisStage>
      <AnalysisStage title={zh ? "公司调研" : "Company research"} icon={Globe} active={stage === 1} complete={Boolean(company)}>
        {stage === 1 ? <>
          {working(1)}
          {query ? <p key={query} className={`truncate text-muted-foreground ${reveal}`} title={query} data-no-translate>{query}</p> : null}
        </> : null}
        {company ? <div className={reveal}><SummaryCompanyResearch company={company} zh={zh} /></div> : null}
        {sources.length ? <div className={`mt-2 ${reveal}`}><SourceList sources={sources} live={stage === 1} compact /></div> : null}
      </AnalysisStage>
      <AnalysisStage title={zh ? "产品匹配" : "Product matches"} icon={PackageSearch} active={stage === 2} complete={Boolean(products)}>
        {products ? <div className={reveal}><SummaryProducts matches={products} sources={sources} zh={zh} /></div> : stage === 2 ? working(2) : null}
      </AnalysisStage>
      <AnalysisStage title={zh ? "建议下一步" : "Suggested next step"} icon={ClipboardList} active={stage === 3} complete={Boolean(summary)}>
        {summary ? <p className={`rounded-lg border border-ai-border border-l-2 border-l-ai-accent/65 bg-ai-soft/65 px-2.5 py-2 ${reveal}`} data-no-translate>{summary.nextStep}</p> : stage === 3 ? working(3) : null}
      </AnalysisStage>
    </ol>
  </>;
}

type AnalysisRun = {
  context: string;
  language: string;
  attempt: number;
  scheduleFollowUp: boolean;
  progress?: EmailSummaryProgress;
  summary?: EmailSummary;
  error?: string | AiFailureDiagnostic;
};

type SaveState = { summary: EmailSummary; saving?: boolean; error?: string };

export function EmailAiSummary({ context, configured, ready, autoAnalyze, currentFollowUpAt, onAnalyzed, scheduleFollowUp = true }: {
  context: string;
  configured: boolean;
  ready: boolean;
  autoAnalyze: boolean;
  currentFollowUpAt: string | null;
  onAnalyzed: (summary: EmailSummary) => Promise<void>;
  scheduleFollowUp?: boolean;
}) {
  const { language } = useLanguage();
  const zh = language === "zh-CN";
  const [attempt, setAttempt] = useState(0);
  const [latest, setLatest] = useState<AnalysisRun | null>(null);
  const [saveState, setSaveState] = useState<SaveState | null>(null);
  const shouldAnalyze = configured && ready && (autoAnalyze || attempt > 0);
  const run = shouldAnalyze && latest?.context === context && latest.language === language && latest.attempt === attempt && latest.scheduleFollowUp === scheduleFollowUp
    ? latest
    : null;
  const { summary, progress, error } = run ?? {};
  const saving = saveState?.summary === summary && Boolean(saveState?.saving);
  const saveError = saveState?.summary === summary ? saveState?.error : undefined;
  const loading = shouldAnalyze && !summary && !error;
  const getRequest = useEffectEvent(() => JSON.stringify({ ...JSON.parse(context), currentFollowUpAt, language }));
  const saveAnalysis = useEffectEvent((output: EmailSummary) => onAnalyzed(output));
  const retry = () => setAttempt(value => value + 1);

  useEffect(() => {
    if (!shouldAnalyze) return;
    let active = true;
    let latestProgress: EmailSummaryProgress | undefined;
    const identity = { context, language, attempt, scheduleFollowUp };
    async function generate() {
      // React can replay an effect before issuing a request.
      await Promise.resolve();
      if (!active) return;
      try {
        const result = await requestEmailSummary(getRequest(), false, undefined, progress => {
          if (active) {
            latestProgress = progress;
            setLatest({ ...identity, progress });
          }
        });
        if (!active) return;
        const output = result.summary;
        setLatest({ ...identity, summary: output });
        if (!result.cached && scheduleFollowUp) {
          setSaveState({ summary: output, saving: true });
          try {
            await saveAnalysis(output);
            if (active) setSaveState({ summary: output });
          } catch (error) {
            if (active) setSaveState({ summary: output, error: error instanceof Error ? error.message : "Unable to save the AI follow-up." });
          }
        }
      } catch (error) {
        if (!active) return;
        const response = error instanceof ResearchResponseError ? error : null;
        const body = response?.body;
        const diagnostic = body && typeof body === "object" && "diagnostic" in body ? readAiFailureDiagnostic(body.diagnostic) : undefined;
        const failure = diagnostic ?? (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
          ? createAiFailureDiagnostic("timeout")
          : error instanceof TypeError ? createAiFailureDiagnostic("network")
          : error instanceof Error ? error.message : "Unable to analyze this conversation. Please try again.");
        const accessLost = response && [401, 403, 404].includes(response.status);
        setLatest({ ...identity, progress: accessLost ? undefined : latestProgress, error: failure });
      }
    }
    void generate();
    return () => { active = false; };
  }, [context, shouldAnalyze, attempt, language, scheduleFollowUp]);

  async function retrySaving() {
    if (!summary) return;
    setSaveState({ summary, saving: true });
    try {
      await onAnalyzed(summary);
      setSaveState({ summary });
    } catch (error) {
      setSaveState({ summary, error: error instanceof Error ? error.message : "Unable to save the AI follow-up." });
    }
  }

  const waiting = zh ? "正在等待邮件加载后进行分析。" : "Waiting for the message to load before analysis.";
  return <section className="mx-6 mb-6 overflow-hidden rounded-2xl border border-ai-border bg-(--ai-canvas) text-card-foreground shadow-[0_10px_24px_-16px_var(--ai-border)]" aria-labelledby="email-ai-summary">
    <header className="flex items-center gap-2.5 border-b border-ai-border bg-[linear-gradient(105deg,var(--ai-shell),var(--ai-soft)_75%,transparent)] px-3.5 py-2.5">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-xl border border-ai-border bg-card shadow-sm shadow-ai-accent/10">
        <AiIcon state={loading ? "thinking" : "idle"} className="size-5" />
      </span>
      <h3 id="email-ai-summary" className="text-sm font-semibold text-ai-foreground">{zh ? "AI 摘要" : "AI summary"}</h3>
    </header>
    <div className="bg-[radial-gradient(ellipse_at_top_right,var(--ai-glow),transparent_15rem)] p-3.5">
      {!configured ? <AiFailure diagnostic={createAiFailureDiagnostic("configuration")} />
        : !autoAnalyze && attempt === 0 ? <div className="space-y-3">
          <p className="text-xs leading-5 text-muted-foreground">{zh ? "此发件人尚未关联到企业列表中的公司。您可以按需分析此对话。" : "This sender is not linked to a company in your Companies list. Analyze this conversation when needed."}</p>
          <button type="button" disabled={!ready} onClick={retry} className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold text-ai-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">
            <AiIcon />{zh ? "使用 AI 分析" : "Analyze with AI"}
          </button>
          {!ready ? <p className="text-xs leading-5 text-muted-foreground">{waiting}</p> : null}
        </div>
        : !ready ? <p className="text-xs leading-5 text-muted-foreground">{waiting}</p>
        : loading || summary || progress ? <AnalysisTimeline summary={summary} progress={progress} loading={loading} zh={zh} /> : null}
      {error ? typeof error === "string" ? <div className={progress ? "mt-3" : undefined}>
        <NotificationToast tone="error"><p className="text-xs leading-5 text-muted-foreground">{error}</p>
          <button type="button" onClick={retry} className="mt-2 text-xs font-semibold text-ai-foreground hover:underline">{zh ? "重试" : "Try again"}</button>
        </NotificationToast>
      </div> : <AiFailure diagnostic={error} className={progress ? "mt-3" : undefined} onRetry={retry} /> : null}
      {saveError ? <NotificationToast tone="error"><p className="text-xs leading-5 text-destructive">The summary is ready, but the follow-up could not be saved: {saveError}</p><button type="button" disabled={saving} onClick={() => void retrySaving()} className="mt-2 text-xs font-semibold text-ai-foreground hover:underline disabled:opacity-40">Retry saving follow-up</button></NotificationToast> : null}
      {saving ? <p role="status" className="mt-3 text-xs text-muted-foreground">{zh ? "正在保存跟进…" : "Saving follow-up…"}</p> : null}
      {scheduleFollowUp && summary ? <p className="mt-4 text-xs leading-4 text-muted-foreground">Follow-up scheduled automatically when needed</p> : null}
    </div>
  </section>;
}
