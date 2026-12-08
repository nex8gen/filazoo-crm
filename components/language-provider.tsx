"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useSelectedLayoutSegments } from "next/navigation";
import { type AppLanguage, CUSTOMER_PORTAL_LANGUAGE_STORAGE_KEY, LANGUAGE_STORAGE_KEY } from "@/lib/app-language";
import { createUiLocalizer, type UiTranslator } from "@/lib/ui-localization";

type LanguageContextValue = { language: AppLanguage; setLanguage: (language: AppLanguage) => void; t: (value: string) => string };
const LanguageContext = createContext<LanguageContextValue | null>(null);
const languageChangeEvent = "filazoo-language-change";
type Translator = UiTranslator;
const identityTranslator: Translator = (value) => value;
let translatorRequest: Promise<Translator> | undefined;
function loadTranslator() {
  return translatorRequest ??= import("@/lib/i18n").then(module => module.translateUiText).catch(error => {
    translatorRequest = undefined;
    throw error;
  });
}

function subscribeToLanguage(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(languageChangeEvent, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(languageChangeEvent, onStoreChange);
  };
}

function createLanguagePreference(storageKey: string) {
  let inMemoryLanguage: AppLanguage | null = null;
  let languageRequest = 0;
  return {
    getSnapshot(): AppLanguage | null {
      try {
        const stored = window.localStorage.getItem(storageKey);
        return stored === "en" || stored === "zh-CN" ? stored : null;
      } catch {
        return inMemoryLanguage;
      }
    },
    select(next: AppLanguage, onTranslatorLoaded: (translate: Translator) => void) {
      const request = ++languageRequest;
      const apply = () => {
        inMemoryLanguage = next;
        try { window.localStorage.setItem(storageKey, next); } catch { /* Keep language switching available when storage is blocked. */ }
        window.dispatchEvent(new Event(languageChangeEvent));
      };
      // Load the translations before committing a Chinese preference.
      if (next === "zh-CN") void loadTranslator().then(translate => {
        if (request !== languageRequest) return;
        onTranslatorLoaded(translate);
        apply();
      }).catch(() => { /* Keep the current language; selecting again retries. */ });
      else apply();
    },
  };
}

const crmLanguage = createLanguagePreference(LANGUAGE_STORAGE_KEY);
const customerPortalLanguage = createLanguagePreference(CUSTOMER_PORTAL_LANGUAGE_STORAGE_KEY);

function getNoLanguagePreference() {
  return null;
}

function selectCustomerPortalLanguage(language: AppLanguage) {
  customerPortalLanguage.select(language, () => {});
}

export function useCustomerPortalLanguage(defaultLanguage: AppLanguage, allowOverride = true) {
  const preferred = useSyncExternalStore(
    subscribeToLanguage,
    allowOverride ? customerPortalLanguage.getSnapshot : getNoLanguagePreference,
    getNoLanguagePreference,
  );
  return [preferred ?? defaultLanguage, selectCustomerPortalLanguage] as const;
}

export function usePortalContentLanguage(language: AppLanguage) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [localizer, setLocalizer] = useState<ReturnType<typeof createUiLocalizer> | null>(null);
  useEffect(() => {
    if (language !== "zh-CN" || localizer) return;
    let active = true;
    void loadTranslator().then(translate => {
      if (active) setLocalizer(createUiLocalizer(translate));
    }).catch(() => { /* Keep default text if translations cannot be loaded. */ });
    return () => { active = false; };
  }, [language, localizer]);
  useLayoutEffect(() => {
    if (root && localizer) return localizer.observe(root.ownerDocument, language, root);
  }, [root, language, localizer]);
  return setRoot;
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [surface, area] = useSelectedLayoutSegments();
  // Route segments also identify custom domains rewritten to /customer/domain.
  const publicWebsite = surface === "website" || (surface === "customer" && area === "domain");
  const preference = publicWebsite ? null : surface === "customer" ? customerPortalLanguage : crmLanguage;
  const language = useSyncExternalStore(subscribeToLanguage, preference?.getSnapshot ?? getNoLanguagePreference, getNoLanguagePreference) ?? "en";
  const [translateUiText, setTranslator] = useState<Translator>(() => identityTranslator);
  const localizer = useMemo(() => createUiLocalizer((value, locale) => translateUiText(value, locale)), [translateUiText]);
  useEffect(() => {
    if (language !== "zh-CN") return;
    let active = true;
    void loadTranslator().then((translate) => { if (active) setTranslator(() => translate); }).catch(() => { /* A later selection retries the language download. */ });
    return () => { active = false; };
  }, [language]);
  const setLanguage = useCallback((next: AppLanguage) => {
    preference?.select(next, translate => setTranslator(() => translate));
  }, [preference]);
  const t = useCallback((value: string) => translateUiText(value, language), [language, translateUiText]);
  const context = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    if (publicWebsite) {
      // The overview and the published site can reuse the same title node.
      const title = document.querySelector("title");
      if (title) localizer.localize(title, "en");
      delete document.documentElement.dataset.language;
      return;
    }
    document.documentElement.dataset.language = language;
    if (translateUiText === identityTranslator) return;
    return localizer.observe(document, language);
  }, [language, publicWebsite, translateUiText, localizer]);

  return <LanguageContext.Provider value={context}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used within LanguageProvider");
  return context;
}
