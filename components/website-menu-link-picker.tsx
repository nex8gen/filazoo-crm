"use client";

import { useId, useState } from "react";
import { ArrowLeft, BookOpen, ChevronRight, FileText, Home, Package, Search, UserRound } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useWebsiteCatalogPreview } from "@/components/use-website-catalog-preview";
import type { PortalWebsite } from "@/lib/portal-design";
import { portalEditorCatalogPage } from "@/lib/portal-editor-pages";
import { visibleWebsiteRoute } from "@/lib/portal-website-design";
import { websiteCatalogSearchLimit } from "@/lib/website-catalog";

type Destination = { label: string; link: string; hidden?: boolean };
type Group = "pages" | "products" | "blog";

function ProductDestinations({ select, preview }: { select: (destination: Destination) => void; preview: ReturnType<typeof useWebsiteCatalogPreview> }) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const { catalog, status, loadPage, search: searchCatalog } = preview;
  return <>
    <form className="flex gap-2" onSubmit={event => { event.preventDefault(); void searchCatalog(search); }}>
      <Input type="search" aria-label={t("Search products")} placeholder={t("Search products")} value={search} maxLength={websiteCatalogSearchLimit} onChange={event => setSearch(event.target.value)} />
      <Button type="submit" variant="outline" size="icon" aria-label={t("Search products")}><Search /></Button>
    </form>
    {status === "loading" && <p className="px-2 text-sm text-muted-foreground" role="status">{t("Loading products…")}</p>}
    {status === "error" && <p className="px-2 text-sm text-destructive" role="alert">{t("Unable to load website products. Try again.")}</p>}
    {catalog && status === "idle" && !catalog.products.length && <p className="px-2 text-sm text-muted-foreground">{t("No products found.")}</p>}
    <ul className="grid gap-0.5">
      {catalog?.products.flatMap(product => product.segment ? [<li key={product.segment}>
        <Button variant="ghost" type="button" className="h-auto min-h-9 w-full justify-start whitespace-normal text-left" data-no-translate onClick={() => select({ label: product.name || product.sku, link: `products/${product.segment}` })}>
          <Package />{product.name || product.sku}
        </Button>
      </li>] : [])}
    </ul>
    {catalog && (catalog.page > 1 || catalog.hasNextPage) && <div className="flex justify-between gap-2">
      <Button type="button" variant="outline" size="xs" disabled={status === "loading" || catalog.page <= 1} onClick={() => void loadPage(catalog.page - 1)}>{t("Previous")}</Button>
      <Button type="button" variant="outline" size="xs" disabled={status === "loading" || !catalog.hasNextPage} onClick={() => void loadPage(catalog.page + 1)}>{t("Next")}</Button>
    </div>}
  </>;
}

export function WebsiteMenuLinkPicker({ website, value, onChange, onPick }: {
  website: PortalWebsite; value: string; onChange: (value: string) => void; onPick: (destination: Destination) => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<Group | null>(null);
  const productPreview = useWebsiteCatalogPreview(undefined, portalEditorCatalogPage);
  const pages = website.pages.filter(page => page.id !== "home").map(page => ({ label: page.title, link: `pages/${page.id}`, hidden: !page.enabled }));
  const posts = (website.blogPosts ?? []).map(post => ({ label: post.title, link: `blog/${post.slug}`, hidden: !post.enabled }));
  const groups = [
    { id: "pages", label: "Pages", icon: FileText },
    { id: "products", label: "Products", icon: Package },
    { id: "blog", label: "Blog posts", icon: BookOpen },
  ] as const;
  function select(destination: Destination) {
    onPick(destination);
    setOpen(false);
  }
  function option(destination: Destination) {
    return <li key={destination.link}><Button variant="ghost" type="button" className="h-auto min-h-9 w-full justify-start whitespace-normal text-left" onClick={() => select(destination)}>
      <span className="min-w-0 wrap-break-word" data-no-translate>{destination.label}</span>
      {destination.hidden && <span className="text-xs text-muted-foreground">{t("Hidden")}</span>}
    </Button></li>;
  }
  return <div className="grid min-w-0 gap-1.5">
    <label htmlFor={id} className="text-sm font-medium">{t("Link")}</label>
    <div className="flex min-w-0 gap-1.5">
      <Input id={id} value={value} placeholder={t("Enter a URL or choose a destination")} maxLength={2000} spellCheck={false} onChange={event => onChange(event.target.value)} />
      <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setGroup(null); }}>
        <PopoverTrigger render={<Button type="button" size="icon" variant="outline" aria-label={t("Browse destinations")} />}><Search /></PopoverTrigger>
        <PopoverContent align="end" className="max-h-[min(var(--available-height),25rem)] w-80 max-w-[var(--available-width)] overflow-auto">
          {group ? <>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="icon-xs" aria-label={t("All destinations")} onClick={() => setGroup(null)}><ArrowLeft /></Button>
              <PopoverTitle>{t(groups.find(entry => entry.id === group)!.label)}</PopoverTitle>
            </div>
            {group === "products" ? <>
              <ul>{option({ label: t("Product catalog"), link: "products", hidden: !visibleWebsiteRoute(website, "products") })}</ul>
              <ProductDestinations select={select} preview={productPreview} />
            </> : <ul className="grid gap-0.5">
              {group === "pages" ? (pages.length ? pages.map(option) : <li className="px-2 text-sm text-muted-foreground">{t("No pages yet.")}</li>) : <>
                {option({ label: t("Blog home"), link: "blog", hidden: !visibleWebsiteRoute(website, "blog") })}
                {posts.map(option)}
              </>}
            </ul>}
          </> : <>
            <PopoverTitle className="px-2">{t("Website destinations")}</PopoverTitle>
            <div className="grid gap-0.5">
              <Button type="button" variant="ghost" className="justify-start" onClick={() => select({ label: t("Home page"), link: "home" })}><Home />{t("Home page")}</Button>
              {groups.map(({ id, label, icon: Icon }) => <Button key={id} type="button" variant="ghost" className="justify-start" onClick={() => {
                setGroup(id);
                if (id === "products") void productPreview.search("");
              }}><Icon />{t(label)}<ChevronRight className="ml-auto" /></Button>)}
              <Button type="button" variant="ghost" className="justify-start" onClick={() => select({ label: t("Customer account"), link: "account" })}><UserRound />{t("Customer account")}</Button>
            </div>
          </>}
        </PopoverContent>
      </Popover>
    </div>
  </div>;
}
