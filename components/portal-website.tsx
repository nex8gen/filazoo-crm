"use client";

import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import Image from "next/image";
import { ArrowLeft, ArrowRight, Building2, ChevronDown, Mail, MessageSquareMore, Package, Phone, Search, ShoppingCart, UserRound, X } from "lucide-react";
import type { PortalWebsitePage, WebsiteMenuItem } from "@/lib/portal-design";
import { defaultWebsiteNavigation, portalWebsiteDesign, visibleWebsiteNavigation, visibleWebsiteRoute, websiteCatalogLanding, websiteChatEnabled, websiteMenuHref, websiteMenuNavigation, websiteMenuRoute, websitePageIsVisible, websiteProductTemplate, websiteQuoteTarget, type PublicWebsiteDesign } from "@/lib/portal-website-design";
import { sanitizeWebsitePageContent } from "@/lib/website-page-content";
import { publicWebsiteBlocks, safeWebsiteLink, websiteBinding, websiteCatalogEditorialBlocks, websiteSectionBlocks } from "@/lib/portal-website-blocks";
import { portalWebsitePresentation, portalWebsiteText } from "@/lib/portal-website-presentation";
import { variantSwatch } from "@/lib/product-variants";
import { websiteCatalogSearch, websiteCatalogSearchLimit, websiteSectionUsesCatalog, type WebsiteCatalogPage, type WebsiteCatalogProduct } from "@/lib/website-catalog";
import { websiteProductRouteSegment, websiteRoutePattern } from "@/lib/portal-website-routes";
import { resolveWebsitePageLayout, websitePageArticleLayout } from "@/lib/website-page-templates";
import { websiteProductTemplateAssignment } from "@/lib/website-product-templates";
import { PortalWebsiteElements, PortalWebsiteSlideshow } from "@/components/portal-website-elements";
import { WebsiteChat } from "@/components/website-chat";
import { WebsiteQuoteCart, useWebsiteQuoteCart } from "@/components/portal-website-quote-cart";
import "./portal-website.css";

export type PortalWebsiteSectionArea = "global" | "page" | "product";

type WebsiteText = (text: Parameters<typeof portalWebsiteText>[1]) => string;
type CatalogPreviewOrigin = { page: string; segment: string; sectionId: string; scrollTop: number };

type WebsiteMenuBranchProps = {
  item: WebsiteMenuItem;
  submenuLabel: string;
  renderLink: (item: WebsiteMenuItem) => ReactNode;
};

function WebsiteMenuBranch({ item, submenuLabel, renderLink }: WebsiteMenuBranchProps) {
  const [open, setOpen] = useState(false);
  const submenuId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const link = renderLink(item);
  const children = item.children ?? [];

  return <li className="pws-menu-item" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    }
  }}>
    <div className="pws-menu-row">
      {link && <span>{link}</span>}
      {children.length > 0 && <button type="button" ref={toggle} className="pws-menu-toggle" aria-expanded={open} aria-controls={submenuId}
        aria-label={link ? `${submenuLabel} ${item.label}` : undefined} onClick={() => setOpen(!open)}>
        {!link && item.label}<ChevronDown aria-hidden="true" />
      </button>}
    </div>
    {children.length > 0 && <ul id={submenuId} className="pws-menu-sublist" hidden={!open}>
      {children.map(child => <WebsiteMenuBranch key={child.id} item={child} submenuLabel={submenuLabel} renderLink={renderLink} />)}
    </ul>}
  </li>;
}

function CatalogProductImage({ product, detail = false }: { product: WebsiteCatalogProduct; detail?: boolean }) {
  const [failedUrl, setFailedUrl] = useState("");
  return <div className="pws-catalog-image">
    {product.imageUrl && failedUrl !== product.imageUrl
      ? <Image src={product.imageUrl} alt={product.name} fill unoptimized referrerPolicy="no-referrer" sizes={detail ? "(max-width: 650px) 100vw, 50vw" : "(max-width: 940px) 50vw, 25vw"} onError={() => setFailedUrl(product.imageUrl)} />
      : <Package aria-hidden="true" />}
  </div>;
}

function CatalogProductSpecs({ product, t }: { product: WebsiteCatalogProduct; t: WebsiteText }) {
  return (product.diameter || product.weight) ? <dl className="pws-catalog-specs">
    {product.diameter && <div><dt>{t("Diameter")}</dt><dd>{product.diameter}</dd></div>}
    {product.weight && <div><dt>{t("Weight")}</dt><dd>{product.weight}</dd></div>}
  </dl> : null;
}

function CatalogProductColors({ colors, detail = false, t }: { colors: string[]; detail?: boolean; t: WebsiteText }) {
  const swatches = detail ? colors : colors.slice(0, 6);
  const moreColors = colors.slice(swatches.length);
  return swatches.length ? <ul className="pws-catalog-colors" aria-label={t("Colors")}>
    {swatches.map(color => {
      const hex = /^#[\da-f]{6}$/i.test(color) ? color : variantSwatch({ name: color });
      return <li key={color} title={color}>
        {hex && <span className="pws-catalog-swatch" style={{ backgroundColor: hex }} aria-hidden="true" />}
        <span className={detail ? undefined : hex ? "sr-only" : "pws-catalog-color-label"}>{color}</span>
      </li>;
    })}
    {moreColors.length > 0 && <li title={moreColors.join(", ")}><span aria-hidden="true">+{moreColors.length}</span><span className="sr-only">{moreColors.join(", ")}</span></li>}
  </ul> : null;
}

function CatalogProductDetail({ product, back, quoteAction, t, focusHeading, editHandle, selected, onClick }: {
  product: WebsiteCatalogProduct; back: ReactNode; quoteAction: (product: WebsiteCatalogProduct) => ReactNode; t: WebsiteText; focusHeading: boolean;
  editHandle?: ReactNode; selected?: boolean; onClick?: (event: MouseEvent<HTMLElement>) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) heading.current?.focus({ preventScroll: true });
  }, [focusHeading, product.sku]);
  return <article className="pws-section pws-product-detail pws-editable" data-selected={selected || undefined} onClick={onClick}>
    {editHandle}
    <div className="pws-section-copy">
      {back}
      <div className="pws-product-detail-grid">
        <div className="pws-product-detail-copy">
          {product.material && <span className="pws-catalog-material">{product.material}</span>}
          <h1 ref={heading} tabIndex={focusHeading ? -1 : undefined}>{product.name}</h1>
          <p className="pws-product-detail-sku">{t("SKU")} {product.sku}</p>
          <CatalogProductSpecs product={product} t={t} />
          {product.colors.length > 0 && <div>
            <h2>{t("Colors")}</h2>
            <CatalogProductColors colors={product.colors} detail t={t} />
          </div>}
          {quoteAction(product)}
        </div>
        <CatalogProductImage key={product.sku} product={product} detail />
      </div>
    </div>
  </article>;
}

function CatalogCards({ catalog, catalogSearch, catalogSkuOnly, catalogUnavailable, catalogLoading, onCatalogPageChange, sectionId, preview, thumbnail, showEmpty, quoteAction, productLink, t }: {
  catalog: WebsiteCatalogPage; catalogSearch?: string; catalogSkuOnly?: boolean; catalogUnavailable?: boolean; sectionId: string; preview: boolean; thumbnail: boolean;
  catalogLoading?: boolean; onCatalogPageChange?: (page: number) => void;
  showEmpty: boolean; quoteAction: (product: WebsiteCatalogProduct) => ReactNode; t: WebsiteText;
  productLink: (product: WebsiteCatalogProduct, sectionId: string) => ReactNode;
}) {
  const hasPrevious = catalog.page > 1;
  const pageHref = (page: number) => {
    const params = new URLSearchParams({ productsPage: String(page) });
    if (catalogSearch) params.set("q", catalogSearch);
    if (catalogSkuOnly) params.set("sku", "1");
    return `?${params}#section-${sectionId}`;
  };
  function paginationLink(page: number, direction: "prev" | "next", label: ReactNode) {
    return preview ? <button type="button" disabled={catalogLoading} onClick={() => onCatalogPageChange?.(page)}>{label}</button>
      : <a rel={direction} href={pageHref(page)}>{label}</a>;
  }

  if (catalogUnavailable) return <p className="pws-body">{t("The product catalog is temporarily unavailable.")}</p>;

  return <>
    {catalog.products.length > 0 ? <ul className="pws-catalog-grid" aria-label={t("Product catalog")}>{catalog.products.slice(0, thumbnail ? 4 : undefined).map(product =>
      <li key={product.sku} className="pws-catalog-item">
        <article className="pws-catalog-card">
          <CatalogProductImage product={product} />
          <div className="pws-catalog-copy">
            <header>
              <h3>{thumbnail ? product.name : productLink(product, sectionId)}</h3>
              <p className="pws-catalog-sku">{t("SKU")} {product.sku}</p>
            </header>
            <CatalogProductSpecs product={product} t={t} />
            <CatalogProductColors colors={product.colors} t={t} />
            {quoteAction(product)}
          </div>
        </article>
      </li>
    )}</ul> : (preview || hasPrevious || showEmpty) && <p className="pws-body">{t(catalogSearch ? "No products match your search." : "No active products to display.")}</p>}
    {!thumbnail && (!preview || onCatalogPageChange) && (hasPrevious || catalog.hasNextPage) && <nav className="pws-catalog-pagination" aria-label={t("Product catalog pages")} aria-busy={catalogLoading || undefined}>
      {hasPrevious && paginationLink(catalog.page - 1, "prev", <><ArrowLeft aria-hidden="true" />{t("Previous page")}</>)}
      {catalog.hasNextPage && paginationLink(catalog.page + 1, "next", <>{t("Next page")}<ArrowRight aria-hidden="true" /></>)}
    </nav>}
  </>;
}

function CatalogSearch({ action, query, skuOnly, header = false, disabled, loading, onSearch, t }: {
  action: string; query?: string; skuOnly?: boolean; header?: boolean; disabled?: boolean; loading?: boolean;
  onSearch?: (query: string, skuOnly?: boolean) => void; t: WebsiteText;
}) {
  const inputId = useId();
  const mode = useRef<HTMLInputElement>(null);
  const clearLabel = t("Clear search");
  const clear = header ? <X aria-hidden="true" /> : clearLabel;
  const clearSearch = query && (onSearch
    ? <button type="button" className="pws-header-clear" aria-label={clearLabel} onClick={() => onSearch("", mode.current?.checked || undefined)} disabled={disabled}>{clear}</button>
    : <a className={header ? "pws-header-clear" : undefined} href={skuOnly ? `${action}?sku=1` : action} aria-label={clearLabel}>{clear}</a>);
  return <form action={action} method="get" role="search" className={header ? "pws-header-search" : "pws-catalog-search"} aria-busy={loading || undefined}
    onSubmit={onSearch || disabled ? event => {
      event.preventDefault();
      const searchInput = event.currentTarget.querySelector<HTMLInputElement>('input[name="q"]');
      if (!disabled) onSearch?.(websiteCatalogSearch(searchInput?.value), mode.current?.checked || undefined);
    } : undefined}>
    <label htmlFor={inputId} className={header ? "sr-only" : undefined}>{t("Search products")}</label>
    <div className="pws-search-field">
      <input key={query} id={inputId} name="q" type="search" defaultValue={query} maxLength={websiteCatalogSearchLimit} placeholder={t("Product name, SKU, or material")} disabled={disabled} />
      {header && clearSearch}
      <button type="submit" className="pws-button" aria-label={t("Search products")} disabled={disabled}><Search aria-hidden="true" /></button>
    </div>
    <label className="pws-sku-mode"><input key={String(skuOnly)} ref={mode} type="checkbox" name="sku" value="1" defaultChecked={skuOnly} disabled={disabled} />
      <span>{t("Part number search")}</span>
    </label>
    {!header && clearSearch}
  </form>;
}

export function PortalWebsite({ design, page = "home", preview = false, previewDevice, thumbnail = false, basePath = "", workspaceKey = basePath, accountSignedIn = false, starterPage, catalog, catalogSearch, catalogSkuOnly, catalogUnavailable, catalogLoading, onCatalogPageChange, onCatalogSearch, catalogReturn, product, productTemplateId, quoteProduct, onPageChange, selectedSection, selectedSectionArea, onSectionSelect, selectedElement, onElementSelect }: {
  design: PublicWebsiteDesign; page?: string; preview?: boolean; thumbnail?: boolean; basePath?: string; starterPage?: PortalWebsitePage; catalog?: WebsiteCatalogPage; product?: WebsiteCatalogProduct; onPageChange?: (page: string) => void;
  previewDevice?: "desktop" | "mobile";
  workspaceKey?: string; accountSignedIn?: boolean; catalogSearch?: string; catalogSkuOnly?: boolean; catalogUnavailable?: boolean; catalogLoading?: boolean;
  onCatalogPageChange?: (page: number) => void; onCatalogSearch?: (query: string, skuOnly?: boolean) => void;
  catalogReturn?: string; quoteProduct?: WebsiteCatalogProduct;
  productTemplateId?: string;
  selectedSection?: string; selectedSectionArea?: PortalWebsiteSectionArea; onSectionSelect?: (id: string, area: PortalWebsiteSectionArea) => void;
  selectedElement?: { sectionId: string; path: number[] }; onElementSelect?: (sectionId: string, path: number[]) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const siteHeader = useRef<HTMLDivElement>(null);
  const origin = useRef<CatalogPreviewOrigin | undefined>(undefined);
  const returnFocus = useRef<CatalogPreviewOrigin | undefined>(undefined);
  const [previewQuote, setPreviewQuote] = useState<WebsiteCatalogProduct>();
  const [cartOpen, setCartOpen] = useState(false);
  const cart = useWebsiteQuoteCart(workspaceKey, preview || thumbnail);
  const previewSegment = preview && !thumbnail ? websiteProductRouteSegment(page) : undefined;
  const previewProduct = previewSegment ? catalog?.products.find(item => item.segment === previewSegment) : undefined;
  useEffect(() => {
    if (origin.current?.segment !== previewSegment) origin.current = undefined;
    if (previewSegment && surface.current) surface.current.scrollTop = 0;
  }, [previewSegment]);
  const detailProduct = product ?? previewProduct;
  const website = portalWebsiteDesign(design);
  const presentation = portalWebsitePresentation(design);
  const t: WebsiteText = text => portalWebsiteText(presentation.lang, text);
  const pageId = page === "home" ? "home" : page.startsWith("pages/") ? page.slice("pages/".length) : undefined;
  const catalogLanding = websiteCatalogLanding(website);
  const catalogIndex = page === "products" && Boolean(catalogLanding);
  const catalogPage = catalogLanding && (["category", "products"].includes(catalogLanding.id) ? catalogLanding : {
    ...catalogLanding, title: t("Products"), sections: catalogLanding.sections.filter(websiteSectionUsesCatalog),
  });
  const selectedPage = detailProduct ? websiteProductTemplate(website, preview, productTemplateId ?? websiteProductTemplateAssignment(website, detailProduct.segment))
    : catalogIndex ? catalogPage
      : (preview && starterPage?.id === pageId ? starterPage : website.pages.find(item => item.id === pageId && (preview || websitePageIsVisible(item))));
  const current = selectedPage && (!detailProduct && !catalogIndex ? resolveWebsitePageLayout(website, selectedPage) : selectedPage);
  const pageBody = current?.bodyHtml && !detailProduct && !catalogIndex ? sanitizeWebsitePageContent(current.bodyHtml) : "";
  const hasPageSections = current?.sections.some(section => section.enabled);
  const showPageContent = current && !detailProduct && !catalogIndex && (pageBody || (!preview && !hasPageSections));
  const catalogHeading = catalogIndex && !current?.sections.some(section => section.type === "hero" && section.enabled
    && section.style?.desktopVisible !== false && section.style?.mobileVisible !== false);
  const catalogSectionId = catalogIndex ? current?.sections.find(websiteSectionUsesCatalog)?.id : undefined;
  const blogPosts = website.blogPosts?.filter(post => post.enabled) ?? [];
  const blogIndex = page === "blog" && (preview || blogPosts.length > 0);
  const blogPost = page.startsWith("blog/") ? website.blogPosts?.find(post => (preview || post.enabled) && post.slug === page.slice("blog/".length)) : undefined;
  const { header, footer } = website;
  const storefrontHeader = Boolean(catalogLanding && header?.enabled !== false);
  const chatEnabled = websiteChatEnabled(website);
  const chatPage = page === "chat" && (preview || chatEnabled);
  const stickyStorefrontHeader = storefrontHeader && header?.sticky;
  const showQuoteCart = storefrontHeader && header?.showQuoteCart !== false && !thumbnail;
  useEffect(() => {
    const websiteElement = surface.current;
    const headerElement = siteHeader.current;
    if (!stickyStorefrontHeader || !websiteElement || !headerElement || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      websiteElement.style.setProperty("--pws-sticky-header-height", `${Math.ceil(headerElement.getBoundingClientRect().height)}px`);
    });
    observer.observe(headerElement);
    return () => {
      observer.disconnect();
      websiteElement.style.removeProperty("--pws-sticky-header-height");
    };
  }, [stickyStorefrontHeader]);
  const announcement = website.announcement ?? design.announcement;
  const headerBrand = header?.brandName ?? design.brandName;
  const desktopLogo = header?.logoUrl ?? design.logoUrl;
  const mobileLogo = header?.mobileLogoUrl || desktopLogo;
  const desktopLogoWidth = header?.logoWidth ?? 150;
  const mobileLogoWidth = header?.mobileLogoWidth ?? desktopLogoWidth;
  const footerBrand = footer?.brandName ?? design.brandName;
  const footerText = footer?.text ?? design.footer;
  const footerEmail = footer?.supportEmail ?? design.supportEmail;
  const quoteTarget = websiteQuoteTarget(website);
  const requestedProduct = quoteProduct ?? (preview && page === quoteTarget?.route ? previewQuote : undefined);
  const contactSection = requestedProduct && current?.sections.find(section => section.id === quoteTarget?.sectionId);
  const contactEmail = current && contactSection && websiteBinding(publicWebsiteBlocks(websiteSectionBlocks(contactSection, {
    brandName: design.brandName, supportEmail: design.supportEmail, pages: website.pages, pageId: current.id,
  })), "email");
  const emailLink = safeWebsiteLink(`mailto:${design.supportEmail || (footer?.showEmail !== false ? footerEmail : "")}`);
  const quoteEmail = contactEmail?.link.startsWith("mailto:") ? safeWebsiteLink(contactEmail.link) ?? emailLink : emailLink;
  const navigation = website.navigation ?? defaultWebsiteNavigation(website, { home: t("Home"), blog: t("Blog"), products: t("Products") });
  const headerLinks = websiteMenuNavigation(website, "header", navigation);
  const mobileHeaderLinks = websiteMenuNavigation(website, "mobile", navigation);
  const footerLinks = visibleWebsiteNavigation(websiteMenuNavigation(website, "footer", navigation), website);
  const selectSection = preview ? onSectionSelect : undefined;
  function linkHref(link: string) {
    return !preview && websiteRoutePattern.test(link) && !visibleWebsiteRoute(website, link) ? undefined : safeWebsiteLink(link, basePath);
  }
  function destination(id: string, children: ReactNode, className = "", label?: string, fragment?: string) {
    if (preview && websiteRoutePattern.test(id)) return <button type="button" className={className} aria-label={label} onClick={event => {
      setPreviewQuote(undefined);
      onPageChange?.(id);
      const websiteElement = event.currentTarget.closest(".portal-website");
      if (fragment && websiteElement) requestAnimationFrame(() => {
        const target = websiteElement.ownerDocument.getElementById(fragment);
        if (target && websiteElement.contains(target)) target.scrollIntoView?.();
      });
    }}>{children}</button>;
    const href = linkHref(id);
    return href ? <a className={className} href={fragment ? `${href}#${fragment}` : href} aria-label={label}>{children}</a> : <span className={className}>{children}</span>;
  }
  function productLink(item: WebsiteCatalogProduct, sectionId: string) {
    const segment = item.segment;
    if (!segment) return item.name;
    const route = `products/${segment}`;
    if (preview && onPageChange) return <button type="button" className="pws-catalog-product-link" ref={node => {
      const target = returnFocus.current;
      if (!node || target?.segment !== segment || target.sectionId !== sectionId || target.page !== page) return;
      returnFocus.current = undefined;
      if (surface.current) surface.current.scrollTop = target.scrollTop;
      node.focus({ preventScroll: true });
    }} onClick={() => {
      origin.current = { page, segment, sectionId, scrollTop: surface.current?.scrollTop ?? 0 };
      onPageChange(route);
    }}>{item.name}</button>;
    const params = new URLSearchParams({ from: page, section: sectionId });
    if (catalog && catalog.page > 1) params.set("productsPage", String(catalog.page));
    if (catalogSearch) params.set("q", catalogSearch);
    if (catalogSkuOnly) params.set("sku", "1");
    return preview ? item.name : <a className="pws-catalog-product-link" href={`${basePath}/${route}?${params}`}>{item.name}</a>;
  }
  function returnToCatalog() {
    const target = origin.current;
    returnFocus.current = target;
    onPageChange?.(target?.page ?? "products");
  }
  function productBackLink() {
    const label = <><ArrowLeft aria-hidden="true" />{t("Back to products")}</>;
    if (previewProduct && onPageChange) return <button type="button" className="pws-product-back" onClick={returnToCatalog}>{label}</button>;
    return <a className="pws-product-back" href={catalogReturn ?? `${basePath}/products`}>{label}</a>;
  }
  function quoteMailto(item: WebsiteCatalogProduct, email: string) {
    const subject = `${t("Request a quote")} · ${item.name} (${item.sku})`;
    const body = [t("Quantity requested"), t("Delivery location"), t("Requirements")].join("\r\n\r\n");
    return `${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function quoteAction(item: WebsiteCatalogProduct) {
    const label = t("Request a quote");
    const content = <>{label}<span className="sr-only"> · {item.name}</span>{detailProduct && <ArrowRight aria-hidden="true" />}</>;
    if (quoteTarget && item.segment) {
      if (preview && onPageChange) return <button type="button" className="pws-catalog-quote" onClick={() => {
        setPreviewQuote(item);
        onPageChange(quoteTarget.route);
        if (surface.current) surface.current.scrollTop = 0;
      }}>{content}</button>;
      const href = safeWebsiteLink(quoteTarget.route, basePath);
      if (href) return <a className="pws-catalog-quote" href={`${href}?${new URLSearchParams({ quote: item.segment })}#website-quote-request`}>{content}</a>;
    }
    return emailLink ? <a className="pws-catalog-quote" href={quoteMailto(item, emailLink)}>{content}</a> : null;
  }
  function productActions(item: WebsiteCatalogProduct) {
    const quote = quoteAction(item);
    if (!showQuoteCart || !item.segment) return quote;
    const addLabel = t("Add to quote cart");
    return <div className="pws-product-actions">
      {quote}
      <button type="button" className="pws-add-quote" aria-label={`${addLabel} · ${item.name}`} onClick={() => { cart.add(item); setCartOpen(true); }}>
        <ShoppingCart aria-hidden="true" />{detailProduct && <span>{addLabel}</span>}
      </button>
    </div>;
  }
  function editHandle(id: string, title: string, area: PortalWebsiteSectionArea) {
    return selectSection ? <button type="button" className="pws-edit-handle" aria-label={`Edit ${title} section`} onClick={event => {
      event.stopPropagation();
      selectSection(id, area);
    }}>{title}</button> : null;
  }
  function selectSectionSurface(id: string, area: PortalWebsiteSectionArea) {
    if (!selectSection) return;
    return (event: MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest?.("a, button, input, label, summary")) return;
      selectSection(id, area);
    };
  }
  function isGlobalSelected(id: string) {
    return selectedSectionArea !== "page" && (selectedSection === id || Boolean(selectedSection?.startsWith(`${id}/`)));
  }
  const Content = thumbnail ? "div" : "main";
  const activeRoute = detailProduct || (catalogLanding && ["category", "products"].includes(catalogLanding.id) && page === `pages/${catalogLanding.id}`) ? "products" : page;
  function menuLink(item: WebsiteMenuItem) {
    const href = websiteMenuHref(item.link, basePath);
    if (!href) return null;
    const route = websiteMenuRoute(item.link);
    const current = route === page ? "page" : route === activeRoute ? "location" : undefined;
    if (preview && route) return <button type="button" aria-current={current} onClick={() => {
      setPreviewQuote(undefined);
      onPageChange?.(route);
      const hash = href.indexOf("#");
      if (hash < 0) return;
      const targetId = href.slice(hash + 1);
      requestAnimationFrame(() => {
        const target = document.getElementById(targetId);
        if (target && surface.current?.contains(target)) target.scrollIntoView?.();
      });
    }}>{item.label}</button>;
    return <a href={href} aria-current={current}>{item.label}</a>;
  }
  function menu(items: WebsiteMenuItem[], label: string, className?: string) {
    if (!items.length) return null;
    return <nav className={className} aria-label={label} data-nested={items.some(item => item.children?.length) || undefined}>
      <ul className="pws-menu-list" key={page}>
        {items.map(item => <WebsiteMenuBranch key={item.id} item={item} submenuLabel={t("Submenu for")} renderLink={menuLink} />)}
      </ul>
    </nav>;
  }
  function headerDestination(link: string | undefined, children: ReactNode, className?: string) {
    if (!link) return null;
    const route = websiteMenuRoute(link);
    if (route && !visibleWebsiteRoute(website, route)) return null;
    const href = websiteMenuHref(link, basePath);
    if (!href) return null;
    return preview && route ? destination(route, children, className, undefined, href.split("#")[1]) : <a href={href} className={className}>{children}</a>;
  }
  const catalogHref = `${basePath}/products`;
  const announcementBar = announcement && <div className="pws-announcement pws-editable" data-selected={isGlobalSelected("announcement")} onClick={selectSectionSurface("announcement", "global")}>
    {editHandle("announcement", "Announcement bar", "global")}{announcement}
  </div>;
  function brandLink(logo: string, width: number, deviceClass = "") {
    const showBrand = header?.showBrand ?? !(header?.showLogo === false ? desktopLogo : logo);
    const showLogo = header?.showLogo !== false && Boolean(logo);
    return (showBrand || showLogo) && destination("home", <>
      {showLogo ? <Image src={logo} alt={showBrand ? "" : headerBrand} width={width} height={Math.round(width * 42 / 150)} unoptimized referrerPolicy="no-referrer" />
        : <span className="pws-brand-symbol" aria-hidden="true">{headerBrand.slice(0, 1)}</span>}
      {showBrand && <strong>{headerBrand}</strong>}
    </>, `pws-brand${deviceClass}`);
  }
  const brand = previewDevice === "mobile" ? brandLink(mobileLogo, mobileLogoWidth)
    : previewDevice === "desktop" || desktopLogo === mobileLogo ? brandLink(desktopLogo, desktopLogoWidth)
      : <>{brandLink(desktopLogo, desktopLogoWidth, " pws-header-desktop")}{brandLink(mobileLogo, mobileLogoWidth, " pws-header-mobile")}</>;
  function headerMenu(items: WebsiteMenuItem[], deviceClass = "") {
    return menu(visibleWebsiteNavigation(items, website), t("Website pages"), (storefrontHeader ? "pws-header-nav" : "") + deviceClass);
  }
  const primaryNav = header?.showNavigation !== false && (
    previewDevice === "mobile" ? headerMenu(mobileHeaderLinks)
      : previewDevice === "desktop" || headerLinks === mobileHeaderLinks ? headerMenu(headerLinks)
        : <>{headerMenu(headerLinks, " pws-header-desktop")}{headerMenu(mobileHeaderLinks, " pws-header-mobile")}</>
  );
  const signedIn = accountSignedIn && !preview && !thumbnail;
  const legacyShowAccount = header?.showAccount !== false;
  const showSignIn = !signedIn && (header?.showSignIn ?? legacyShowAccount);
  const showSignUp = !signedIn && (header?.showSignUp ?? (storefrontHeader && legacyShowAccount));
  const accountLabel = signedIn ? t("Customer account") : header?.accountLabel || t("Sign in");
  const accountLink = (signedIn || showSignIn) && destination(signedIn ? "account" : "account/sign-in",
    <><UserRound aria-hidden="true" /><span>{accountLabel}</span></>, "pws-account", accountLabel);
  const utilityEmail = storefrontHeader && footer?.enabled !== false && footer?.showEmail !== false ? safeWebsiteLink(`mailto:${footerEmail}`) : undefined;
  const contactFragment = quoteTarget?.route === "home" && quoteTarget.sectionId ? `section-${quoteTarget.sectionId}` : undefined;
  const registration = showSignUp && (headerDestination(header?.registrationLink, t("Register"), "pws-register")
    ?? destination("account/sign-up", t("Register"), "pws-register"));
  const helpLabel = <><span className="pws-utility-help-icon" aria-hidden="true">?</span>{t("Help")}</>;
  const help = headerDestination(header?.helpLink, helpLabel)
    ?? (quoteTarget ? destination(quoteTarget.route, helpLabel, "", undefined, contactFragment) : utilityEmail && <a href={utilityEmail}>{helpLabel}</a>);
  const phone = header?.supportPhone && safeWebsiteLink(`tel:${header.supportPhone.replace(/[^+\d]/g, "")}`);
  const chat = chatEnabled && destination("chat", <><MessageSquareMore aria-hidden="true" />{t("Chat support")}</>, "pws-utility-chat");
  const utilityLinks = (help || phone || chat) && <div className="pws-utility-links">
    {help}{phone && <a href={phone}><Phone aria-hidden="true" fill="currentColor" />{header?.supportPhone}</a>}
    {chat}
  </div>;
  const accountMenuLabel = showSignIn ? header?.accountLabel || t(showSignUp ? "Sign in / Register" : "Sign in") : t("Register");
  const accountMenu = (showSignIn || showSignUp) && <details className="pws-account-menu" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.stopPropagation();
    event.currentTarget.open = false;
    event.currentTarget.querySelector("summary")?.focus();
  }}>
    <summary className="pws-account" aria-label={accountMenuLabel}><UserRound aria-hidden="true" /><span>{accountMenuLabel}</span><ChevronDown aria-hidden="true" className="pws-account-chevron" /></summary>
    <div className="pws-account-panel" onClick={event => {
      if ((event.target as Element).closest("a, button")) { const menu = event.currentTarget.closest("details"); if (menu) menu.open = false; }
    }}>
      {showSignIn && destination("account/sign-in", t("Sign in"))}
      {showSignUp && destination("account/sign-up", t("Sign up"))}
    </div>
  </details>;
  const accountAction = signedIn ? accountLink : accountMenu;
  const cartButton = showQuoteCart && <button type="button" className="pws-header-cart" aria-haspopup="dialog" aria-label={`${t("Quote cart")} (${cart.count})`} onClick={() => setCartOpen(true)}>
    <ShoppingCart aria-hidden="true" /><span>{t("Quote cart")}</span><small className="pws-cart-count">{cart.count}</small>
  </button>;
  const websiteHeader = header?.enabled !== false && <header className="pws-header pws-editable" data-layout={storefrontHeader ? "storefront" : undefined}
    data-selected={isGlobalSelected("header")} onClick={selectSectionSurface("header", "global")} data-sticky={!storefrontHeader && header?.sticky || undefined}
    style={{ backgroundColor: header?.background || undefined, color: header?.color || undefined,
      "--pws-header-surface": header?.background || undefined,
      paddingBlock: storefrontHeader ? undefined : header?.padding, "--pws-header-padding": header?.padding === undefined ? undefined : `${header.padding}px`,
      "--pws-logo-width": `${desktopLogoWidth}px`, "--pws-mobile-logo-width": `${mobileLogoWidth}px`,
    } as CSSProperties}>
    {editHandle("header", "Header", "global")}
    {storefrontHeader ? <>
      <div className="pws-header-main">
        {brand}
        {header?.showSearch !== false && <CatalogSearch header action={catalogHref} query={catalogSearch} skuOnly={catalogSkuOnly} t={t} loading={catalogLoading} disabled={thumbnail || (preview && !onCatalogSearch)}
          onSearch={onCatalogSearch && ((query, skuOnly) => {
            if (surface.current) surface.current.scrollTop = 0;
            onCatalogSearch(query, skuOnly);
          })} />}
        {(accountAction || cartButton) && <div className="pws-header-actions">{accountAction}{cartButton}</div>}
      </div>
      {primaryNav}
    </> : <>{brand}{primaryNav}{accountLink}{showSignUp && destination("account/sign-up", t("Sign up"), "pws-account pws-register")}</>}
  </header>;
  return <div ref={surface} className="portal-website portal-website-theme" {...presentation} data-no-translate data-theme={design.theme} data-preview={preview || undefined} data-preview-device={previewDevice}>
    {!preview && <a href="#website-content" className="pws-skip-link">{t("Skip to content")}</a>}
    {storefrontHeader ? <div ref={siteHeader} className="pws-site-header" data-sticky={stickyStorefrontHeader || undefined}>
      {(announcementBar || registration || utilityLinks) && <div className="pws-utility"><div className="pws-utility-inner">
        {(announcementBar || registration) && <div className="pws-utility-lead">{announcementBar}{registration}</div>}{utilityLinks}
      </div></div>}
      {websiteHeader}
    </div> : <>{announcementBar}{websiteHeader}</>}
    <Content id={thumbnail ? undefined : "website-content"} className="pws-content">
      {!current && !blogIndex && !blogPost && !detailProduct && !chatPage && <section className="pws-empty"><h1>{t("This page isn’t available")}</h1>{destination("home", <>{t("Back to home")}<ArrowRight /></>, "pws-button")}</section>}
      {chatPage && <WebsiteChat key={workspaceKey} workspaceId={workspaceKey} language={presentation.lang} preview={preview || thumbnail} />}
      {detailProduct && <CatalogProductDetail product={detailProduct} back={productBackLink()} quoteAction={productActions} t={t} focusHeading={Boolean(previewProduct)}
        editHandle={editHandle("product-details", "Product details", "product")} selected={selectedSectionArea === "product" && selectedSection === "product-details"} onClick={selectSectionSurface("product-details", "product")} />}
      {requestedProduct && <section className="pws-section pws-quote-request" id="website-quote-request">
        <div className="pws-section-copy">
          <div>
            <h2>{t("Request a quote")}</h2>
            <p>{requestedProduct.name} <span>· {t("SKU")} {requestedProduct.sku}</span></p>
          </div>
          {quoteEmail && <a className="pws-button" href={quoteMailto(requestedProduct, quoteEmail)}><Mail aria-hidden="true" />{t("Email quote request")}</a>}
        </div>
      </section>}
      {blogIndex && <section className="pws-section pws-blog">
        <div className="pws-section-copy">
          <h1>{t("Blog")}</h1>
          {blogPosts.length ? <ul className="pws-blog-list">{blogPosts.map(post => <li key={post.id}>
            <article>
              <h2>{destination(`blog/${post.slug}`, post.title)}</h2>
              {post.excerpt && <p className="pws-body">{post.excerpt}</p>}
            </article>
          </li>)}</ul> : <p className="pws-body">{t("No visible blog posts")}</p>}
        </div>
      </section>}
      {blogPost && <article className="pws-section pws-blog">
        <div className="pws-section-copy pws-blog-copy">
          {destination("blog", t("Back to blog"), "pws-blog-back")}
          <h1>{blogPost.title}</h1>
          <p className="pws-body pws-blog-body">{blogPost.body}</p>
        </div>
      </article>}
      {showPageContent && <article className="pws-section pws-page-article" data-layout={websitePageArticleLayout(website, current.templateId) ?? "default"}>
        <div className="pws-section-copy pws-page-copy">
          <h1 className="pws-page-title">{current.title}</h1>
          {pageBody && <div className="pws-page-body" dangerouslySetInnerHTML={{ __html: pageBody }} />}
        </div>
      </article>}
      {current?.sections.filter(section => section.enabled).map(section => <Fragment key={section.id}>
        {section.id === catalogSectionId && (catalogHeading || !storefrontHeader) && <div className="pws-section pws-catalog-toolbar"><div className="pws-section-copy">
          {catalogHeading && <h1>{current.title}</h1>}
          {!storefrontHeader && (!preview || onCatalogSearch) && <CatalogSearch action={catalogHref} query={catalogSearch} skuOnly={catalogSkuOnly} t={t} loading={catalogLoading} onSearch={onCatalogSearch} />}
        </div></div>}
        <section id={thumbnail ? undefined : `section-${section.id}`} className={`pws-section pws-${section.type} pws-editable`} data-mobile-height={section.style?.mobileHeight !== undefined || undefined} data-selected={selectedSectionArea !== "global" && selectedSectionArea !== "product" && selectedSection === section.id} data-alignment={section.alignment} data-desktop={section.style?.desktopVisible ?? true} data-mobile={section.style?.mobileVisible ?? true} data-image-position={section.style?.imagePosition ?? "left"} data-custom-color={Boolean(section.style?.color)}
        onClick={selectSectionSurface(section.id, "page")}
        style={{ "--pws-align-items": section.alignment === "center" ? "center" : "start", "--pws-section-height": `${section.height}px`, "--pws-mobile-height": `${section.style?.mobileHeight ?? section.height}px`, "--pws-content-width": `${section.style?.maxWidth ?? 1100}px`, "--pws-section-columns": section.style?.columns ?? (section.type === "image" ? 2 : 1), "--pws-mobile-columns": section.style?.mobileColumns ?? 1, "--pws-section-gap": `${section.style?.gap ?? 20}px`, "--pws-overlay": (section.style?.overlay ?? 42) / 100,
          paddingTop: section.style?.paddingTop, paddingBottom: section.style?.paddingBottom, paddingInline: section.style?.paddingX,
          backgroundColor: section.style?.background || undefined, color: section.style?.color || undefined,
          "--pws-heading-size": section.style?.headingSize ? `${section.style.headingSize}px` : undefined, "--pws-text-size": section.style?.textSize ? `${section.style.textSize}px` : undefined,
          alignItems: section.style?.contentPosition,
        } as CSSProperties}>
        {editHandle(section.id, section.name || section.title || section.type, "page")}
        {(section.type === "hero" || section.type === "banner") && section.imageUrl && <div className="pws-section-image"><Image src={section.imageUrl} alt="" fill unoptimized referrerPolicy="no-referrer" sizes="100vw" /></div>}
        {section.style?.backgroundImageUrl && !((section.type === "hero" || section.type === "banner") && section.imageUrl) && <div className="pws-section-background-image">
          <Image src={section.style.backgroundImageUrl} alt="" fill unoptimized referrerPolicy="no-referrer" sizes="100vw" />
        </div>}
        <div className="pws-section-copy pws-elements" data-section-layout={section.type}>
          {(() => {
            const Renderer = section.type === "slideshow" ? PortalWebsiteSlideshow : PortalWebsiteElements;
            const connected = !detailProduct && section.type === "products" && catalog;
            const catalogEditorial = section.type === "products" && Boolean(connected || detailProduct || (preview && starterPage?.id === "product"));
            const blocks = websiteSectionBlocks(section, { brandName: design.brandName, supportEmail: design.supportEmail, pages: website.pages, pageId: current.id, catalogConnected: catalogEditorial });
            return <>
              <Renderer linkHref={linkHref} blocks={catalogEditorial ? websiteCatalogEditorialBlocks(blocks) : blocks} section={section} preview={preview} secondaryHeading={Boolean(detailProduct || catalogHeading || showPageContent)} selected={selectedElement?.sectionId === section.id ? selectedElement.path.join(".") : undefined} onSelect={onElementSelect ? path => onElementSelect(section.id, path) : undefined} onNavigate={onPageChange} />
              {connected && <CatalogCards catalog={connected} catalogSearch={catalogSearch} catalogSkuOnly={catalogSkuOnly} catalogUnavailable={catalogUnavailable} catalogLoading={catalogLoading} onCatalogPageChange={onCatalogPageChange} sectionId={section.id} preview={preview} thumbnail={thumbnail} showEmpty={catalogIndex} quoteAction={productActions} productLink={productLink} t={t} />}
              {connected && !thumbnail && !catalogIndex && visibleWebsiteRoute(website, "products") && destination("products", <>{t("Browse all products")}<ArrowRight aria-hidden="true" /></>, "pws-catalog-view-all")}
            </>;
          })()}
        </div>
      </section></Fragment>)}
      {preview && !detailProduct && !showPageContent && current && !hasPageSections && <div className="pws-empty"><Building2 /><h2>Add your first section</h2><p>Build this page using the sections panel.</p></div>}
    </Content>
    {showQuoteCart && cartOpen && <WebsiteQuoteCart cart={cart} email={quoteEmail} onClose={() => setCartOpen(false)} t={t}
      contact={quoteTarget && (preview ? <button type="button" className="pws-button" onClick={() => { setCartOpen(false); onPageChange?.(quoteTarget.route); }}>{t("Contact sales")}</button>
        : destination(quoteTarget.route, t("Contact sales"), "pws-button", undefined, contactFragment))} />}
    {footer?.enabled !== false && <footer className="pws-footer pws-editable" data-selected={isGlobalSelected("footer")} onClick={selectSectionSurface("footer", "global")} style={{ backgroundColor: footer?.background || undefined, color: footer?.color || undefined, paddingBlock: footer?.padding }}>{editHandle("footer", "Footer", "global")}{footer?.showBrand !== false && <strong>{footerBrand}</strong>}{footerText && <p>{footerText}</p>}{footer?.showNavigation && menu(footerLinks, t("Footer navigation"))}{footer?.showEmail !== false && footerEmail && <a href={`mailto:${footerEmail}`}>{footerEmail}</a>}</footer>}
  </div>;
}
