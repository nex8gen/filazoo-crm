"use client";

import { useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Monitor, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PortalPagePicker } from "@/components/portal-page-picker";
import { PortalAccountEntryPreview } from "@/components/portal-account-entry-preview";
import { PortalWebsite } from "@/components/portal-website";
import { useWebsiteCatalogPreview } from "@/components/use-website-catalog-preview";
import { portalAccountEntryPage, portalEditorCatalogPage, portalEditorPageSections, portalEditorPageTemplateId, portalEditorPageTemplatePreview, portalEditorPreviewPage, portalEditorProduct, portalEditorProductTemplate, portalEditorProductTemplateId, portalEditorProductTemplatePreview, portalEditorWebsitePage } from "@/lib/portal-editor-pages";
import { portalPreviewData } from "@/lib/portal-preview";
import { portalWebsiteDesign, portalWebsiteEditorDesign, websiteProductTemplate, withWorkspaceWebsiteLogo } from "@/lib/portal-website-design";
import { portalWebsitePresentation } from "@/lib/portal-website-presentation";
import type { PortalDesign } from "@/lib/portal-design";
import type { WebsiteCatalogPage } from "@/lib/website-catalog";
import { websiteProductTemplateAssignment, websiteProductTemplateDefinition } from "@/lib/website-product-templates";

const PortalExperience = dynamic(() => import("@/components/portal-experience").then(module => module.PortalExperience), {
  loading: () => <div role="status" className="min-h-80 p-6 text-sm text-muted-foreground">Loading customer account…</div>,
});

export type PortalPreviewDevice = "desktop" | "mobile";

/** Uses the actual website/account renderers; preview mode never creates a customer session. */
export function PortalThemePreview({ name, design, workspaceLogo, catalog: initialCatalog, initialDevice = "desktop", onClose, children }: { name: string; design: PortalDesign; workspaceLogo?: string | null; catalog?: WebsiteCatalogPage; initialDevice?: PortalPreviewDevice; onClose: () => void; children?: ReactNode }) {
  const [page, setPage] = useState("website/home");
  const [accountMode, setAccountMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [device, setDevice] = useState(initialDevice);
  const { catalog, query, skuOnly, status, cancel, loadPage, search } = useWebsiteCatalogPreview(initialCatalog, page);
  const website = portalWebsiteEditorDesign(design);
  const previewDesign = withWorkspaceWebsiteLogo(design, workspaceLogo);
  const sections = portalEditorPageSections(design, website);
  const templatePage = portalEditorPageTemplatePreview(website, portalEditorPageTemplateId(page));
  const productTemplateId = portalEditorProductTemplateId(page);
  const previewProduct = portalEditorProductTemplatePreview(website, productTemplateId, catalog);
  const product = portalEditorProduct(catalog, page);
  const productAssignment = websiteProductTemplateDefinition(website, websiteProductTemplateAssignment(website, product?.segment));
  const previewPage = templatePage ? `pages/${templatePage.id}` : portalEditorPreviewPage(page, previewProduct);
  const starterPage = templatePage ?? (productTemplateId ? websiteProductTemplate(website, true, productTemplateId)
    : previewPage.startsWith("pages/") ? website.pages.find(item => item.id === previewPage.slice("pages/".length)) : undefined);
  function selectPage(next: string, mode: "sign-in" | "sign-up" = "sign-in") {
    if (next !== page) cancel();
    setAccountMode(mode);
    setPage(next);
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="ptl-preview-dialog">
      <DialogHeader className="ptl-preview-heading"><DialogTitle><span data-no-translate>{name}</span></DialogTitle><DialogDescription>Preview your website and customer account. Account pages show sample data.</DialogDescription></DialogHeader>
      <div className="ptl-preview-toolbar">
        <div className="ptl-preview-pages"><PortalPagePicker label="Preview page" value={product ? portalEditorProductTemplate(productAssignment?.id) : page} sections={sections} onChange={selectPage} /></div>
        <div className="ptl-device-toggle" role="group" aria-label="Preview size">
          <Button variant={device === "desktop" ? "secondary" : "ghost"} size="icon-sm" aria-label="Desktop preview" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}><Monitor /></Button>
          <Button variant={device === "mobile" ? "secondary" : "ghost"} size="icon-sm" aria-label="Mobile preview" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Smartphone /></Button>
        </div>
      </div>
      {status === "error" && <p className="px-4 py-2 text-sm text-destructive" role="status">Unable to load website products. Try again.</p>}
      <div className="ptl-preview-stage"><div className="ptl-preview-frame portal-website-theme" {...portalWebsitePresentation(design)} data-no-translate data-device={device}>
        {page.startsWith("website/")
          ? <PortalWebsite design={previewDesign} catalog={catalog} preview previewDevice={device} page={previewPage} starterPage={starterPage} product={previewProduct} productTemplateId={productTemplateId} catalogSearch={query} catalogSkuOnly={skuOnly} catalogLoading={status === "loading"}
            onCatalogPageChange={number => void loadPage(number)} onCatalogSearch={(value, skuOnly) => { selectPage(portalEditorCatalogPage); void search(value, skuOnly); }}
            onPageChange={next => selectPage(portalEditorWebsitePage(next, portalWebsiteDesign(design)), next === "account/sign-up" ? "sign-up" : "sign-in")} />
          : page === portalAccountEntryPage.id
            ? <PortalAccountEntryPreview design={previewDesign} initialMode={accountMode} onWebsiteHome={() => selectPage("website/home")} />
            : <PortalExperience data={portalPreviewData(previewDesign, workspaceLogo)} preview page={page} onPageChange={selectPage} onWebsiteHome={() => selectPage("website/home")} />}
      </div></div>
      <div className="ptl-preview-footer"><span>Changes are only visible to customers after publishing.</span><div>{children}<Button variant="outline" size="sm" onClick={onClose}>Close preview</Button></div></div>
    </DialogContent>
  </Dialog>;
}
