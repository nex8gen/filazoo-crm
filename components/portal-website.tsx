"use client";

import type { CSSProperties, MouseEvent, ReactNode } from "react";
import Image from "next/image";
import { ArrowRight, Building2, UserRound } from "lucide-react";
import { portalAccentForeground } from "@/lib/portal-design";
import { portalWebsiteDesign, visibleWebsiteNavigation, type PublicWebsiteDesign } from "@/lib/portal-website-design";
import { safeWebsiteLink, websiteSectionBlocks } from "@/lib/portal-website-blocks";
import { PortalWebsiteElements, PortalWebsiteSlideshow } from "@/components/portal-website-elements";
import "./portal-website.css";

export type PortalWebsiteSectionArea = "global" | "page";

export function PortalWebsite({ design, page = "home", preview = false, thumbnail = false, basePath = "", onPageChange, selectedSection, selectedSectionArea, onSectionSelect, selectedElement, onElementSelect }: {
  design: PublicWebsiteDesign; page?: string; preview?: boolean; thumbnail?: boolean; basePath?: string; onPageChange?: (page: string) => void;
  selectedSection?: string; selectedSectionArea?: PortalWebsiteSectionArea; onSectionSelect?: (id: string, area: PortalWebsiteSectionArea) => void;
  selectedElement?: { sectionId: string; path: number[] }; onElementSelect?: (sectionId: string, path: number[]) => void;
}) {
  const website = portalWebsiteDesign(design);
  const current = website.pages.find(item => item.id === (page === "home" ? "home" : page.replace(/^pages\//, "")) && (preview || item.enabled));
  const { header, footer } = website;
  const announcement = website.announcement ?? design.announcement;
  const headerBrand = header?.brandName ?? design.brandName;
  const headerLogo = header?.logoUrl ?? design.logoUrl;
  const showBrand = header?.showBrand ?? !headerLogo;
  const showLogo = header?.showLogo !== false && Boolean(headerLogo);
  const footerBrand = footer?.brandName ?? design.brandName;
  const footerText = footer?.text ?? design.footer;
  const footerEmail = footer?.supportEmail ?? design.supportEmail;
  const navigation = website.navigation ?? website.pages.map(item => ({
    id: item.id, label: item.id === "home" ? "Home" : item.title, link: item.id === "home" ? "home" : `pages/${item.id}`, enabled: item.enabled,
  }));
  const headerLinks = visibleWebsiteNavigation(header?.navigation ?? navigation, website.pages);
  const footerLinks = visibleWebsiteNavigation(footer?.navigation ?? navigation, website.pages);
  const selectSection = preview ? onSectionSelect : undefined;
  function destination(id: string, children: ReactNode, className = "") {
    if (preview && /^(home|account|pages\/)/.test(id)) return <button type="button" className={className} onClick={() => onPageChange?.(id)}>{children}</button>;
    const href = safeWebsiteLink(id, basePath);
    return href ? <a className={className} href={href}>{children}</a> : <span className={className}>{children}</span>;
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
      if ((event.target as Element).closest?.("a, button")) return;
      selectSection(id, area);
    };
  }
  function isGlobalSelected(id: string) {
    return selectedSectionArea !== "page" && (selectedSection === id || Boolean(selectedSection?.startsWith(`${id}/`)));
  }
  const style = { "--pws-accent": design.accent, "--pws-on-accent": portalAccentForeground(design.accent) } as CSSProperties;
  const Content = thumbnail ? "div" : "main";
  return <div className="portal-website" lang="en" data-no-translate data-theme={design.theme} data-preview={preview || undefined} style={style}>
    {!preview && <a href="#website-content" className="portal-skip-link">Skip to content</a>}
    {announcement && <div className="pws-announcement pws-editable" data-selected={isGlobalSelected("announcement")} onClick={selectSectionSurface("announcement", "global")}>{editHandle("announcement", "Announcement bar", "global")}{announcement}</div>}
    {header?.enabled !== false && <header className="pws-header pws-editable" data-selected={isGlobalSelected("header")} onClick={selectSectionSurface("header", "global")} data-sticky={header?.sticky || undefined} style={{ backgroundColor: header?.background || undefined, color: header?.color || undefined, paddingBlock: header?.padding, "--pws-logo-width": `${header?.logoWidth ?? 150}px` } as CSSProperties}>
      {editHandle("header", "Header", "global")}
      {(showBrand || showLogo) && destination("home", <>{showLogo ? <Image src={headerLogo} alt={headerBrand} width={header?.logoWidth ?? 150} height={42} unoptimized referrerPolicy="no-referrer" /> : <span className="pws-brand-symbol">{headerBrand.slice(0, 1)}</span>}{showBrand && <strong>{headerBrand}</strong>}</>, "pws-brand")}
      {header?.showNavigation !== false && <nav aria-label="Website pages">{headerLinks.map(item => <span key={item.id} aria-current={(current?.id === "home" ? "home" : `pages/${current?.id}`) === item.link ? "page" : undefined}>{destination(item.link, item.label)}</span>)}</nav>}
      {header?.showAccount !== false && destination("account", <><UserRound /><span>{header?.accountLabel ?? "Customer account"}</span></>, "pws-account")}
    </header>}
    <Content id={thumbnail ? undefined : "website-content"} className="pws-content">
      {!current && <section className="pws-empty"><h1>This page isn’t available</h1>{destination("home", <>Back to home<ArrowRight /></>, "pws-button")}</section>}
      {current?.sections.filter(section => section.enabled).map(section => <section key={section.id} id={thumbnail ? undefined : `section-${section.id}`} className={`pws-section pws-${section.type} pws-editable`} data-mobile-height={section.style?.mobileHeight !== undefined || undefined} data-selected={selectedSectionArea !== "global" && selectedSection === section.id} data-alignment={section.alignment} data-desktop={section.style?.desktopVisible ?? true} data-mobile={section.style?.mobileVisible ?? true} data-image-position={section.style?.imagePosition ?? "left"} data-custom-color={Boolean(section.style?.color)}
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
            return <Renderer basePath={basePath} blocks={websiteSectionBlocks(section, { brandName: design.brandName, supportEmail: design.supportEmail, pages: website.pages, pageId: current.id })} section={section} preview={preview} selected={selectedElement?.sectionId === section.id ? selectedElement.path.join(".") : undefined} onSelect={onElementSelect ? path => onElementSelect(section.id, path) : undefined} onNavigate={onPageChange} />;
          })()}
        </div>
      </section>)}
      {preview && current?.sections.every(section => !section.enabled) && <div className="pws-empty"><Building2 /><h2>Add your first section</h2><p>Build this page using the sections panel.</p></div>}
    </Content>
    {footer?.enabled !== false && <footer className="pws-footer pws-editable" data-selected={isGlobalSelected("footer")} onClick={selectSectionSurface("footer", "global")} style={{ backgroundColor: footer?.background || undefined, color: footer?.color || undefined, paddingBlock: footer?.padding }}>{editHandle("footer", "Footer", "global")}{footer?.showBrand !== false && <strong>{footerBrand}</strong>}{footerText && <p>{footerText}</p>}{footer?.showNavigation && <nav aria-label="Footer navigation">{footerLinks.map(item => <span key={item.id}>{destination(item.link, item.label)}</span>)}</nav>}{footer?.showEmail !== false && footerEmail && <a href={`mailto:${footerEmail}`}>{footerEmail}</a>}</footer>}
  </div>;
}
