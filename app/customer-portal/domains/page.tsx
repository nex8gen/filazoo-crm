import { requireWorkspaceMember } from "@/lib/auth";
import { PortalDomainSettingsSection } from "@/components/portal-domain-settings-section";

export const metadata = { title: "Website domain" };
export default async function Page() {
  const viewer = await requireWorkspaceMember();
  return <PortalDomainSettingsSection viewer={viewer} />;
}
