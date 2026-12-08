"use client";

import { RichTextEditor } from "@/components/product-description-editor";
import { useLanguage } from "@/components/language-provider";
import { sanitizeWebsitePageContent, websitePageContentMedia } from "@/lib/website-page-content";

export function WebsitePageContentEditor({ value, onChange, readOnly = false }: {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}) {
  const { t } = useLanguage();
  return <RichTextEditor value={value} onChange={onChange} disabled={readOnly} label={t("Content")}
    placeholder={t("Write your page content…")} sanitize={sanitizeWebsitePageContent} media={websitePageContentMedia} compact />;
}
