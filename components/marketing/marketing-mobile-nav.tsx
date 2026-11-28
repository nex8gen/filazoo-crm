"use client";

import { Menu, X } from "lucide-react";
import { useRef } from "react";
import styles from "./marketing-chrome.module.css";

type NavigationLink = { href: string; label: string; current: boolean };

export function MarketingMobileNav({ links }: { links: NavigationLink[] }) {
  const menu = useRef<HTMLDetailsElement>(null);

  return (
    <details ref={menu} className={styles.mobileMenu} onKeyDown={event => {
      if (event.key === "Escape" && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector("summary")?.focus();
      }
    }}>
      <summary aria-label="Navigation menu"><Menu className={styles.menuOpen} size={21} /><X className={styles.menuClose} size={21} /></summary>
      <nav aria-label="Mobile navigation">
        {links.map(({ href, label, current }) => <a key={href} href={href} aria-current={current ? "page" : undefined} onClick={() => {
          if (menu.current) menu.current.open = false;
        }}>{label}</a>)}
      </nav>
    </details>
  );
}
