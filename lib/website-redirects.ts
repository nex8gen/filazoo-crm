import { z } from "zod";

export const websiteRedirectLimit = 100;
export const websiteRedirectSourceLimit = 512;
export const websiteRedirectDestinationLimit = 2000;

const relativePath = /^\/[A-Za-z0-9_~][A-Za-z0-9_.~-]*(?:\/[A-Za-z0-9_~][A-Za-z0-9_.~-]*)*\/?$/;
const reservedRoots = new Set(["home", "account", "api", "customer", "customer-portal", "website", "_next", "_vercel", "automation", "catalogs", "emails", "favicon.ico"]);
const staticImagePath = /\.(?:svg|png|jpg|jpeg|gif|webp)\/?$/i;

export function websiteRedirectSource(path: string) {
  if (path.length > websiteRedirectSourceLimit || !relativePath.test(path) || staticImagePath.test(path)) return undefined;
  if (reservedRoots.has(path.split("/")[1].toLowerCase())) return undefined;
  return path.replace(/\/$/, "");
}

function localDestinationPath(destination: string) {
  return destination.startsWith("/") ? destination.split(/[?#]/, 1)[0] : undefined;
}

function validDestination(destination: string) {
  if (/[\s\\]/u.test(destination) || [...destination].some(character => character.charCodeAt(0) < 32)) return false;
  const path = localDestinationPath(destination);
  if (path !== undefined) return path === "/" || path === "/account" || Boolean(websiteRedirectSource(path));
  if (!destination.startsWith("https://")) return false;
  try {
    const url = new URL(destination);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".");
  } catch {
    return false;
  }
}

const websiteRedirectSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  source: z.string().trim().transform((value, context) => {
    const path = websiteRedirectSource(value);
    if (path) return path;
    context.addIssue({ code: "custom", message: "Enter a website path such as /pages/old-about." });
    return z.NEVER;
  }),
  destination: z.string().trim().max(websiteRedirectDestinationLimit).refine(validDestination, "Enter a website path or an external HTTPS URL."),
}).strict();

export type WebsiteRedirect = z.infer<typeof websiteRedirectSchema>;

export const websiteRedirectsSchema = z.array(websiteRedirectSchema).max(websiteRedirectLimit).superRefine((rules, context) => {
  const ids = new Set<string>();
  const bySource = new Map<string, WebsiteRedirect>();
  for (const [index, rule] of rules.entries()) {
    if (ids.has(rule.id)) context.addIssue({ code: "custom", path: [index, "id"], message: "Redirect IDs must be unique." });
    if (bySource.has(rule.source)) context.addIssue({ code: "custom", path: [index, "source"], message: "Each source path can have one redirect." });
    ids.add(rule.id);
    bySource.set(rule.source, rule);
  }
  for (const [index, rule] of rules.entries()) {
    let current: WebsiteRedirect | undefined = rule;
    const seen = new Set<string>();
    while (current) {
      if (seen.has(current.source)) {
        context.addIssue({ code: "custom", path: [index, "destination"], message: "This redirect creates a loop." });
        break;
      }
      seen.add(current.source);
      const path = localDestinationPath(current.destination);
      current = path ? bySource.get(path.replace(/\/$/, "")) : undefined;
    }
  }
});
