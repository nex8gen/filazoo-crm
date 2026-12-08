"use client";

import { useEffect, useRef, useState } from "react";
import { previewWebsiteCatalog } from "@/app/customer-portal/actions";
import { portalEditorCatalogPage } from "@/lib/portal-editor-pages";
import { websiteCatalogSearch, type WebsiteCatalogPage } from "@/lib/website-catalog";

type CatalogView = { catalog: WebsiteCatalogPage; query?: string; skuOnly?: true };

export function useWebsiteCatalogPreview(initial: WebsiteCatalogPage | undefined, editorPage: string) {
  const [showcase, setShowcase] = useState<WebsiteCatalogPage>();
  const [catalogView, setCatalogView] = useState<CatalogView>();
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const requestId = useRef(0);
  const isCatalog = editorPage === portalEditorCatalogPage;
  const fullCatalog = catalogView?.catalog ?? initial;
  const onCatalogProduct = fullCatalog?.products.some(product => product.segment && editorPage === `${portalEditorCatalogPage}/${product.segment}`);
  const catalog = isCatalog || onCatalogProduct ? fullCatalog : showcase ?? initial;
  const query = isCatalog || onCatalogProduct ? catalogView?.query : undefined;
  const skuOnly = isCatalog || onCatalogProduct ? catalogView?.skuOnly : undefined;

  useEffect(() => () => { requestId.current++; }, []);

  function cancel() {
    requestId.current++;
    setStatus("idle");
  }

  async function load(page: number, inCatalog: boolean, search?: string, searchSkuOnly?: true) {
    const currentPage = inCatalog ? fullCatalog : showcase ?? initial;
    const currentSearch = inCatalog ? catalogView : undefined;
    if (page === currentPage?.page && search === currentSearch?.query && searchSkuOnly === currentSearch?.skuOnly) {
      if (status !== "idle") cancel();
      return;
    }
    const request = ++requestId.current;
    setStatus("loading");
    try {
      const result = await previewWebsiteCatalog(page, search, searchSkuOnly);
      if (request !== requestId.current) return;
      if (result.catalog) {
        if (inCatalog) setCatalogView({ catalog: result.catalog, query: search, skuOnly: searchSkuOnly });
        else setShowcase(result.catalog);
      }
      setStatus(result.catalog ? "idle" : "error");
    } catch {
      if (request === requestId.current) setStatus("error");
    }
  }

  return {
    catalog, query, skuOnly, status, cancel,
    loadPage: (page: number) => load(page, isCatalog, isCatalog ? query : undefined, isCatalog ? skuOnly : undefined),
    search: (value: string, searchSkuOnly?: boolean) => load(1, true, websiteCatalogSearch(value) || undefined, searchSkuOnly || undefined),
  };
}
