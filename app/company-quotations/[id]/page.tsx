import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireWorkspaceMember } from "@/lib/auth";
import { quotationDetail, QuotationError } from "@/lib/data/quotations";
import { getWorkspaceLogo } from "@/lib/data/workspace-logo";
import { QuotationWorkspace } from "@/components/quotation-workspace";

export const metadata: Metadata = { title: "Quotation" };
export default async function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager", "viewer"]);
  let detail;
  try { detail = await quotationDetail(id, viewer); }
  catch (error) { if (error instanceof QuotationError && [400, 404].includes(error.status)) notFound(); throw error; }
  const logo = await getWorkspaceLogo(viewer.workspaceId).catch(() => null);
  return <QuotationWorkspace key={id} initialDetail={detail} workspaceLogo={logo} workspaceName={viewer.workspaceName} />;
}
