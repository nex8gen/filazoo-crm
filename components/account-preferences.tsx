import { getViewer, getWorkspaceViewer, WorkspaceSessionUnavailableError } from "@/lib/auth";
import { defaultUserPreferences } from "@/lib/user-preferences";
import { PreferencesProvider } from "./preferences-provider";
import { WorkspaceMemoryProvider } from "./workspace-memory";
import { TableColumnsProvider } from "./table-columns-provider";
import { defaultTableColumns } from "@/lib/table-column-preferences";
import { WorkspaceNavigationProvider } from "./workspace-navigation";
import { WorkspaceSessionRecovery } from "./workspace-error-boundary";

export async function AccountPreferences({ children }: { children: React.ReactNode }) {
  let viewer, member;
  try {
    [viewer, member] = await Promise.all([getViewer(), getWorkspaceViewer()]);
  } catch (error) {
    if (!(error instanceof WorkspaceSessionUnavailableError)) throw error;
    console.warn(error.message);
    return <WorkspaceSessionRecovery />;
  }
  const scope = viewer ? `${viewer.id}:${member?.workspaceId ?? "none"}:${member?.role ?? "none"}` : "guest";
  return <WorkspaceMemoryProvider key={scope}><WorkspaceNavigationProvider accountId={viewer?.id}><PreferencesProvider initial={viewer?.preferences ?? defaultUserPreferences}><TableColumnsProvider initial={viewer?.tableColumns ?? defaultTableColumns}>{children}</TableColumnsProvider></PreferencesProvider></WorkspaceNavigationProvider></WorkspaceMemoryProvider>;
}
