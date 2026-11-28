import { ArrowUpRight } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { isMarketingHost, MARKETING_APP_ORIGIN } from "@/lib/marketing";
import { portalRequestHost } from "@/lib/portal-domains";
import { MarketingMobileNav } from "./marketing-mobile-nav";
import styles from "./marketing-chrome.module.css";

const navigation = [
  { label: "Product", href: "#product-tour" },
  { label: "Features", href: "#features" },
  { label: "Integrations", href: "#integrations" },
  { label: "Pricing", href: "/pricing" },
];
const app = MARKETING_APP_ORIGIN;

async function marketingHome(pricing: boolean) {
  if (!pricing) return "";
  const hostname = portalRequestHost((await headers()).get("host") ?? "");
  return isMarketingHost(hostname) ? "/" : "/marketing";
}

export async function MarketingHeader({ pricing = false }: { pricing?: boolean }) {
  const home = await marketingHome(pricing);
  const links = navigation.map(({ href, label }) => ({ href: href.startsWith("#") ? `${home}${href}` : href, label, current: pricing && href === "/pricing" }));

  return (
    <header className={styles.header}>
      <a className={styles.skipLink} href="#marketing-main">Skip to content</a>
      <div className={styles.inner}>
        <a className={styles.logo} href={home || "#"} aria-label="NewAI home"><BrandMark /></a>
        <nav className={styles.desktopNav} aria-label="Main navigation">
          {links.map(({ href, label, current }) => <a key={href} href={href} aria-current={current ? "page" : undefined}>{label}</a>)}
        </nav>
        <div className={styles.actions}>
          <a className={styles.login} href={`${app}/login`}>Log in</a>
          <a className={styles.start} href={`${app}/signup`}>Get started <ArrowUpRight size={15} aria-hidden="true" /></a>
        </div>
        <MarketingMobileNav links={[...links, { href: `${app}/login`, label: "Log in", current: false }]} />
      </div>
    </header>
  );
}

export async function MarketingFooter({ pricing = false }: { pricing?: boolean }) {
  const home = await marketingHome(pricing);

  return (
    <footer className={styles.footer}>
      <div className={styles.footerInner}>
        <div className={styles.footerGrid}>
          <div className={styles.footerBrand}>
            <a className={styles.logo} href={home || "#"} aria-label="NewAI home"><BrandMark /></a>
            <p>The AI CRM for B2B sales teams, suppliers, and wholesalers.</p>
          </div>
          <div><h2>Product</h2><a href={`${home}#product-tour`}>Product tour</a><a href={`${home}#how-it-works`}>How it works</a><a href={`${home}#features`}>All features</a><a href={`${home}#integrations`}>Integrations</a></div>
          <div><h2>Get started</h2><Link href="/pricing" prefetch={false}>Pricing</Link><a href={`${app}/signup`}>Create an account</a><a href={`${app}/login`}>Log in</a><a href={`${home}#faq`}>FAQs</a></div>
          <div><h2>Legal</h2><a href={`${app}/privacy`}>Privacy policy</a><a href={`${app}/terms`}>Terms of service</a><a href={`${app}/data-deletion`}>Data deletion</a></div>
        </div>
        <div className={styles.footerBottom}><small>© NewAI</small><a href="#marketing-main">Back to content ↑</a></div>
      </div>
    </footer>
  );
}
