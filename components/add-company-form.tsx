"use client";

import { startTransition, useActionState, useEffect, type ComponentProps, type ReactNode } from "react";
import { Building2, ChevronDown, CircleAlert, CreditCard, Loader2, NotebookPen, Plus, Truck, UserRound, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { createCompany, type CrmActionState } from "@/app/crm-actions";
import { CompanyLocationFields, CompanySegmentField, ContactRoleField } from "@/components/company-form-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SheetFooter } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { followupInstant } from "@/lib/company-followup";
import { invoiceCurrencies } from "@/lib/invoices";

export type CompanyFormInitialDetails = {
  name: string;
  website?: string | null;
  country?: string | null;
  city?: string | null;
};

/** Load the form and searchable controls only after opening the drawer. */
export function AddCompanyForm({ existingSegments, initialCompany, submitLabel = "Add company", onCreated, onClose, onPendingChange }: {
  existingSegments?: string[];
  initialCompany?: CompanyFormInitialDetails;
  submitLabel?: string;
  onCreated?: (id: string) => void;
  onClose: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [state, action, pending] = useActionState(async (previousState: CrmActionState, formData: FormData) => {
    try {
      const result = await createCompany(previousState, formData);
      if (result?.success) {
        window.dispatchEvent(new Event("flow-activity-updated"));
        toast.success(result.success);
        onClose();
        if (result.companyId) onCreated?.(result.companyId);
      }
      return result;
    } catch {
      return { error: "Unable to save this change. Please retry." };
    }
  }, undefined);

  useEffect(() => { onPendingChange(pending); }, [pending, onPendingChange]);

  return (
    <form
      className="company-create-form"
      aria-busy={pending}
      onSubmit={event => {
        event.preventDefault();
        if (pending) return;
        // Keep the draft when the server returns a validation or save error.
        const formData = new FormData(event.currentTarget);
        const followup = String(formData.get("nextFollowupAt") ?? "");
        formData.set("nextFollowupAt", followupInstant(followup) || followup);
        startTransition(() => action(formData));
      }}
      onInvalid={event => {
        // Make the invalid control visible so the browser can focus it.
        const section = (event.target as HTMLElement).closest("details");
        if (section) section.open = true;
      }}
    >
      <div className="company-create-scroll">
        <fieldset className="company-create-content" disabled={pending}>
          <div className="company-create-basics">
            <section className="company-create-section" aria-labelledby="company-create-details">
              <SectionTitle id="company-create-details" icon={Building2}>Company details</SectionTitle>
              <div className="company-create-fields">
                <TextField label="Company name" name="name" wide defaultValue={initialCompany?.name} autoComplete="organization" placeholder="e.g. Acme Industries" maxLength={160} required autoFocus={!initialCompany} />
                <TextField label="Website" name="website" defaultValue={initialCompany?.website ?? ""} inputMode="url" autoComplete="url" maxLength={500} placeholder="example.com" />
                <CompanySegmentField disabled={pending} existingSegments={existingSegments} />
                <CompanyLocationFields disabled={pending} initialCountry={initialCompany?.country ?? undefined} initialCity={initialCompany?.city ?? undefined} />
              </div>
            </section>

            <section className="company-create-section" aria-labelledby="company-create-contact">
              <SectionTitle id="company-create-contact" icon={UserRound}>Primary contact</SectionTitle>
              <div className="company-create-fields company-create-contact-fields">
                <TextField label="Business email" name="contactEmail" type="email" autoComplete="email" maxLength={320} placeholder="name@example.com" required autoFocus={Boolean(initialCompany)} />
                <TextField label="Contact name" name="contactName" autoComplete="name" maxLength={120} placeholder="e.g. Alex Morgan" />
                <ContactRoleField disabled={pending} />
              </div>
            </section>
          </div>

          <section className="company-create-additional" aria-labelledby="company-create-additional">
            <h3 id="company-create-additional">Additional details</h3>
            <OptionalSection title="Billing details" description="Company phone, tax details, and payment terms" icon={CreditCard}>
              <TextField label="Company phone" name="commerce.phone" type="tel" autoComplete="billing tel" maxLength={80} />
              <TextField label="Billing email" name="commerce.email" type="email" autoComplete="billing email" maxLength={320} />
              <MemoField label="Billing address" name="commerce.address" autoComplete="billing street-address" maxLength={2000} />
              <TextField label="Tax / VAT number" name="commerce.taxId" maxLength={100} />
              <TextField label="Payment terms (days)" name="commerce.termsDays" type="number" min={0} max={365} step={1} placeholder="0" />
              <Field label="Default currency" id="company-create-currency">
                <div className="company-create-select-wrap">
                  <select id="company-create-currency" name="commerce.currency" defaultValue="USD" className="company-create-select">
                    {invoiceCurrencies.map(currency => <option key={currency} value={currency}>{currency}</option>)}
                  </select>
                  <ChevronDown aria-hidden="true" />
                </div>
              </Field>
            </OptionalSection>

            <OptionalSection title="Shipping details" description="Recipient, address, and delivery instructions" icon={Truck}>
              <TextField label="Recipient / attention" name="commerce.shippingRecipient" autoComplete="shipping name" maxLength={160} />
              <TextField label="Delivery phone" name="commerce.shippingPhone" type="tel" autoComplete="shipping tel" maxLength={80} />
              <MemoField label="Shipping address" name="commerce.shippingAddress" autoComplete="shipping street-address" maxLength={2000} />
              <MemoField label="Delivery instructions" name="commerce.shippingNotes" maxLength={2000} />
            </OptionalSection>

            <OptionalSection title="Account notes" description="Notes, interests, fit score, and follow-up" icon={NotebookPen}>
              <MemoField label="Profile notes" name="summary" maxLength={5000} placeholder="How you met, what they need, or other context" />
              <TextField label="Product interests" name="tags" wide maxLength={2000} placeholder="e.g. Filament, resin" hint="Separate interests with commas." />
              <TextField label="Fit score (1–10)" name="fitScore" type="number" min={1} max={10} step={1} />
              <TextField label="Next follow-up" name="nextFollowupAt" type="datetime-local" hint="Date and time in your local timezone." />
            </OptionalSection>
          </section>
        </fieldset>
      </div>

      <SheetFooter className="company-create-footer">
        {state?.error && !pending ? <p role="alert" className="company-create-error"><CircleAlert aria-hidden="true" /><span>{state.error}</span></p> : null}
        <div className="company-create-footer-row">
          <p className="company-create-required"><span aria-hidden="true">*</span> <span>Required fields</span></p>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending ? <><Loader2 aria-hidden="true" className="animate-spin" /><span>Adding…</span></> : <><Plus aria-hidden="true" /><span>{submitLabel}</span></>}
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
}

function SectionTitle({ id, icon: Icon, children }: { id: string; icon: LucideIcon; children: ReactNode }) {
  return <h3 id={id} className="company-create-section-heading"><span className="company-create-section-icon"><Icon aria-hidden="true" /></span><span>{children}</span></h3>;
}

function OptionalSection({ title, description, icon: Icon, children }: { title: string; description: string; icon: LucideIcon; children: ReactNode }) {
  return (
    <details className="company-create-section company-create-optional">
      <summary className="company-create-disclosure">
        <span className="company-create-section-icon"><Icon aria-hidden="true" /></span>
        <span className="company-create-disclosure-copy"><span>{title}</span><span>{description}</span></span>
        <ChevronDown aria-hidden="true" className="company-create-chevron" />
      </summary>
      <div className="company-create-fields">{children}</div>
    </details>
  );
}

type FieldProps = { label: string; id: string; wide?: boolean; required?: boolean; hint?: string };

function Field({ label, id, required, wide, hint, children }: FieldProps & { children: ReactNode }) {
  return (
    <div className={wide ? "company-create-field company-create-field-wide" : "company-create-field"}>
      <Label htmlFor={id}><span>{label}</span>{required ? <span className="company-create-asterisk" aria-hidden="true">*</span> : null}</Label>
      {children}
      {hint ? <p className="company-create-hint" id={`${id}-hint`}>{hint}</p> : null}
    </div>
  );
}

function TextField({ label, name, wide, hint, ...props }: ComponentProps<typeof Input> & { name: string; label: string; wide?: boolean; hint?: string }) {
  const id = `company-create-${name.replace(".", "-")}`;
  return <Field label={label} id={id} wide={wide} hint={hint} required={props.required}>
    <Input {...props} id={id} name={name} aria-describedby={hint ? `${id}-hint` : undefined} />
  </Field>;
}

function MemoField({ label, name, ...props }: ComponentProps<typeof Textarea> & { name: string; label: string }) {
  const id = `company-create-${name.replace(".", "-")}`;
  return <Field label={label} id={id} wide><Textarea {...props} id={id} name={name} rows={2} /></Field>;
}
