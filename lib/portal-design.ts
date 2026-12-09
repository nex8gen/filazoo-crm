import { z } from "zod";
import type { PortalInvoice, PortalMessage, PortalShipment } from "./customer-portal.ts";
import { invoiceLabel } from "./invoices.ts";
import { websiteImagePathPattern } from "./website-image.ts";
import { websiteBlogSlugPattern, websiteRoutePattern } from "./portal-website-routes.ts";
import { websiteMenuHref, websiteMenuRoute } from "./website-menu-links.ts";
import { sanitizeWebsitePageContent } from "./website-page-content.ts";
import { websiteRedirectsSchema } from "./website-redirects.ts";
import { websiteProductSegmentPattern } from "./website-catalog.ts";

export const portalSectionTypes = ["overview", "tracking", "invoice", "messages", "content"] as const;
export const portalSectionSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  type: z.enum(portalSectionTypes),
  title: z.string().trim().min(1).max(80),
  body: z.string().trim().max(2000),
  enabled: z.boolean(),
}).strict();
export const websiteColorSchema = z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/)]);
export const websiteImageUrlSchema = z.union([z.literal(""), z.url({ protocol: /^https$/ }).max(2000), z.string().regex(websiteImagePathPattern)]);
export const websiteLinkSchema = z.string().max(2000).refine(value => {
  if (!value || websiteRoutePattern.test(value) || /^#[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)) return true;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /^tel:\+?[0-9 ()-]{3,30}$/.test(value)) return true;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; }
}, "Use a website page, an HTTPS URL, an email link, or a phone link.");
export const websiteBlockTypes = ["heading", "text", "image", "button", "group", "card", "slide", "faq", "testimonial", "stat", "icon", "video", "divider", "spacer"] as const;
export const websiteBlockStyleSchema = z.object({
  alignment: z.enum(["inherit", "left", "center", "right"]).optional(),
  fontSize: z.number().int().min(10).max(96).optional(),
  fontWeight: z.enum(["400", "500", "600", "700"]).optional(),
  color: websiteColorSchema.optional(), background: websiteColorSchema.optional(),
  padding: z.number().int().min(0).max(80).optional(), gap: z.number().int().min(0).max(64).optional(),
  radius: z.number().int().min(0).max(48).optional(), columns: z.number().int().min(1).max(4).optional(),
  mobileColumns: z.number().int().min(1).max(2).optional(),
  height: z.number().int().min(0).max(600).optional(),
  width: z.enum(["auto", "full"]).optional(),
  buttonStyle: z.enum(["solid", "outline", "text"]).optional(),
  imageAspect: z.enum(["natural", "square", "landscape", "portrait"]).optional(),
  imageFit: z.enum(["cover", "contain"]).optional(),
  desktopVisible: z.boolean().optional(), mobileVisible: z.boolean().optional(),
}).strict();
const websiteBlockFields = {
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), type: z.enum(websiteBlockTypes), enabled: z.boolean(),
  title: z.string().trim().max(120), text: z.string().trim().max(4000),
  imageUrl: websiteImageUrlSchema,
  alt: z.string().trim().max(200), link: websiteLinkSchema,
  icon: z.enum(["building", "package", "truck", "shield", "check", "star", "mail", "globe"]).optional(),
  rating: z.number().int().min(0).max(5).optional(), newTab: z.boolean().optional(),
  headingLevel: z.enum(["h1", "h2", "h3"]).optional(),
  binding: z.enum(["title", "body", "image", "button", "eyebrow", "email", "page-title", "page-link"]).optional(),
  contentOverride: z.boolean().optional(),
  sourcePageId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional(),
  style: websiteBlockStyleSchema.optional(),
};
const websiteLeafBlockSchema = z.object(websiteBlockFields).strict();
const websiteChildBlockSchema = websiteLeafBlockSchema.extend({ children: z.array(websiteLeafBlockSchema).max(24).optional() });
export const portalWebsiteBlockSchema = websiteLeafBlockSchema.extend({ children: z.array(websiteChildBlockSchema).max(24).optional() });
export const websiteSectionStyleSchema = z.object({
  columns: z.number().int().min(1).max(4).optional(), mobileColumns: z.number().int().min(1).max(2).optional(),
  gap: z.number().int().min(0).max(64).optional(),
  paddingTop: z.number().int().min(0).max(160).optional(), paddingBottom: z.number().int().min(0).max(160).optional(),
  paddingX: z.number().int().min(0).max(120).optional(), maxWidth: z.number().int().min(320).max(1600).optional(),
  background: websiteColorSchema.optional(), color: websiteColorSchema.optional(),
  backgroundImageUrl: websiteImageUrlSchema.optional(),
  headingSize: z.number().int().min(20).max(96).optional(), textSize: z.number().int().min(10).max(32).optional(),
  mobileHeight: z.number().int().min(160).max(900).optional(),
  imagePosition: z.enum(["left", "right"]).optional(), overlay: z.number().int().min(0).max(80).optional(),
  contentPosition: z.enum(["start", "center", "end"]).optional(),
  desktopVisible: z.boolean().optional(), mobileVisible: z.boolean().optional(),
  autoPlay: z.boolean().optional(), slideInterval: z.number().int().min(3).max(15).optional(),
}).strict();
export const portalWebsiteSectionSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  type: z.enum(["hero", "text", "image", "contact", "links", "columns", "gallery", "faq", "testimonials", "statistics", "banner", "slideshow", "logos", "products", "video", "spacer"]),
  name: z.string().trim().max(120).optional(),
  title: z.string().trim().max(120),
  body: z.string().trim().max(4000),
  enabled: z.boolean(),
  imageUrl: websiteImageUrlSchema,
  buttonLabel: z.string().trim().max(60),
  buttonPage: z.string().regex(websiteRoutePattern),
  height: z.number().int().min(160).max(900),
  alignment: z.enum(["left", "center"]),
  blocks: z.array(portalWebsiteBlockSchema).max(60).optional(),
  style: websiteSectionStyleSchema.optional(),
}).strict().superRefine((section, ctx) => {
  const ids = new Set<string>(); let count = 0;
  const visit = (blocks: z.infer<typeof portalWebsiteBlockSchema>[]) => {
    for (const block of blocks) {
      count++;
      if (ids.has(block.id)) ctx.addIssue({ code: "custom", path: ["blocks"], message: "Element IDs must be unique within a section." });
      ids.add(block.id);
      if (block.children?.length && !["group", "card", "slide", "faq"].includes(block.type)) ctx.addIssue({ code: "custom", path: ["blocks"], message: "Only containers and FAQ items can hold nested elements." });
      if (block.children) visit(block.children);
    }
  };
  visit(section.blocks ?? []);
  if (count > 60) ctx.addIssue({ code: "custom", path: ["blocks"], message: "A section supports up to 60 elements." });
});
export const websiteContentPageTemplates = [
  { id: "default", title: "Default page" },
  { id: "wide", title: "Wide page" },
] as const;
export const websiteContentPageTemplateNameLimit = 25;
export const websiteContentPageTemplateLimit = 30;
export const websiteProductTemplateNameLimit = 25;
export const websiteProductTemplateLimit = 30;
export const websiteDefaultProductTemplateName = "Default product";
export const websiteProductTemplateIdSchema = z.string().regex(/^product-template-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/);
const websiteContentPageLayoutSchema = z.enum(websiteContentPageTemplates.map(template => template.id));
const websiteContentPageTemplateIdSchema = z.string().regex(/^page-template-[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/);
const websitePageSectionsSchema = z.array(portalWebsiteSectionSchema).max(20)
  .refine(sections => new Set(sections.map(section => section.id)).size === sections.length, "Section IDs must be unique.");
const portalWebsitePageTemplateSchema = z.object({
  id: websiteContentPageTemplateIdSchema,
  name: z.string().trim().min(1, "Enter a template name.").max(websiteContentPageTemplateNameLimit),
  layout: websiteContentPageLayoutSchema,
  sections: websitePageSectionsSchema,
}).strict();
const portalWebsiteProductTemplateSchema = z.object({
  id: websiteProductTemplateIdSchema,
  name: z.string().trim().min(1, "Enter a template name.").max(websiteProductTemplateNameLimit),
  sections: websitePageSectionsSchema,
}).strict();

export const websitePageMetafieldLimit = 40;
export const websitePageMetafieldKeyPattern = /^[a-z][a-z0-9_-]{0,39}\.[a-z][a-z0-9_-]{0,63}$/;
const websitePageMetafieldKeySchema = z.string().regex(websitePageMetafieldKeyPattern, "Enter a namespace and key, such as custom.summary.");
const websitePageDateSchema = z.iso.datetime({ offset: true });
const websitePageBodySchema = z.string().max(60000).transform(sanitizeWebsitePageContent).pipe(z.string().max(60000));

export const portalWebsitePageSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).refine(id => id !== "account", "This page address is reserved."),
  contentId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional(),
  title: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  bodyHtml: websitePageBodySchema.optional(),
  publishAt: websitePageDateSchema.optional(),
  updatedAt: websitePageDateSchema.optional(),
  templateId: z.union([websiteContentPageLayoutSchema, websiteContentPageTemplateIdSchema]).optional(),
  seoTitle: z.string().trim().max(70).optional(),
  seoDescription: z.string().trim().max(160).optional(),
  metafields: z.record(websitePageMetafieldKeySchema, z.string().max(2000))
    .refine(fields => Object.keys(fields).length <= websitePageMetafieldLimit, "A page supports up to 40 metafields.").optional(),
  sections: websitePageSectionsSchema,
}).strict().refine(page => page.id !== "home" || !page.publishAt, { path: ["publishAt"], message: "Keep the home page visible at all times." });

export const portalWebsiteBlogPostLimit = 100;
export const portalWebsiteBlogSlugSchema = z.string().regex(websiteBlogSlugPattern, "Use up to 64 lowercase letters and digits, with hyphens between words.");
export const portalWebsiteBlogPostSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  slug: portalWebsiteBlogSlugSchema,
  title: z.string().trim().min(1, "Enter a blog post title.").max(120),
  excerpt: z.string().trim().max(300),
  body: z.string().trim().max(12000),
  enabled: z.boolean(),
}).strict().refine(post => !post.enabled || post.body.length > 0, { path: ["body"], message: "Add content before making this post visible." });

const portalBrandNameSchema = z.string().trim().min(1).max(80);
const portalAnnouncementSchema = z.string().trim().max(300);
const portalFooterTextSchema = z.string().trim().max(200);
const portalSupportEmailSchema = z.union([z.literal(""), z.email().max(254)]);
const websiteSupportPhoneSchema = z.string().trim().max(30).refine(value => {
  const number = value.replace(/\D/gu, "");
  return /^\+?[0-9 ().-]+$/u.test(value) && number.length >= 7 && number.length <= 15;
}, "Enter a phone number with 7 to 15 digits.");

function isWebsiteHttpsLink(value: string) {
  return /^https:\/\//iu.test(value) && Boolean(websiteMenuHref(value));
}

const websiteChatUrlSchema = z.string().trim().max(2000).refine(isWebsiteHttpsLink, "Enter an HTTPS link for customer chat.");
const websiteHeaderDestinationSchema = z.string().trim().max(2000).refine(value => isWebsiteHttpsLink(value) || Boolean(websiteMenuRoute(value)), "Use a website page or an HTTPS URL.");
const websiteNavigationSchema = z.array(z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), label: z.string().trim().min(1).max(60), link: websiteLinkSchema, enabled: z.boolean(),
}).strict()).max(16).refine(items => new Set(items.map(item => item.id)).size === items.length, "Navigation IDs must be unique.");

export const websiteMenuLimit = 30;
export const websiteMenuItemLimit = 100;
export const websiteMenuMaxDepth = 3;

const websiteMenuIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).refine(id => id !== "new", "This menu ID is reserved.");
const websiteMenuLeafSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  label: z.string().trim().min(1, "Enter a menu item label.").max(60),
  link: z.string().trim().max(2000).refine(link => !link || Boolean(websiteMenuHref(link)), "Use a website page, a local path, an HTTPS URL, an email link, or a phone link."),
  enabled: z.boolean(),
}).strict();
const websiteMenuChildSchema = websiteMenuLeafSchema.extend({ children: z.array(websiteMenuLeafSchema).max(websiteMenuItemLimit).optional() });
const websiteMenuItemSchema = websiteMenuLeafSchema.extend({ children: z.array(websiteMenuChildSchema).max(websiteMenuItemLimit).optional() });
const websiteMenuSchema = z.object({
  id: websiteMenuIdSchema,
  name: z.string().trim().min(1, "Enter a menu name.").max(80),
  handle: z.string().regex(/^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/, "Use up to 64 lowercase letters, numbers, hyphens, or underscores in the handle."),
  items: z.array(websiteMenuItemSchema).max(websiteMenuItemLimit),
}).strict().superRefine((menu, ctx) => {
  const ids = new Set<string>();
  let count = 0;
  function visit(items: WebsiteMenuItem[]) {
    for (const item of items) {
      ids.add(item.id);
      count++;
      if (item.children) visit(item.children);
    }
  }
  visit(menu.items);
  if (count !== ids.size) ctx.addIssue({ code: "custom", path: ["items"], message: "Item IDs must be unique within a menu." });
  if (count > websiteMenuItemLimit) ctx.addIssue({ code: "custom", path: ["items"], message: `A menu supports up to ${websiteMenuItemLimit} items.` });
});

export type WebsiteMenuItem = z.infer<typeof websiteMenuLeafSchema> & { children?: WebsiteMenuItem[] };
export type WebsiteMenu = z.infer<typeof websiteMenuSchema>;

export const portalWebsiteTemplates = [
  { id: "product", label: "Product page" },
  { id: "category", label: "Category page" },
] as const;
export const portalWebsiteRegularPageLimit = 50;
export const portalWebsitePageLimit = portalWebsiteRegularPageLimit + portalWebsiteTemplates.length;

export function portalWebsiteRegularPageCount(pages: readonly { id: string }[]) {
  return pages.filter(page => !portalWebsiteTemplates.some(template => template.id === page.id)).length;
}

const websiteAppearanceSchema = z.object({
  colorScheme: z.enum(["light", "dark"]).optional(),
  font: z.enum(["sans", "serif", "mono"]).optional(),
  background: websiteColorSchema.optional(),
  color: websiteColorSchema.optional(),
  language: z.enum(["en", "zh-CN"]).optional(),
}).strict();

export const portalWebsiteSchema = z.object({
  pages: z.array(portalWebsitePageSchema).min(1).max(portalWebsitePageLimit),
  pageTemplates: z.array(portalWebsitePageTemplateSchema).max(websiteContentPageTemplateLimit).optional(),
  productTemplates: z.array(portalWebsiteProductTemplateSchema).max(websiteProductTemplateLimit).optional(),
  productTemplateAssignments: z.record(z.string().regex(websiteProductSegmentPattern), websiteProductTemplateIdSchema).optional(),
  pageMetafieldDefinitions: z.array(websitePageMetafieldKeySchema).max(websitePageMetafieldLimit)
    .refine(keys => new Set(keys).size === keys.length, "Metafield definition keys must be unique.").optional(),
  blogPosts: z.array(portalWebsiteBlogPostSchema).max(portalWebsiteBlogPostLimit).optional(),
  menus: z.array(websiteMenuSchema).max(websiteMenuLimit).optional(),
  redirects: websiteRedirectsSchema.optional(),
  appearance: websiteAppearanceSchema.optional(),
  announcement: portalAnnouncementSchema.optional(),
  header: z.object({
    enabled: z.boolean().optional(), showBrand: z.boolean().optional(), showLogo: z.boolean().optional(),
    brandName: portalBrandNameSchema.optional(), logoUrl: websiteImageUrlSchema.optional(), navigation: websiteNavigationSchema.optional(),
    mobileLogoUrl: websiteImageUrlSchema.optional(), mobileLogoWidth: z.number().int().min(40).max(240).optional(),
    menuId: websiteMenuIdSchema.optional(), mobileMenuId: websiteMenuIdSchema.optional(), showNavigation: z.boolean().optional(),
    showAccount: z.boolean().optional(), showSignIn: z.boolean().optional(), showSignUp: z.boolean().optional(),
    showQuoteCart: z.boolean().optional(), showSearch: z.boolean().optional(), showChatSupport: z.boolean().optional(),
    accountLabel: z.string().trim().max(60).optional(), logoWidth: z.number().int().min(40).max(240).optional(),
    supportPhone: websiteSupportPhoneSchema.optional(), supportChatUrl: websiteChatUrlSchema.optional(),
    helpLink: websiteHeaderDestinationSchema.optional(), registrationLink: websiteHeaderDestinationSchema.optional(),
    sticky: z.boolean().optional(), background: websiteColorSchema.optional(), color: websiteColorSchema.optional(),
    padding: z.number().int().min(8).max(64).optional(),
  }).strict().optional(),
  navigation: websiteNavigationSchema.optional(),
  footer: z.object({
    enabled: z.boolean().optional(), showBrand: z.boolean().optional(), showEmail: z.boolean().optional(), showNavigation: z.boolean().optional(),
    brandName: portalBrandNameSchema.optional(), text: portalFooterTextSchema.optional(), supportEmail: portalSupportEmailSchema.optional(), navigation: websiteNavigationSchema.optional(),
    menuId: websiteMenuIdSchema.optional(),
    background: websiteColorSchema.optional(), color: websiteColorSchema.optional(), padding: z.number().int().min(8).max(100).optional(),
  }).strict().optional(),
}).strict().superRefine((website, ctx) => {
  if (portalWebsiteRegularPageCount(website.pages) > portalWebsiteRegularPageLimit)
    ctx.addIssue({ code: "custom", path: ["pages"], message: `A website supports up to ${portalWebsiteRegularPageLimit} pages plus the product and category templates.` });
  if (new Set(website.pages.map(page => page.id)).size !== website.pages.length)
    ctx.addIssue({ code: "custom", path: ["pages"], message: "Website page IDs must be unique." });
  if (new Set(website.pages.map(page => page.contentId ?? page.id)).size !== website.pages.length)
    ctx.addIssue({ code: "custom", path: ["pages"], message: "Website page content IDs must be unique." });
  if (website.pages.filter(page => page.id === "home" && page.enabled).length !== 1)
    ctx.addIssue({ code: "custom", path: ["pages"], message: "Keep one visible website home page." });
  const templates = website.pageTemplates ?? [];
  if (new Set(templates.map(template => template.id)).size !== templates.length)
    ctx.addIssue({ code: "custom", path: ["pageTemplates"], message: "Page template IDs must be unique." });
  const templateNames = [...websiteContentPageTemplates.map(template => template.title), ...templates.map(template => template.name)];
  if (new Set(templateNames.map(name => name.toLowerCase())).size !== templateNames.length)
    ctx.addIssue({ code: "custom", path: ["pageTemplates"], message: "Choose a unique page template name." });
  const productTemplates = website.productTemplates ?? [];
  const productTemplateNames = [websiteDefaultProductTemplateName, ...productTemplates.map(template => template.name)];
  if (new Set(productTemplates.map(template => template.id)).size !== productTemplates.length)
    ctx.addIssue({ code: "custom", path: ["productTemplates"], message: "Product template IDs must be unique." });
  if (new Set(productTemplateNames.map(name => name.toLowerCase())).size !== productTemplateNames.length)
    ctx.addIssue({ code: "custom", path: ["productTemplates"], message: "Choose a unique product template name." });
  if (website.pages.some(page => (page.id === "home" || portalWebsiteTemplates.some(template => template.id === page.id))
    && page.templateId && websiteContentPageTemplateIdSchema.safeParse(page.templateId).success))
    ctx.addIssue({ code: "custom", path: ["pages"], message: "Custom page templates are available for content pages." });
  if (website.blogPosts) {
    if (new Set(website.blogPosts.map(post => post.id)).size !== website.blogPosts.length)
      ctx.addIssue({ code: "custom", path: ["blogPosts"], message: "Blog post IDs must be unique." });
    if (new Set(website.blogPosts.map(post => post.slug)).size !== website.blogPosts.length)
      ctx.addIssue({ code: "custom", path: ["blogPosts"], message: "Each blog post needs a unique URL slug." });
  }
  const menuIds = new Set(website.menus?.map(menu => menu.id));
  if (website.menus && menuIds.size !== website.menus.length)
    ctx.addIssue({ code: "custom", path: ["menus"], message: "Menu IDs must be unique." });
  if (website.menus && new Set(website.menus.map(menu => menu.handle)).size !== website.menus.length)
    ctx.addIssue({ code: "custom", path: ["menus"], message: "Each menu needs a unique handle." });
  for (const area of ["header", "footer"] as const) {
    const menuId = website[area]?.menuId;
    if (menuId && !menuIds.has(menuId)) ctx.addIssue({ code: "custom", path: [area, "menuId"], message: "Choose an existing menu." });
  }
  const mobileMenuId = website.header?.mobileMenuId;
  if (mobileMenuId && !menuIds.has(mobileMenuId))
    ctx.addIssue({ code: "custom", path: ["header", "mobileMenuId"], message: "Choose an existing menu." });
  const count = (blocks: z.infer<typeof portalWebsiteBlockSchema>[]): number => blocks.reduce((total, block) => total + 1 + count(block.children ?? []), 0);
  if ([...website.pages, ...templates, ...productTemplates].reduce((total, page) => total + page.sections.reduce((sum, section) => sum + count(section.blocks ?? []), 0), 0) > 1000)
    ctx.addIssue({ code: "custom", path: ["pages"], message: "A website supports up to 1,000 elements." });
});
export const portalDesignSchema = z.object({
  brandName: portalBrandNameSchema,
  logoUrl: websiteImageUrlSchema,
  faviconUrl: websiteImageUrlSchema.transform(url => url || undefined).optional(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Choose a six-digit hex color."),
  theme: z.enum(["minimal", "soft", "bold"]),
  layout: z.enum(["columns", "stacked"]),
  heading: z.string().trim().max(120),
  welcome: z.string().trim().max(300),
  announcement: portalAnnouncementSchema,
  footer: portalFooterTextSchema,
  supportEmail: portalSupportEmailSchema,
  features: z.object({ downloadInvoice: z.boolean(), sendMessages: z.boolean(), languageSwitcher: z.boolean() }).strict(),
  sections: z.array(portalSectionSchema).min(1).max(12),
  website: portalWebsiteSchema.optional(),
}).strict().superRefine((design, ctx) => {
  if (JSON.stringify(design).length > 300000)
    ctx.addIssue({ code: "custom", path: ["website"], message: "This theme is too large. Shorten its content or use fewer sections." });
  if (new Set(design.sections.map(s => s.id)).size !== design.sections.length)
    ctx.addIssue({ code: "custom", path: ["sections"], message: "Section IDs must be unique." });
  for (const type of portalSectionTypes.filter(t => t !== "content")) {
    if (design.sections.filter(s => s.type === type).length !== 1)
      ctx.addIssue({ code: "custom", path: ["sections"], message: `Keep exactly one ${type} section.` });
  }
});
export type PortalDesign = z.infer<typeof portalDesignSchema>;
export type PortalSection = z.infer<typeof portalSectionSchema>;
export type PortalWebsite = z.infer<typeof portalWebsiteSchema>;
export type WebsiteAppearance = z.infer<typeof websiteAppearanceSchema>;
export type PortalWebsitePage = z.infer<typeof portalWebsitePageSchema>;
export type PortalWebsitePageTemplate = z.infer<typeof portalWebsitePageTemplateSchema>;
export type PortalWebsiteProductTemplate = z.infer<typeof portalWebsiteProductTemplateSchema>;
export type PortalWebsiteBlogPost = z.infer<typeof portalWebsiteBlogPostSchema>;
export type PortalWebsiteSection = z.infer<typeof portalWebsiteSectionSchema>;
export type PortalWebsiteBlock = z.infer<typeof portalWebsiteBlockSchema>;
export type WebsiteBlockStyle = z.infer<typeof websiteBlockStyleSchema>;
export type WebsiteSectionStyle = z.infer<typeof websiteSectionStyleSchema>;
export type PortalSavedTheme = { id: string; name: string; design: PortalDesign; updatedAt: string | null };
export type PortalDesignView = { draft: PortalDesign; published: PortalDesign | null; revision: number; updatedAt: string | null; publishedAt: string | null; themes?: PortalSavedTheme[]; liveThemeId?: string | null };

export { defaultPortalDesign, portalAccentForeground } from "./portal-design-defaults.ts";

export function portalSectionEnabled(design: Pick<PortalDesign, "sections">, type: PortalSection["type"]) {
  return design.sections.some(section => section.type === type && section.enabled);
}
export function portalFeatureAllowed(design: Pick<PortalDesign, "features" | "sections">, feature: "downloadInvoice" | "sendMessages") {
  return design.features[feature] && portalSectionEnabled(design, feature === "downloadInvoice" ? "invoice" : "messages");
}
export function canManagePortal(role: string) { return role === "admin"; }

type PortalSource = { invoice: PortalInvoice; email: string; needsPassword: boolean; messages: PortalMessage[]; shipment: PortalShipment | null; order: { reference: string; status: string; deliveryDate: string } | null };
/** Apply visibility before serializing. Hidden CRM data never reaches the customer browser. */
export function projectPortalData(source: PortalSource, design: PortalDesign) {
  const invoice = source.invoice;
  return {
    design, email: source.email, needsPassword: source.needsPassword,
    customerName: invoice.document.customerName, label: invoiceLabel(invoice), reference: invoice.document.reference,
    invoice: portalSectionEnabled(design, "invoice") ? invoice : null,
    overview: portalSectionEnabled(design, "overview") ? { status: invoice.status, paid_minor: invoice.paid_minor, total_minor: invoice.total_minor, dueDate: invoice.document.dueDate, currency: invoice.document.currency } : null,
    messages: portalSectionEnabled(design, "messages") ? source.messages : [],
    shipment: portalSectionEnabled(design, "tracking") ? source.shipment : null,
    order: portalSectionEnabled(design, "tracking") ? source.order : null,
  };
}
