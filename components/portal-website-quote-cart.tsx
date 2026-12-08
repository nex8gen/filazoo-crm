"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Clipboard, Mail, Minus, Plus, Trash2, X } from "lucide-react";
import type { portalWebsiteText } from "@/lib/portal-website-presentation";
import { websiteProductSegmentPattern, type WebsiteCatalogProduct } from "@/lib/website-catalog";

type CartItem = { segment: string; name: string; sku: string; quantity: number };
type WebsiteText = (text: Parameters<typeof portalWebsiteText>[1]) => string;
const cartChanged = "filazoo:quote-cart";
const cartLimit = 50;
const maxQuantity = 999_999;

function subscribeCart(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(cartChanged, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(cartChanged, refresh);
  };
}

function readCart(key: string) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function parseCart(value: string | null): CartItem[] {
  if (!value || value.length > 80_000) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.slice(0, cartLimit).filter((item): item is CartItem => {
      if (!item || typeof item.segment !== "string" || !websiteProductSegmentPattern.test(item.segment) || seen.has(item.segment)
        || typeof item.name !== "string" || item.name.length > 160 || typeof item.sku !== "string" || item.sku.length > 200
        || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > maxQuantity) return false;
      seen.add(item.segment);
      return true;
    });
  } catch { return []; }
}

export function useWebsiteQuoteCart(workspaceKey: string, preview: boolean) {
  const key = `filazoo:quote-cart:${workspaceKey}`;
  const [local, setLocal] = useState<CartItem[] | undefined>();
  const snapshot = useSyncExternalStore(subscribeCart, () => preview ? null : readCart(key), () => null);
  const items = local ?? parseCart(snapshot);

  function change(update: (current: CartItem[]) => CartItem[]) {
    if (preview || local) {
      setLocal(current => update(current ?? []));
      return;
    }
    const next = update(parseCart(readCart(key)));
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new window.Event(cartChanged));
    } catch { setLocal(next); }
  }

  function add(product: WebsiteCatalogProduct) {
    const { segment, sku, name } = product;
    if (!segment) return;
    change(current => {
      const existing = current.find(item => item.segment === segment);
      if (existing) return current.map(item => item === existing ? { ...item, sku, name, quantity: Math.min(item.quantity + 1, maxQuantity) } : item);
      return current.length < cartLimit ? [...current, { segment, sku, name, quantity: 1 }] : current;
    });
  }

  function setQuantity(segment: string, quantity: number) {
    if (!Number.isSafeInteger(quantity)) return;
    change(current => current.map(item => item.segment === segment ? { ...item, quantity: Math.max(1, Math.min(quantity, maxQuantity)) } : item));
  }

  return { items, count: items.length, full: items.length === cartLimit, add, setQuantity,
    remove: (segment: string) => change(current => current.filter(item => item.segment !== segment)) };
}

export function WebsiteQuoteCart({ cart, onClose, email, contact, t }: {
  cart: ReturnType<typeof useWebsiteQuoteCart>; onClose: () => void; email?: string; contact?: ReactNode; t: WebsiteText;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [copy, setCopy] = useState<"idle" | "copied" | "select">("idle");
  const body = cart.items.map(item => `${item.quantity} × ${item.name.replace(/[\r\n]+/g, " ")} (${item.sku.replace(/[\r\n]+/g, " ")})`).join("\r\n")
    + `\r\n\r\n${t("Delivery location")}\r\n\r\n${t("Requirements")}\r\n`;
  const mail = email && `${email}?subject=${encodeURIComponent(t("Request a quote"))}&body=${encodeURIComponent(body)}`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = dialog.ownerDocument.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
      if (trigger?.isConnected) trigger.focus?.();
    };
  }, []);

  return <dialog ref={dialogRef} className="pws-quote-cart" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.currentTarget === event.target) onClose(); }}>
    <div className="pws-quote-cart-body">
      <header><h2 id={titleId}>{t("Quote cart")}</h2><button type="button" className="pws-cart-icon" aria-label={t("Close quote cart")} onClick={onClose}><X aria-hidden="true" /></button></header>
      {cart.items.length ? <>
        <ul>{cart.items.map(item => <li key={item.segment}>
          <div><strong>{item.name}</strong><p>{item.sku}</p></div>
          <div className="pws-cart-quantity" aria-label={t("Quantity requested")}>
            <button type="button" className="pws-cart-icon" aria-label={`${t("Decrease quantity")} · ${item.name}`} disabled={item.quantity < 2} onClick={() => { cart.setQuantity(item.segment, item.quantity - 1); setCopy("idle"); }}><Minus aria-hidden="true" /></button>
            <input key={item.quantity} type="number" inputMode="numeric" min={1} max={maxQuantity} defaultValue={item.quantity} aria-label={`${t("Quantity requested")} · ${item.name}`}
              onBlur={event => { const value = event.currentTarget.valueAsNumber; event.currentTarget.value = String(Number.isSafeInteger(value) ? Math.max(1, Math.min(value, maxQuantity)) : item.quantity); cart.setQuantity(item.segment, Number(event.currentTarget.value)); setCopy("idle"); }} />
            <button type="button" className="pws-cart-icon" aria-label={`${t("Increase quantity")} · ${item.name}`} disabled={item.quantity >= maxQuantity} onClick={() => { cart.setQuantity(item.segment, item.quantity + 1); setCopy("idle"); }}><Plus aria-hidden="true" /></button>
          </div>
          <button type="button" className="pws-cart-icon" aria-label={`${t("Remove product")} · ${item.name}`} onClick={() => { cart.remove(item.segment); setCopy("idle"); }}><Trash2 aria-hidden="true" /></button>
        </li>)}</ul>
        {cart.full && <p>{t("The quote cart is full. Remove a product to add another.")}</p>}
        <div className="pws-cart-actions">
          {mail && mail.length <= 2_000 ? <a className="pws-button" href={mail}><Mail aria-hidden="true" />{t("Email quote request")}</a> : contact}
          <button className="pws-button pws-button-outline" type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(body); setCopy("copied"); }
            catch { setCopy("select"); }
          }}><Clipboard aria-hidden="true" />{t("Copy quote request")}</button>
        </div>
        {copy === "copied" && <p role="status">{t("Quote request copied.")}</p>}
        {copy === "select" && <textarea aria-label={t("Quote request")} readOnly value={body} onFocus={event => event.currentTarget.select()} />}
      </> : <p>{t("Add products from the catalog to request a quote.")}</p>}
    </div>
  </dialog>;
}
