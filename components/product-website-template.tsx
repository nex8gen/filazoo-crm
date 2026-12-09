"use client";

import { useId, useState } from "react";
import { updateWebsiteProductTemplate } from "@/app/customer-portal/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

export type ProductWebsiteTemplateSettings = {
  templates: { id: string; name: string }[];
  templateId?: string;
  revision: number;
  published: boolean;
};

export function ProductWebsiteTemplate({ sku, settings, disabled, onBusyChange }: {
  sku: string;
  settings: ProductWebsiteTemplateSettings;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const [saved, setSaved] = useState<Pick<ProductWebsiteTemplateSettings, "revision" | "templateId">>();
  const [choice, setChoice] = useState<{ templateId: string; revision: number }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = saved && saved.revision >= settings.revision ? saved : settings;
  const selected = choice?.templateId ?? current.templateId ?? "";
  const unavailable = selected !== "" && !settings.templates.some(template => template.id === selected);
  const dirty = selected !== (current.templateId ?? "");

  async function save() {
    if (!choice || !dirty || unavailable || disabled || saving) return;
    setSaving(true);
    onBusyChange(true);
    setError("");
    try {
      const result = await updateWebsiteProductTemplate({ sku, templateId: choice.templateId || null, revision: choice.revision });
      if (!result.saved) {
        setError(result.error ?? "Unable to save the product template.");
        return;
      }
      setSaved({ revision: result.saved.revision, templateId: choice.templateId || undefined });
      setChoice(undefined);
    } catch {
      setError("Unable to save the product template.");
    } finally {
      setSaving(false);
      onBusyChange(false);
    }
  }

  return <Card className="product-editor-card" aria-busy={saving || undefined}>
    <div className="space-y-2">
      <Label htmlFor={id}>Website template</Label>
      <p id={descriptionId} className="text-sm text-muted-foreground">
        {settings.published ? "Applies to this product on the live website." : "Applies when the website is published."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select id={id} aria-describedby={descriptionId} value={selected} disabled={disabled || saving}
          className="h-9 min-w-48 max-w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          onChange={event => {
            const templateId = event.target.value;
            setChoice(templateId === (current.templateId ?? "") ? undefined : { templateId, revision: current.revision });
            setError("");
          }}>
          <option value="">Default product</option>
          {unavailable && <option value={selected} disabled>Unavailable template</option>}
          {settings.templates.map(template => <option key={template.id} value={template.id} data-no-translate>{template.name}</option>)}
        </select>
        <Button type="button" size="sm" variant="outline" disabled={disabled || saving || !dirty || unavailable} onClick={() => void save()}>
          {saving ? "Saving…" : "Save template"}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {saved && !dirty && !error && <p role="status" className="text-sm text-muted-foreground">Product template saved.</p>}
    </div>
  </Card>;
}
