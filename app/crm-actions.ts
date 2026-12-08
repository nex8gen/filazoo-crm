"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspaceMember } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { variantTag } from "@/lib/product-utils";
import { enrollMatchingFlows, enrollNewLeadFlows } from "@/lib/data/flow-runtime";
import { commerceDefaults, commerceSchema } from "@/lib/company-commerce";
import { companyCreationSchema, manualCompanyCreationSchema } from "@/lib/company-creation";
import { ensureCompanyCatalogPdf } from "@/lib/data/catalog-pdfs";
import { companyProfileChangesSchema } from "@/lib/company-profile-fields";
import { productEditMetadata } from "@/lib/product-edit-metadata";
import { userProductRows } from "@/lib/data/product-personalization";
import { validProductImage, validProductMedia, privateProductImagePattern, MAX_PRODUCT_MEDIA, productMediaTag } from "@/lib/product-images";
import { productMediaCover } from "@/lib/product-media";
import { validateProductMediaReferences } from "@/lib/data/product-media";
import { productDescriptionImages, sanitizeProductDescription } from "@/lib/product-content";
import { crmProduct, variantsFromTags } from "@/lib/product-utils";
import { normalizeProductVariants, validVariantPrice } from "@/lib/product-pricing";
import { variantOptionsError } from "@/lib/product-variants";

export type CrmActionState = { error?: string; success?: string; companyId?: string } | undefined;

export async function addCompanyComment(companyId: string, _state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const parsed = z.object({ companyId: z.uuid(), comment: z.string().trim().min(1).max(5000) }).safeParse({ companyId, comment: formData.get("comment") });
  if (!parsed.success) return { error: "Enter a comment of up to 5,000 characters." };
  const admin = createSupabaseAdmin();
  const { data: company, error: companyError } = await admin.from("companies").select("id").eq("id", parsed.data.companyId).maybeSingle();
  if (companyError || !company) return { error: "This customer profile could not be found." };
  const { error } = await admin.from("events").insert({ company_id: company.id, actor_id: viewer.id, type: "staff_comment", data: { summary: parsed.data.comment } });
  if (error) return { error: "Your comment could not be posted. Please try again." };
  revalidatePath(`/companies/${company.id}`);
  return { success: "Comment posted." };
}

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(""));
const optionalDateTime = z.union([
  z.literal(""),
  z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date and time"),
]);
const companyUpdateSchema = companyCreationSchema.extend({
  contactEmail: z.string().trim().toLowerCase().email().optional().or(z.literal("")),
  nextFollowupAt: optionalDateTime,
  summary: optionalText(5000),
  fitScore: z.union([z.literal(""), z.coerce.number().int().min(1).max(10)]),
  tags: optionalText(2000),
});
const emailSchema = z.object({
  contactId: z.string().uuid(),
  subject: z.string().trim().min(2).max(200),
  body: z.string().trim().min(10).max(20_000),
});
const catalogSchema = z.object({
  companyId: z.string().uuid(),
  currency: z.enum(["USD", "EUR", "GBP", "CNY"]),
  productSkus: z.array(z.string().trim().min(1).max(100)).max(100),
});
const productSchema = z.object({
  sku: z.string().trim().min(2).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  name: z.string().trim().min(2).max(160),
  description: z.string().max(50_000).transform(sanitizeProductDescription).optional(),
  mediaUrls: z.string().max(30_000).optional(),
  material: z.string().trim().min(1).max(100),
  colors: z.string().trim().max(40_000),
  diameter: optionalText(50),
  weight: optionalText(50),
  currency: z.enum(["USD", "EUR", "GBP", "CNY"]),
  minimum1: z.coerce.number().int().min(1).max(1_000_000),
  price1: z.preprocess((value) => value === "" || value === null ? undefined : value, z.coerce.number().min(0).max(1_000_000)),
  minimum2: z.union([z.literal(""), z.coerce.number().int().min(1).max(1_000_000)]),
  price2: z.union([z.literal(""), z.coerce.number().min(0).max(1_000_000)]),
  minimum3: z.union([z.literal(""), z.coerce.number().int().min(1).max(1_000_000)]),
  price3: z.union([z.literal(""), z.coerce.number().min(0).max(1_000_000)]),
  stockStatus: optionalText(100),
  manualInventory: z.preprocess((value) => value === null || (typeof value === "string" && !value.trim()) ? null : value, z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional()),
  leadTime: optionalText(100),
  imageUrl: z.string().trim().max(1000).refine(validProductImage, "Choose a valid product image").optional(),
  active: z.enum(["true", "false"]).default("true"),
  variants: z.string().max(200_000),
});

const productVariantSchema = z.array(z.object({
  id: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(400),
  sku: z.string().trim().min(1).max(120),
  price: z.string().trim().max(50),
  stockStatus: z.string().trim().max(100),
  manualInventory: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable().optional(),
  colorHex: z.string().regex(/^#[a-f\d]{6}$/i).nullable().optional(),
  options: z.array(z.object({ name: z.string().trim().min(1).max(50), value: z.string().trim().min(1).max(120) }).strict()).min(1).max(3).optional(),
  barcode: z.string().trim().max(100).nullable().optional(),
  compareAtPrice: z.string().trim().max(50).refine(value => value === "" || validVariantPrice(value), "Enter a valid compare-at price").nullable().optional(),
  costPerItem: z.string().trim().max(50).refine(value => value === "" || validVariantPrice(value), "Enter a valid cost per item").nullable().optional(),
  unitPricing: z.object({ quantity: z.number().min(0.000001).max(1_000_000), referenceQuantity: z.number().min(0.000001).max(1_000_000), unit: z.enum(["g", "kg", "ml", "l", "cm", "m", "item"]) }).strict().nullable().optional(),
  imageUrl: z.string().trim().max(1000).refine(validProductImage, "Choose a valid variant image").nullable(),
})).min(1).max(100);

function parseProductVariants(value: string) {
  try {
    return productVariantSchema.safeParse(JSON.parse(value));
  } catch {
    return productVariantSchema.safeParse(null);
  }
}

function parseProductMedia(value: string | undefined) {
  const schema = z.array(z.string().trim().min(1).max(1000).refine(validProductMedia)).max(MAX_PRODUCT_MEDIA);
  try { return schema.safeParse(JSON.parse(value ?? "[]")); }
  catch { return schema.safeParse(null); }
}

function normalizeWebsite(value: string | undefined) {
  if (!value) return null;
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).toString();
  } catch {
    return null;
  }
}

function domainFromWebsite(website: string | null) {
  if (!website) return null;
  return new URL(website).hostname.replace(/^www\./, "").toLowerCase();
}

function refreshCrm() {
  ["/analytics", "/companies", "/segments", "/email", "/products", "/company-quotations"].forEach((path) => revalidatePath(path));
}

function refreshCompany(companyId: string) {
  refreshCrm();
  revalidatePath(`/companies/${companyId}`);
}

async function enrollCompanyEvent(event: Parameters<typeof enrollMatchingFlows>[0]) {
  try { await enrollMatchingFlows(event, { deferExecution: true }); }
  catch (error) { console.error("Company change saved, but flow enrollment failed:", error); }
}

export async function createCompany(_state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const commerceFields = Object.keys(commerceSchema.shape).flatMap((key) => {
    const entry = formData.get(`commerce.${key}`);
    const value = typeof entry === "string" ? entry.trim() : entry;
    return value === null || value === "" ? [] : [[key, value]];
  });
  const parsed = manualCompanyCreationSchema.safeParse({
    name: formData.get("name"),
    contactEmail: formData.get("contactEmail"),
    website: formData.get("website") ?? undefined,
    country: formData.get("country") ?? undefined,
    city: formData.get("city") ?? undefined,
    segment: formData.get("segment") ?? undefined,
    contactName: formData.get("contactName") ?? undefined,
    contactRole: formData.get("contactRole") ?? undefined,
    summary: formData.get("summary") ?? undefined,
    tags: formData.get("tags") ?? undefined,
    fitScore: formData.get("fitScore") ?? undefined,
    nextFollowupAt: formData.get("nextFollowupAt") ?? undefined,
    commerce: Object.fromEntries(commerceFields),
  });
  if (!parsed.success) {
    const [invalidField, commerceField] = parsed.error.issues[0]?.path ?? [];
    if (invalidField === "name") return { error: "Enter a company name up to 160 characters." };
    if (invalidField === "contactEmail") return { error: "Enter a valid business email address." };
    if (invalidField === "summary") return { error: "Enter profile notes up to 5,000 characters." };
    if (invalidField === "tags") return { error: "Enter product interests up to 2,000 characters." };
    if (invalidField === "fitScore") return { error: "Enter a fit score from 1 to 10." };
    if (invalidField === "nextFollowupAt") return { error: "Choose a valid follow-up date and time." };
    if (invalidField === "commerce") {
      if (commerceField === "email") return { error: "Enter a valid billing email address." };
      if (commerceField === "termsDays") return { error: "Enter payment terms from 0 to 365 days." };
      return { error: "Review the billing and shipping fields and try again." };
    }
    return { error: "Review the company and contact fields and try again." };
  }

  const website = normalizeWebsite(parsed.data.website);
  if (parsed.data.website && !website) return { error: "Enter a valid company website." };
  const { commerce, fitScore, summary, tags, nextFollowupAt } = parsed.data;
  const interestTags = tags.split(/[,，、]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 50);
  const followupDueAt = nextFollowupAt ? new Date(nextFollowupAt).toISOString() : null;
  const admin = createSupabaseAdmin();
  const { data: company, error: companyError } = await admin
    .from("companies")
    .insert({
      name: parsed.data.name,
      website,
      domain: domainFromWebsite(website),
      country: parsed.data.country || null,
      city: parsed.data.city || null,
      segment: parsed.data.segment || null,
      source: "manual",
      status: "new",
    })
    .select("id")
    .single();
  if (companyError || !company) {
    if (companyError?.code === "P0001" && companyError.message.startsWith("Plan limit reached:")) return { error: companyError.message };
    return { error: companyError?.code === "23505" ? "A company with this domain already exists." : "The company could not be created." };
  }

  async function discardIncompleteCompany(companyId: string): Promise<CrmActionState> {
    const { error: cleanupError } = await admin.from("companies").delete().eq("id", companyId);
    if (cleanupError) return { error: "The company details could not be saved. Refresh Companies before retrying." };
    return { error: "The company details could not be saved. No partial record was kept." };
  }

  async function saveCompanyRows(writes: PromiseLike<{ error: unknown }>[]) {
    const results = await Promise.allSettled(writes);
    return results.every((result) => result.status === "fulfilled" && !result.value.error);
  }

  // The primary contact can link pre-existing email tags to this company. Save
  // optional details first so a failure here cannot delete those tags on rollback.
  const profileWrites = [];
  if (summary || fitScore !== "" || interestTags.length) {
    profileWrites.push(admin.from("company_profiles").insert({
      company_id: company.id,
      summary: summary || null,
      fit_score: fitScore === "" ? null : fitScore,
      interest_tags: interestTags,
    }));
  }
  const hasCommerce = Object.keys(commerce).some((key) => key !== "currency")
    || (commerce.currency && commerce.currency !== commerceDefaults().currency);
  if (hasCommerce) {
    profileWrites.push(admin.from("customer_billing_profiles").insert({ company_id: company.id, profile: commerce, updated_by: viewer.id }));
  }
  if (!await saveCompanyRows(profileWrites)) return discardIncompleteCompany(company.id);

  // The pipeline insert can create a follow-up task linked to the primary contact.
  const contactResult = await admin.from("contacts").insert({
    company_id: company.id,
    name: parsed.data.contactName || null,
    role: parsed.data.contactRole || null,
    email: parsed.data.contactEmail,
    verification_status: "unverified",
  }).select("id").single();
  if (contactResult.error || !contactResult.data) return discardIncompleteCompany(company.id);

  const writes = [
    admin.from("pipeline").insert({
      company_id: company.id,
      owner_id: viewer.id,
      ...(followupDueAt ? { next_followup_at: followupDueAt } : {}),
    }),
    admin.from("events").insert({ company_id: company.id, actor_id: viewer.id, type: "company_created", data: { summary: `${parsed.data.name} was added manually.` } }),
  ];
  if (followupDueAt) {
    writes.push(admin.from("events").insert({
      company_id: company.id,
      actor_id: viewer.id,
      type: "followup_scheduled",
      data: { summary: `Next follow-up scheduled for ${followupDueAt}.`, dueAt: followupDueAt },
    }));
  }
  if (!await saveCompanyRows(writes)) return discardIncompleteCompany(company.id);

  try { await enrollNewLeadFlows(contactResult.data.id, undefined, { deferExecution: true }); }
  catch (error) { console.error("Company saved, but new-lead enrollment failed:", error); }
  await enrollCompanyEvent({ type: "company_segment_changed", conversationId: `company:${company.id}`, companyId: company.id, contactId: contactResult.data.id, segment: parsed.data.segment || null });

  refreshCrm();
  return { success: `${parsed.data.name} was added.`, companyId: company.id };
}

export async function updateCompanyFields(companyId: string, input: unknown): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  if (!z.uuid().safeParse(companyId).success) return { error: "Choose a valid company profile." };
  const parsed = companyProfileChangesSchema.safeParse(input);
  if (!parsed.success) return { error: `Check ${parsed.error.issues[0]?.path.join(".") || "the requested fields"}: ${parsed.error.issues[0]?.message || "invalid value"}` };
  const changes = parsed.data;
  if (changes.website !== undefined) {
    const website = normalizeWebsite(changes.website);
    if (changes.website && !website) return { error: "Enter a valid company website." };
    changes.website = website || "";
  }
  const { data, error } = await createSupabaseAdmin().rpc("patch_company_profile_fields", { p_company_id: companyId, p_actor_id: viewer.id, p_changes: changes });
  if (error) return { error: error.code === "23505" ? "This website or contact email already belongs to another profile." : error.code === "P0001" ? error.message : "The requested profile fields could not be saved. Please retry." };
  if (!data?.companyName) return { error: "The profile update could not be confirmed. Refresh before retrying." };
  if (data.contactCreated && data.contactId) {
    try { await enrollNewLeadFlows(data.contactId, undefined, { deferExecution: true }); }
    catch (reason) { console.error("Contact saved, but flow enrollment failed:", reason); }
  }
  if (data.segmentChanged) await enrollCompanyEvent({ type: "company_segment_changed", conversationId: `company:${companyId}`, companyId, contactId: data.contactId, segment: changes.segment! });
  refreshCompany(companyId);
  return { success: `${data.companyName} was updated.` };
}

export async function updateCompany(companyId: string, _state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const id = z.string().uuid().safeParse(companyId);
  const commerce = commerceSchema.safeParse(Object.fromEntries(Object.keys(commerceSchema.shape).map((key) => [key, formData.get(`commerce.${key}`) ?? ""])));
  if (!commerce.success) return { error: "Review the billing email, payment terms, and shipping details." };
  const parsed = companyUpdateSchema.safeParse({
    name: formData.get("name"), website: formData.get("website"), country: formData.get("country"), city: formData.get("city"),
    segment: formData.get("segment"), contactName: formData.get("contactName"), contactRole: formData.get("contactRole"), contactEmail: formData.get("contactEmail"),
    nextFollowupAt: formData.get("nextFollowupAt"), summary: formData.get("summary"), fitScore: formData.get("fitScore") || "", tags: formData.get("tags"),
  });
  if (!id.success || !parsed.success) return { error: "Review the company and contact fields and try again." };
  const website = normalizeWebsite(parsed.data.website);
  if (parsed.data.website && !website) return { error: "Enter a valid company website." };

  const admin = createSupabaseAdmin();
  const [{ data: company }, { data: previousPipeline, error: pipelineReadError }] = await Promise.all([
    admin.from("companies").select("id,name,segment").eq("id", id.data).maybeSingle(),
    admin.from("pipeline").select("owner_id,next_followup_at").eq("company_id", id.data).maybeSingle(),
  ]);
  if (!company) return { error: "The company no longer exists." };
  if (pipelineReadError) return { error: "The account follow-up could not be loaded. Please try again." };
  const segment = parsed.data.segment || null;
  const tags = (parsed.data.tags || "").split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 50);
  const existingBilling = await admin.from("customer_billing_profiles").select("profile").eq("company_id", id.data).maybeSingle();
  if (existingBilling.error) return { error: "Billing details could not be loaded. Please try again." };
  const writes = await Promise.all([
    admin.from("customer_billing_profiles").upsert({ company_id: id.data, profile: { ...existingBilling.data?.profile, ...commerce.data }, updated_by: viewer.id, updated_at: new Date().toISOString() }),
    admin.from("companies").update({
      name: parsed.data.name, website, domain: domainFromWebsite(website), country: parsed.data.country || null, city: parsed.data.city || null,
      segment,
    }).eq("id", id.data),
    admin.from("pipeline").upsert({
      company_id: id.data, next_followup_at: parsed.data.nextFollowupAt ? new Date(parsed.data.nextFollowupAt).toISOString() : null, updated_at: new Date().toISOString(),
    }, { onConflict: "company_id" }),
    admin.from("company_profiles").upsert({
      company_id: id.data, summary: parsed.data.summary || null, fit_score: parsed.data.fitScore === "" ? null : parsed.data.fitScore,
      interest_tags: tags, updated_at: new Date().toISOString(),
    }, { onConflict: "company_id" }),
  ]);
  if (writes.some((result) => result.error)) return { error: "The company could not be updated." };

  const { data: primaryContact } = await admin.from("contacts").select("id").eq("company_id", id.data).order("created_at").order("id").limit(1).maybeSingle();
  if (parsed.data.contactEmail) {
    const contactValues = { name: parsed.data.contactName || null, role: parsed.data.contactRole || null, email: parsed.data.contactEmail };
    const contactResult = primaryContact
      ? await admin.from("contacts").update(contactValues).eq("id", primaryContact.id)
      : await admin.from("contacts").insert({ company_id: id.data, ...contactValues, verification_status: "unverified" });
    if (contactResult.error) return { error: "Company details were saved, but the contact email could not be updated." };
  }
  const followupDueAt = parsed.data.nextFollowupAt ? new Date(parsed.data.nextFollowupAt).toISOString() : null;
  await admin.from("events").insert({ company_id: id.data, actor_id: viewer.id, type: "company_updated", data: { summary: `${parsed.data.name} details were updated.` } });
  if (followupDueAt && followupDueAt !== previousPipeline?.next_followup_at) await admin.from("events").insert({ company_id: id.data, actor_id: viewer.id, type: "followup_scheduled", data: { summary: `Next follow-up scheduled for ${new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai" }).format(new Date(followupDueAt))}.` } });
  const { data: automationContact } = await admin.from("contacts").select("id").eq("company_id", id.data).order("created_at").limit(1).maybeSingle();
  if (!primaryContact && parsed.data.contactEmail && automationContact) await enrollNewLeadFlows(automationContact.id, undefined, { deferExecution: true });
  if (company.segment !== segment) await enrollCompanyEvent({ type: "company_segment_changed", conversationId: `company:${id.data}`, companyId: id.data, contactId: automationContact?.id ?? null, segment });
  refreshCompany(id.data);
  return { success: `${parsed.data.name} was updated.` };
}

export async function bulkUpdateCompanies(companyIds: string[], action: string): Promise<CrmActionState> {
  const parsed = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), action: z.enum(["delete"]) }).safeParse({ ids: companyIds, action });
  if (!parsed.success) return { error: "Select at least one valid company." };
  await requireWorkspaceMember(["admin"]);
  const admin = createSupabaseAdmin();
  if (parsed.data.action === "delete") {
    const { data, error } = await admin.from("companies").delete().in("id", parsed.data.ids).select("id");
    if (error) return { error: "The selected companies could not be deleted." };
    if (!data?.length) return { error: "The selected companies no longer exist. Refresh the list and try again." };
    refreshCrm();
    parsed.data.ids.forEach((id) => revalidatePath(`/companies/${id}`));
    revalidatePath("/invoices");
    return { success: `${data.length} ${data.length === 1 ? "company" : "companies"} deleted.` };
  }
  return { error: "Unsupported company action." };
}

export async function assignPipelineOwner(companyId: string, ownerId: string | null): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin"]);
  const parsed = z.object({ companyId: z.string().uuid(), ownerId: z.string().uuid().nullable() }).safeParse({ companyId, ownerId });
  if (!parsed.success) return { error: "Invalid lead assignment." };
  const admin = createSupabaseAdmin();
  const { data: ownerName, error } = await admin.rpc("assign_company_owner", {
    p_company_id: parsed.data.companyId, p_owner_id: parsed.data.ownerId, p_actor_id: viewer.id,
  });
  if (error) return { error: "The lead owner could not be updated." };
  refreshCompany(parsed.data.companyId);
  return { success: parsed.data.ownerId ? `Assigned to ${ownerName}.` : "Lead unassigned." };
}

export async function scheduleCompanyFollowup(companyId: string, dueAt: string): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const parsed = z.object({ companyId: z.uuid(), dueAt: z.union([z.literal(""), z.iso.datetime({ offset: true })]) }).safeParse({ companyId, dueAt });
  if (!parsed.success) return { error: "Choose a valid follow-up date and time." };
  const admin = createSupabaseAdmin();
  const { data: company, error: readError } = await admin.from("companies").select("id").eq("id", parsed.data.companyId).maybeSingle();
  if (readError || !company) return { error: "The company could not be loaded. Please refresh and retry." };
  // The database trigger saves/cancels the owner's task in this transaction.
  const { error } = await admin.from("pipeline").upsert({ company_id: company.id, next_followup_at: parsed.data.dueAt || null }, { onConflict: "company_id" });
  if (error) return { error: "The follow-up could not be saved. Please retry." };
  const { error: auditError } = await admin.from("events").insert({ company_id: company.id, actor_id: viewer.id,
    type: parsed.data.dueAt ? "followup_scheduled" : "followup_cancelled",
    data: { summary: parsed.data.dueAt ? `Next follow-up scheduled for ${parsed.data.dueAt}.` : "Scheduled follow-up cancelled.", dueAt: parsed.data.dueAt || null },
  });
  refreshCompany(company.id);
  if (auditError) return { error: "The follow-up was saved, but its activity entry could not be recorded. Refresh before retrying." };
  return { success: parsed.data.dueAt ? "Follow-up scheduled." : "Follow-up cancelled." };
}

export async function createEmailDraft(_state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const parsed = emailSchema.safeParse({ contactId: formData.get("contactId"), subject: formData.get("subject"), body: formData.get("body") });
  if (!parsed.success) return { error: "Choose a contact and enter a subject and message." };
  const admin = createSupabaseAdmin();
  const { data: contact } = await admin.from("contacts").select("id,company_id,email,unsubscribed,verification_status").eq("id", parsed.data.contactId).maybeSingle();
  if (!contact) return { error: "The selected contact no longer exists." };
  if (contact.unsubscribed) return { error: "This contact is unsubscribed and cannot receive outreach." };
  const { error } = await admin.from("emails").insert({ contact_id: contact.id, direction: "sent", subject: parsed.data.subject, body: parsed.data.body, status: "draft", step: 1 });
  if (error) return { error: "The email draft could not be saved." };
  await admin.from("events").insert({ company_id: contact.company_id, actor_id: viewer.id, type: "email_draft_created", data: { summary: `Draft created for ${contact.email}.` } });
  refreshCrm();
  return { success: "Draft saved. Nothing was sent." };
}

export async function createCatalog(_state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember();
  const parsed = catalogSchema.safeParse({ companyId: formData.get("companyId"), currency: formData.get("currency"), productSkus: formData.getAll("productSkus") });
  if (!parsed.success) return { error: "Choose a company and valid catalog options." };
  const admin = createSupabaseAdmin();
  const { data: company } = await admin.from("companies").select("id,name").eq("id", parsed.data.companyId).maybeSingle();
  if (!company) return { error: "The selected company no longer exists." };
  const rows = (await userProductRows(viewer.id, parsed.data.productSkus.length ? parsed.data.productSkus : undefined)).filter((row) => row.active);
  if (parsed.data.productSkus.length && rows.length !== new Set(parsed.data.productSkus).size) return { error: "One or more selected products are no longer active in your catalog." };
  if (rows.length > 100) return { error: "Select up to 100 products for this catalog." };
  if (rows.some((row) => row.currency !== parsed.data.currency)) return { error: "Choose products priced in the catalog currency. Update your product currency first." };
  const snapshot = rows.map(crmProduct);
  const productSkus = rows.map((row) => row.sku);
  const { data: catalog, error } = await admin.from("catalogs").insert({ user_id: viewer.id, company_id: company.id, product_skus: productSkus, product_snapshot: snapshot, currency: parsed.data.currency, version: 1 }).select("id,version,price_date,created_at").single();
  if (error) return { error: "The catalog selection could not be saved." };
  const version = catalog.version;
  await admin.from("events").insert({ company_id: company.id, actor_id: viewer.id, type: "catalog_created", data: { catalogId: catalog.id, summary: `Catalog v${version} created with ${productSkus.length} products.` } });
  let pdfReady = false;
  try {
    await ensureCompanyCatalogPdf({ id: catalog.id, company: company.name, productSkus, currency: parsed.data.currency, version, priceDate: catalog.price_date, createdAt: catalog.created_at, pdfUrl: null }, snapshot, viewer.id);
    pdfReady = true;
  } catch (error) { console.error("New catalog PDF generation failed", catalog.id, error); }
  refreshCrm();
  return { success: `Catalog v${version} saved for ${company.name}. ${pdfReady ? "PDF ready to preview and download." : "PDF preparation is pending; use Preview to retry."}` };
}

export async function createProduct(_state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember(["admin", "operator", "bd_manager"]);
  const parsed = productSchema.safeParse({
    sku: formData.get("sku"),
    name: formData.get("name"),
    description: formData.has("description") ? formData.get("description") : undefined,
    mediaUrls: formData.has("mediaUrls") ? formData.get("mediaUrls") : undefined,
    material: formData.get("material"),
    colors: formData.get("colors") || "",
    diameter: formData.get("diameter"),
    weight: formData.get("weight"),
    currency: formData.get("currency"),
    minimum1: formData.get("minimum1"),
    price1: formData.get("price1"),
    minimum2: formData.get("minimum2") || "",
    price2: formData.get("price2") || "",
    minimum3: formData.get("minimum3") || "",
    price3: formData.get("price3") || "",
    stockStatus: formData.get("stockStatus"),
    manualInventory: formData.has("manualInventory") ? formData.get("manualInventory") : undefined,
    leadTime: formData.get("leadTime"),
    imageUrl: formData.get("imageUrl"),
    active: formData.get("active") || "true",
    variants: formData.get("variants") || "[]",
  });
  if (!parsed.success) return { error: "Enter valid product details, pricing, and an optional image URL." };
  const optionalTiersAreComplete = (parsed.data.minimum2 === "") === (parsed.data.price2 === "") && (parsed.data.minimum3 === "") === (parsed.data.price3 === "");
  if (!optionalTiersAreComplete) return { error: "Each optional pricing tier needs both a minimum quantity and a price." };

  const parsedVariants = parseProductVariants(parsed.data.variants);
  if (!parsedVariants.success) return { error: "Add at least one valid product variant." };
  const optionsError = variantOptionsError(parsedVariants.data);
  if (optionsError) return { error: optionsError };
  if (new Set(parsedVariants.data.map(variant => variant.sku.toUpperCase())).size !== parsedVariants.data.length) return { error: "Each variant needs a unique SKU." };
  if (new Set(parsedVariants.data.map(variant => variant.id)).size !== parsedVariants.data.length) return { error: "Each variant needs a unique identifier." };
  if (parsedVariants.data.some(variant => !validVariantPrice(variant.price))) return { error: "Enter a valid non-negative price for every variant." };
  const variants = normalizeProductVariants(parsedVariants.data, parsed.data.currency, parsed.data.price1);
  const media = parseProductMedia(parsed.data.mediaUrls);
  if (!media.success) return { error: `Choose up to ${MAX_PRODUCT_MEDIA} valid product media files.` };
  const mediaUrls = parsed.data.mediaUrls === undefined ? undefined : [...new Set(media.data)];
  const images = [parsed.data.imageUrl, ...media.data, ...parsedVariants.data.map((variant) => variant.imageUrl), ...productDescriptionImages(parsed.data.description ?? "")];
  if (images.some((url) => url && privateProductImagePattern.exec(url)?.[1] && privateProductImagePattern.exec(url)?.[1] !== viewer.id)) return { error: "Choose images from your own account." };
  const mediaError = await validateProductMediaReferences(viewer, images);
  if (mediaError) return { error: mediaError };

  const colors = parsedVariants.data.map((variant) => variant.name);
  const tiers = [
    { minimum: parsed.data.minimum1, price: parsed.data.price1 },
    ...(parsed.data.minimum2 === "" ? [] : [{ minimum: parsed.data.minimum2, price: parsed.data.price2 as number }]),
    ...(parsed.data.minimum3 === "" ? [] : [{ minimum: parsed.data.minimum3, price: parsed.data.price3 as number }]),
  ].sort((a, b) => a.minimum - b.minimum);
  if (new Set(tiers.map((tier) => tier.minimum)).size !== tiers.length) return { error: "Pricing tier quantities must be unique." };

  const { error } = await createSupabaseAdmin().from("products").insert({
    sku: parsed.data.sku.toUpperCase(),
    name: parsed.data.name,
    material: parsed.data.material,
    color: colors.join(", "),
    diameter: parsed.data.diameter || null,
    weight: parsed.data.weight || null,
    price: parsed.data.price1,
    currency: parsed.data.currency,
    moq: parsed.data.minimum1,
    stock_status: parsed.data.manualInventory === null ? "Stock unknown" : parsed.data.stockStatus || "Not specified",
    lead_time: parsed.data.leadTime || "Not specified",
    image_url: mediaUrls === undefined ? parsed.data.imageUrl || null : productMediaCover(mediaUrls),
    tags: ["manual", ...(mediaUrls === undefined ? [] : [productMediaTag(mediaUrls)]), ...(parsed.data.manualInventory == null ? [] : [`manual-inventory:${parsed.data.manualInventory}`]), ...tiers.map((tier) => `price-tier:${tier.minimum}:${tier.price}`), variantTag(variants)],
    description: parsed.data.description ?? `Volume pricing: ${tiers.map((tier) => `${tier.minimum}+ ${parsed.data.currency} ${tier.price.toFixed(2)}`).join("; ")}.`,
    active: parsed.data.active === "true",
    sheet_updated_at: new Date().toISOString(),
  });
  if (error) return { error: error.code === "23505" ? "A product with this SKU already exists." : error.code === "P0001" && error.message.startsWith("Plan limit reached:") ? error.message : "The product could not be added." };
  revalidatePath("/products");
  revalidatePath("/company-quotations");
  revalidatePath("/customer-portal", "layout");
  return { success: `${parsed.data.name} was added.` };
}

export async function updateProduct(_state: CrmActionState, formData: FormData): Promise<CrmActionState> {
  const viewer = await requireWorkspaceMember();
  const originalSku = z.string().trim().min(2).max(100).safeParse(formData.get("originalSku"));
  const parsed = productSchema.safeParse({
    sku: formData.get("sku"), name: formData.get("name"), material: formData.get("material"), colors: formData.get("colors") || "",
    description: formData.has("description") ? formData.get("description") : undefined,
    mediaUrls: formData.has("mediaUrls") ? formData.get("mediaUrls") : undefined,
    diameter: formData.get("diameter"), weight: formData.get("weight"), currency: formData.get("currency"),
    minimum1: formData.get("minimum1"), price1: formData.get("price1"), minimum2: formData.get("minimum2") || "", price2: formData.get("price2") || "",
    minimum3: formData.get("minimum3") || "", price3: formData.get("price3") || "", stockStatus: formData.get("stockStatus"), leadTime: formData.get("leadTime"),
    manualInventory: formData.has("manualInventory") ? formData.get("manualInventory") : undefined,
    imageUrl: formData.get("imageUrl"), active: formData.get("active") || "true", variants: formData.get("variants") || "[]",
  });
  if (!originalSku.success) return { error: "Choose a valid product SKU." };
  if (!parsed.success) return { error: `Check ${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message}` };
  if (parsed.data.sku.toUpperCase() !== originalSku.data) return { error: "The product SKU is its permanent identifier. Edit variant SKUs instead." };
  const parsedVariants = parseProductVariants(parsed.data.variants);
  if (!parsedVariants.success) return { error: "Add at least one valid product variant." };
  const optionsError = variantOptionsError(parsedVariants.data);
  if (optionsError) return { error: optionsError };
  const media = parseProductMedia(parsed.data.mediaUrls);
  if (!media.success) return { error: `Choose up to ${MAX_PRODUCT_MEDIA} valid product media files.` };
  const mediaUrls = parsed.data.mediaUrls === undefined ? undefined : [...new Set(media.data)];
  const optionalTiersAreComplete = (parsed.data.minimum2 === "") === (parsed.data.price2 === "") && (parsed.data.minimum3 === "") === (parsed.data.price3 === "");
  if (!optionalTiersAreComplete) return { error: "Each optional pricing tier needs both a minimum quantity and a price." };
  const tiers = [
    { minimum: parsed.data.minimum1, price: parsed.data.price1 },
    ...(parsed.data.minimum2 === "" ? [] : [{ minimum: parsed.data.minimum2, price: parsed.data.price2 as number }]),
    ...(parsed.data.minimum3 === "" ? [] : [{ minimum: parsed.data.minimum3, price: parsed.data.price3 as number }]),
  ].sort((a, b) => a.minimum - b.minimum);
  if (new Set(tiers.map((tier) => tier.minimum)).size !== tiers.length) return { error: "Pricing tier quantities must be unique." };
  const colors = parsedVariants.data.map((variant) => variant.name);
  const admin = createSupabaseAdmin();
  const [current] = await userProductRows(viewer.id, [originalSku.data]);
  if (!current) return { error: "This product is unavailable. Refresh Products before editing." };
  const expectedVersion = String(formData.get("overrideVersion") || "");
  if (expectedVersion !== (current.override_version ?? "")) return { error: "Your saved product changed in another tab. Reload this page before saving." };
  const images = [parsed.data.imageUrl, ...media.data, ...parsedVariants.data.map((variant) => variant.imageUrl), ...productDescriptionImages(parsed.data.description ?? "")];
  if (images.some((url) => url && privateProductImagePattern.exec(url)?.[1] && privateProductImagePattern.exec(url)?.[1] !== viewer.id)) return { error: "Choose images from your own account." };
  const mediaError = await validateProductMediaReferences(viewer, images);
  if (mediaError) return { error: mediaError };
  if (new Set(parsedVariants.data.map((variant) => variant.sku.trim().toUpperCase())).size !== parsedVariants.data.length) return { error: "Each variant needs a unique SKU." };
  if (new Set(parsedVariants.data.map((variant) => variant.id)).size !== parsedVariants.data.length) return { error: "Each variant needs a unique identifier. Remove the duplicate and add it again." };
  if (parsedVariants.data.some((variant) => !validVariantPrice(variant.price))) return { error: "Enter a valid non-negative price for every variant." };
  const variants = normalizeProductVariants(parsedVariants.data, parsed.data.currency, tiers[0].price, { price: current.price, variants: variantsFromTags(current.tags ?? [], [], current.sku, String(current.price ?? ""), current.stock_status ?? "") });
  const metadata = productEditMetadata(current, [...tiers.map((tier) => `price-tier:${tier.minimum}:${tier.price}`), variantTag(variants)], `Volume pricing: ${tiers.map((tier) => `${tier.minimum}+ ${parsed.data.currency} ${tier.price.toFixed(2)}`).join("; ")}.`, parsed.data.manualInventory, { description: parsed.data.description, mediaUrls });
  const changes = {
    name: parsed.data.name, material: parsed.data.material, color: colors.join(", "),
    diameter: parsed.data.diameter || null, weight: parsed.data.weight || null, price: tiers[0].price, currency: parsed.data.currency,
    moq: tiers[0].minimum, stock_status: parsed.data.manualInventory === null ? "Stock unknown" : parsed.data.stockStatus || "Not specified", lead_time: parsed.data.leadTime || "Not specified",
    image_url: mediaUrls === undefined ? parsed.data.imageUrl || null : productMediaCover(mediaUrls), active: parsed.data.active === "true",
    ...metadata,
  };
  const values = { user_id: viewer.id, product_sku: originalSku.data, data: changes, updated_at: new Date().toISOString() };
  const write = expectedVersion
    ? admin.from("user_product_overrides").update(values).eq("user_id", viewer.id).eq("product_sku", originalSku.data).eq("updated_at", expectedVersion)
    : admin.from("user_product_overrides").insert(values);
  const { data: saved, error } = await write.select("product_sku").maybeSingle();
  if (error || !saved) return { error: error?.code === "23505" || !error ? "Your saved product changed in another tab. Reload before saving." : "Your product details could not be saved. Please retry." };
  revalidatePath("/products");
  revalidatePath(`/products/${encodeURIComponent(originalSku.data)}`);
  revalidatePath("/company-quotations");
  return { success: `${parsed.data.name} was saved to your private product catalog.` };
}
