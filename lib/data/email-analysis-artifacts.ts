import "server-only";
import { randomUUID } from "node:crypto";
import type { WorkspaceViewer } from "../auth.ts";
import { EmailSummaryPendingError, type SavedEmailSummary } from "../ai/email-summary-cache.ts";
import { createSupabaseAdmin } from "../supabase/admin.ts";
import { withWorkspaceViewer } from "../workspace-context.ts";

type ArtifactKey = {
  companyId: string;
  kind: "summary" | "research" | "company_findings";
  scopeKey: string;
  key: string;
};

const pending = new Map<string, Promise<SavedEmailSummary>>();

/** Callers verify the viewer and derive both hashes from server-authorized input. */
export function savedEmailAnalysisArtifact(
  viewer: WorkspaceViewer,
  { companyId, kind, scopeKey, key }: ArtifactKey,
  generate: (hasPrior: boolean) => Promise<string>,
  validate: (output: string) => unknown,
  shouldSave?: (output: string) => boolean,
): Promise<SavedEmailSummary> {
  const pendingKey = JSON.stringify([viewer.workspaceId, companyId, kind, scopeKey, key]);
  const existing = pending.get(pendingKey);
  if (existing) return existing;

  const work = withWorkspaceViewer(viewer, async () => {
    const db = createSupabaseAdmin();
    const table = () => db.from("email_analysis_artifacts");
    const read = async (): Promise<SavedEmailSummary | null> => {
      const { data } = await table().select("output,generated_at").eq("company_id", companyId).eq("kind", kind)
        .eq("scope_hash", scopeKey).eq("input_hash", key).maybeSingle().throwOnError();
      if (!data?.output || !data.generated_at) return null;
      try { validate(data.output); }
      catch { return null; }
      return { output: data.output, generatedAt: data.generated_at, cached: true };
    };

    const saved = await read();
    if (saved) return saved;

    await table().upsert({ company_id: companyId, kind, scope_hash: scopeKey, input_hash: key }, {
      onConflict: "workspace_id,company_id,kind,input_hash", ignoreDuplicates: true,
    }).throwOnError();
    const token = randomUUID();
    const now = new Date();
    const { data: claim } = await table().update({ lease_token: token, lease_until: new Date(now.getTime() + 130_000).toISOString() })
      .eq("company_id", companyId).eq("kind", kind).eq("scope_hash", scopeKey).eq("input_hash", key)
      .or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`).select("input_hash").maybeSingle().throwOnError();
    if (!claim) throw new EmailSummaryPendingError();

    try {
      const latest = await read();
      if (latest) return latest;

      let hasPrior = false;
      if (kind === "summary") {
        const { data: prior } = await table().select("input_hash").eq("company_id", companyId).eq("kind", kind)
          .eq("scope_hash", scopeKey).neq("input_hash", key).not("generated_at", "is", null).limit(1).maybeSingle().throwOnError();
        hasPrior = Boolean(prior);
      }
      const output = await generate(hasPrior);
      validate(output);
      const generatedAt = new Date().toISOString();
      if (!shouldSave || shouldSave(output)) {
        const { data: completed } = await table().update({ output, generated_at: generatedAt })
          .eq("company_id", companyId).eq("kind", kind).eq("scope_hash", scopeKey).eq("input_hash", key)
          .eq("lease_token", token).select("input_hash").maybeSingle().throwOnError();
        if (!completed) throw new Error("The email analysis lease expired. Please reload the saved analysis.");
      }
      return { output, generatedAt, cached: false };
    } finally {
      await table().update({ lease_token: null, lease_until: null }).eq("company_id", companyId).eq("kind", kind)
        .eq("scope_hash", scopeKey).eq("input_hash", key).eq("lease_token", token).throwOnError();
    }
  });

  pending.set(pendingKey, work);
  void work.finally(() => { if (pending.get(pendingKey) === work) pending.delete(pendingKey); }).catch(() => {});
  return work;
}
