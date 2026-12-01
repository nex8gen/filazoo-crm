import type { WorkspaceViewer } from "@/lib/auth";
import { getAiSettings } from "@/lib/data/ai-settings";
import { withWorkspaceViewer } from "@/lib/workspace-context";
import { AiSettingsForm } from "../ai-settings-form";
import { Suspense } from "react";
import { getAiUsageSettings } from "@/lib/data/ai-usage-settings";
import { AiUsageSettingsForm } from "../ai-usage-settings-form";
import { AiAvailabilityPanel } from "../ai-availability-panel";

async function UsageLimits({ viewer }: { viewer: WorkspaceViewer }) {
  const result = await withWorkspaceViewer(viewer, () => getAiUsageSettings(viewer.id).then(data => ({ data, error: "" })).catch(() => ({ data: null, error: "AI usage controls are unavailable. Refresh or ask your administrator to check the usage configuration." })));
  return result.data ? <AiUsageSettingsForm initial={result.data} viewerId={viewer.id} /> : <section id="ai-usage-controls" aria-labelledby="ai-usage-unavailable" className="settings-panel space-y-2 p-5"><h2 id="ai-usage-unavailable" className="text-sm font-medium">AI usage unavailable</h2><p role="status" className="text-sm text-muted-foreground">{result.error}</p></section>;
}

export async function AiSection({ viewer }: { viewer: WorkspaceViewer }) {
  const canManage = viewer.role === "admin";
  const settings = await withWorkspaceViewer(viewer, () => getAiSettings()).catch(() => null);
  return <div className="settings-content settings-section-enter !max-w-3xl space-y-5">
    {canManage ? <nav aria-label="AI settings sections" className="settings-section-links"><a href="#ai-availability">AI availability</a><a href="#ai-policy">Access and behavior</a><a href="#ai-usage-controls">AI credits and usage</a></nav> : null}
    {canManage ? <AiAvailabilityPanel key={viewer.workspaceId} /> : null}
    <section id="ai-policy" aria-label="AI access and behavior">
      {settings ? <AiSettingsForm initial={settings} canManage={canManage} /> : <p role="status" className="settings-panel p-5 text-sm text-muted-foreground">AI access settings are unavailable. Ask an administrator to check the workspace AI settings migration.</p>}
    </section>
    {canManage ? <Suspense fallback={<p role="status">Loading AI usage limits…</p>}><UsageLimits viewer={viewer} /></Suspense> : null}
  </div>;
}
