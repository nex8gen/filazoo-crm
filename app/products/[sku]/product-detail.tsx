import { notFound } from "next/navigation";
import { ProductDetail } from "@/components/products-catalog-v2";
import { requireWorkspaceMember } from "@/lib/auth";
import { workspaceHasFeature } from "@/lib/billing/feature-access";
import { listProducts } from "@/lib/data/crm";
import { getPortalDesign } from "@/lib/data/portal-design";
import { hasWebsiteCatalogProduct, websiteProductSegment } from "@/lib/data/website-catalog";
import { getWebsiteProductTemplateAssignment } from "@/lib/website-shared-content";
import { withWorkspaceViewer } from "@/lib/workspace-context";

export default async function ProductDetails({ params }: { params: Promise<{ sku: string }> }) {
  const viewer = await requireWorkspaceMember();
  const { sku } = await params;
  const { mode, products } = await listProducts([sku]);
  const product = products.find((item) => item.sku === sku);
  if (!product) notFound();
  const segment = viewer.role === "admin" && mode === "live" ? websiteProductSegment(product.sku) : undefined;
  const websiteTemplate = segment ? await withWorkspaceViewer(viewer, async () => {
    if (!await workspaceHasFeature(viewer.workspaceId, "website") || !await hasWebsiteCatalogProduct(viewer.workspaceId, product.sku)) return;
    const view = await getPortalDesign(viewer.workspaceName);
    return { ...getWebsiteProductTemplateAssignment(view, segment), revision: view.revision, published: Boolean(view.published) };
  }).catch(() => undefined) : undefined;
  return <ProductDetail product={product} mode={mode} websiteTemplate={websiteTemplate} />;
}
