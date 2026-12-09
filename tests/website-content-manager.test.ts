import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import * as React from "react";
import ts from "typescript";
import * as designTools from "../lib/portal-design.ts";
import * as themes from "../lib/portal-theme-model.ts";
import * as website from "../lib/portal-website-design.ts";
import * as content from "../lib/website-content.ts";
import * as menus from "../lib/website-menus.ts";
import * as pageContent from "../lib/website-page-content.ts";
import * as sharedContent from "../lib/website-shared-content.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "https://crm.test/customer-portal" });
for (const key of ["window", "document", "navigator", "HTMLElement", "Event"] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true });
const { createRoot } = await import("react-dom/client");
const require = createRequire(import.meta.url);

function load<Module>(path: string, dependencies: Record<string, unknown>): Module {
  const exports = {} as Module;
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  vm.runInNewContext(outputText, { exports, window, crypto, process, URL, URLSearchParams, require: (name: string) => dependencies[name] ?? require(name) });
  return exports;
}

const livePath = "/website/test-workspace";
const themeId = "main-site";
const alternateThemeId = "alternate-site";
const fixture = () => {
  const design = designTools.defaultPortalDesign("Test business");
  design.website = website.portalWebsiteDesign(design);
  design.website.blogPosts = [
    { id: "first", title: "Latest update", slug: "latest-update", excerpt: "A short excerpt.", body: "A published article.", enabled: true },
    { id: "second", title: "Draft article", slug: "draft-article", excerpt: "", body: "Draft article content.", enabled: false },
  ];
  const initial: designTools.PortalDesignView = {
    draft: design, published: design, revision: 4, updatedAt: null, publishedAt: null,
    themes: [
      { id: themeId, name: "Main website", design, updatedAt: null },
      { id: alternateThemeId, name: "Alternate website", design: themes.createPortalTemplate("forma", design.brandName), updatedAt: null },
    ], liveThemeId: themeId,
  };
  return initial;
};

type SaveRequest = {
  website: designTools.PortalWebsite;
  revision: number;
  publish: boolean;
  section: content.WebsiteContentSection["id"];
  pageRename?: { from: string; to: string };
};
type ButtonProps = React.ComponentProps<"button"> & { render?: React.ReactElement<{ children?: React.ReactNode }>; nativeButton?: boolean; variant?: string; size?: string };
function Button({ render, children, ...props }: ButtonProps) {
  delete props.nativeButton;
  delete props.variant;
  delete props.size;
  return render ? React.cloneElement(render, props, children) : React.createElement("button", props, children);
}

async function mount(sectionId: content.WebsiteContentSection["id"], canWrite = true, initial = fixture(), menuId?: string, pageSelection?: { pageId?: string; create?: boolean }) {
  const calls: SaveRequest[] = [];
  const replacements: string[] = [];
  let data = initial;
  const dependencies = {
    "next/link": { default: ({ href, children, "aria-current": active }: React.ComponentProps<"a">) => React.createElement("a", { href, "aria-current": active }, children) },
    "next/navigation": { useRouter: () => ({ push() {}, replace(href: string) { replacements.push(href); }, refresh() {} }) },
    "@/components/language-provider": { useLanguage: () => ({ language: "en", t: (value: string) => value }) },
    "@/components/page-header": { PageActions: React.Fragment },
    "@/components/ui/button": { Button },
    "@/components/ui/badge": { Badge: ({ children }: { children: React.ReactNode }) => React.createElement("span", null, children) },
    "@/components/ui/checkbox": { Checkbox: ({ onCheckedChange, indeterminate, ...props }: React.ComponentProps<"input"> & { onCheckedChange(value: boolean): void; indeterminate?: boolean }) =>
      React.createElement("input", { ...props, type: "checkbox", "aria-checked": indeterminate ? "mixed" : props.checked, onChange: event => onCheckedChange(event.target.checked) }) },
    "@/components/ui/input": { Input: "input" },
    "@/components/ui/textarea": { Textarea: "textarea" },
    "@/lib/portal-design": designTools,
    "@/lib/portal-theme-model": themes,
    "@/lib/portal-website-design": website,
    "@/lib/website-content": content,
    "@/lib/website-page-content": pageContent,
    "@/lib/website-menus": menus,
    "@/lib/website-shared-content": sharedContent,
    "@/components/ui/dropdown-menu": {
      DropdownMenu: React.Fragment,
      DropdownMenuTrigger: Button,
      DropdownMenuContent: ({ children }: { children: React.ReactNode }) => children,
      DropdownMenuItem: Button,
      DropdownMenuCheckboxItem: ({ children, checked, onCheckedChange }: { children: React.ReactNode; checked: boolean; onCheckedChange(value: boolean): void }) =>
        React.createElement("button", { type: "button", role: "menuitemcheckbox", "aria-checked": checked, onClick: () => onCheckedChange(!checked) }, children),
    },
    "@/app/customer-portal/actions": { updateWebsiteContent: async (input: SaveRequest) => {
      calls.push(structuredClone(input));
      const design = { ...data.draft, website: input.website };
      data = { ...data, revision: input.revision + 1, draft: design, published: input.publish ? design : data.published,
        themes: data.themes?.map(theme => theme.id === themeId ? { ...theme, design } : theme) };
      return { saved: data };
    } },
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await React.act(async () => {
    if (sectionId === "menu") {
      const { WebsiteMenuItems } = load<typeof import("../components/website-menu-items.tsx")>("../components/website-menu-items.tsx", {
        ...dependencies,
        "@/components/ui/dropdown-menu": { ...dependencies["@/components/ui/dropdown-menu"], DropdownMenuSeparator: "hr" },
        "@/components/website-menu-link-picker": { WebsiteMenuLinkPicker: ({ value, onChange }: { value: string; onChange(next: string): void }) =>
          React.createElement("input", { value, "aria-label": "Link", onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value) }) },
      });
      const { WebsiteMenusManager } = load<typeof import("../components/website-menus-manager.tsx")>("../components/website-menus-manager.tsx", {
        ...dependencies,
        "@/components/website-menu-items": { WebsiteMenuItems },
      });
      root.render(React.createElement(WebsiteMenusManager, { initial: data, canWrite, menuId }));
      return;
    }
    if (sectionId === "pages") {
      const { WebsitePagesList } = load<typeof import("../components/website-pages-list.tsx")>("../components/website-pages-list.tsx", dependencies);
      const { WebsitePageEditor } = load<typeof import("../components/website-page-editor.tsx")>("../components/website-page-editor.tsx", {
        ...dependencies,
        "@/components/ui/dialog": { Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? children : null,
          DialogContent: "div", DialogDescription: "p", DialogFooter: "div", DialogHeader: "div", DialogTitle: "h4" },
        "@/components/website-page-content-editor": { WebsitePageContentEditor: ({ value, onChange, readOnly }: { value: string; onChange(value: string): void; readOnly?: boolean }) =>
          React.createElement("input", { "aria-label": "Rich content", value, readOnly, onChange: event => onChange(event.currentTarget.value) }) },
      });
      const { WebsitePagesManager } = load<typeof import("../components/website-pages-manager.tsx")>("../components/website-pages-manager.tsx", {
        ...dependencies,
        "@/components/website-page-editor": { WebsitePageEditor },
        "@/components/website-pages-list": { WebsitePagesList },
        "@/lib/portal-website-routes": require("../lib/portal-website-routes.ts"),
      });
      root.render(React.createElement(WebsitePagesManager, { initial: data, canWrite, publicWebsitePath: livePath, ...pageSelection }));
      return;
    }
    const { WebsiteContentManager } = load<typeof import("../components/website-content-manager.tsx")>("../components/website-content-manager.tsx", dependencies);
    const section = content.websiteContentSections.find(item => item.id === sectionId)!;
    root.render(React.createElement(WebsiteContentManager, { section, initial: data, canWrite, publicWebsitePath: livePath }));
  });
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(element => element.textContent?.trim() === label);
  const click = async (label: string) => {
    const element = button(label);
    assert.ok(element, `Missing button ${label}`);
    await React.act(async () => element.click());
  };
  return { host, button, click, calls, replacements, close: async () => { await React.act(async () => root.unmount()); host.remove(); } };
}

async function enter(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function assertSharedUi(host: HTMLElement) {
  assert.equal([...host.querySelectorAll<HTMLOptionElement>("select option")].some(option => [themeId, alternateThemeId].includes(option.value)), false);
  assert.doesNotMatch(host.textContent ?? "", /Main website|Alternate website/);
  assert.equal(host.querySelector('a[href*="?theme="], a[href*="&theme="]'), null);
}

test("the menu list exposes searchable menus and their detail routes without content tabs", async () => {
  const ui = await mount("menu");
  try {
    assertSharedUi(ui.host);
    assert.ok(ui.host.querySelector('a[href="/customer-portal/menu?menu=legacy-header"]'));
    assert.ok(ui.host.querySelector('a[href="/customer-portal/menu/redirects"]'));
    await enter(ui.host.querySelector<HTMLInputElement>('input[type="search"]')!, "Footer");
    assert.equal(ui.host.querySelectorAll("tbody tr").length, 1);
    assert.ok(ui.host.querySelector("tbody")?.textContent?.includes("Footer menu"));
    assert.equal(ui.host.querySelector('nav[aria-label="Website content"]'), null);
  } finally { await ui.close(); }
});

test("menu editing persists nested items through draft and publish using the current revision", async () => {
  const ui = await mount("menu", true, fixture(), "legacy-header");
  const confirm = dom.window.confirm;
  let confirmations = 0;
  dom.window.confirm = () => { confirmations++; return true; };
  try {
    assert.equal(ui.button("Save draft")?.disabled, true);
    await ui.click("Add menu item");
    await enter(ui.host.querySelector<HTMLInputElement>('input[maxlength="60"]')!, "Articles");
    await enter(ui.host.querySelector<HTMLInputElement>('input[aria-label="Link"]')!, "blog");
    const articleActions = ui.host.querySelector('[aria-label="Actions for Articles"]')?.parentElement;
    const addChild = Array.from(articleActions?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(button => button.textContent === "Add nested item");
    assert.ok(addChild);
    await React.act(async () => addChild.click());
    await enter(ui.host.querySelector<HTMLInputElement>('input[maxlength="60"]')!, "Latest update");
    await enter(ui.host.querySelector<HTMLInputElement>('input[aria-label="Link"]')!, "blog/latest-update");
    await ui.click("Save draft");
    assert.equal(ui.host.querySelector('[role="status"]')?.textContent, "Draft saved.");
    assert.equal(confirmations, 0);
    const savedMenu = ui.calls[0].website.menus?.find(menu => menu.id === "legacy-header");
    assert.equal(savedMenu?.items.at(-1)?.link, "blog");
    assert.equal(savedMenu?.items.at(-1)?.children?.[0].link, "blog/latest-update");
    assert.equal(ui.calls[0].website.header?.menuId, "legacy-header");
    assert.equal(ui.button("Save draft")?.disabled, true);
    assert.equal(ui.button("Publish website")?.disabled, false);
    await ui.click("Publish website");
    assert.equal(confirmations, 1);
    assert.equal(ui.host.querySelector('[role="status"]')?.textContent, "Website changes published.");
    assert.deepEqual(ui.calls.map(({ revision, publish, section }) => ({ revision, publish, section })), [
      { revision: 4, publish: false, section: "menu" }, { revision: 5, publish: true, section: "menu" },
    ]);
    assert.deepEqual(ui.calls[1].website, ui.calls[0].website);
  } finally { dom.window.confirm = confirm; await ui.close(); }
});

test("creating, duplicating and deleting menus update the workspace draft", async () => {
  const initial = fixture();
  const create = await mount("menu", true, initial, "new");
  await enter(create.host.querySelector<HTMLInputElement>('input[maxlength="80"]')!, "Support links");
  await create.click("Save draft");
  const created = create.calls[0].website.menus?.find(menu => menu.name === "Support links");
  assert.ok(created);
  assert.equal(created.handle, "support-links");
  assert.notEqual(created.id, "new");
  await create.close();

  const design = { ...initial.draft, website: create.calls[0].website };
  const duplicate = await mount("menu", true, { ...initial, draft: design, themes: [{ ...initial.themes![0], design }, ...initial.themes!.slice(1)] }, created.id);
  const confirm = dom.window.confirm;
  dom.window.confirm = () => true;
  try {
    await duplicate.click("Duplicate");
    assert.ok(duplicate.calls[0].website.menus?.some(menu => menu.handle === "support-links-copy" && menu.id !== created.id));
    await duplicate.click("Delete menu");
    assert.equal(duplicate.calls[1].revision, initial.revision + 1);
    assert.ok(!duplicate.calls[1].website.menus?.some(menu => menu.id === created.id));
    assert.ok(duplicate.calls[1].website.menus?.some(menu => menu.handle === "support-links-copy"));
  } finally { dom.window.confirm = confirm; await duplicate.close(); }
});

test("read-only teammates can inspect a blog post without editing or publishing it", async () => {
  const ui = await mount("blog-posts", false);
  try {
    assertSharedUi(ui.host);
    assert.equal(ui.button("Add post"), undefined);
    assert.equal(ui.button("Save draft"), undefined);
    assert.equal(ui.button("Publish website"), undefined);
    assert.equal(ui.host.querySelector('nav[aria-label="Website content"]'), null);
    await ui.click("Latest update");
    const body = ui.host.querySelector<HTMLTextAreaElement>("textarea[rows='9']");
    assert.equal(body?.value, "A published article.");
    assert.ok(body?.matches(":disabled") || body?.readOnly, "The blog body cannot be edited");
    assert.equal(ui.host.querySelector(`a[href="${livePath}/blog/latest-update"]`)?.textContent, "View live");
    assert.equal(ui.host.querySelector(`a[href="${livePath}/blog/draft-article"]`), null);
    assert.deepEqual(ui.calls, []);
  } finally { await ui.close(); }
});

test("changing a blog slug submits the existing post ID to the shared draft", async () => {
  const initial = fixture();
  const ui = await mount("blog-posts", true, initial);
  try {
    await ui.click("Latest update");
    const slug = ui.host.querySelector<HTMLInputElement>('input[maxlength="64"]');
    assert.ok(slug);
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(slug, "new-update-address");
      slug.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await ui.click("Save draft");
    assert.equal(ui.calls[0].website.blogPosts?.[0].id, "first");
    assert.equal(ui.calls[0].website.blogPosts?.[0].slug, "new-update-address");
    assert.equal(ui.calls[0].section, "blog-posts");
    assert.equal(ui.calls[0].publish, false);
  } finally { await ui.close(); }
});

test("Pages lists independent editors and published previews and can search and change columns", async () => {
  const initial = fixture();
  const about = initial.draft.website!.pages.find(page => page.id === "about")!;
  about.bodyHtml = "<p>Read about our <strong>printing studio</strong> here.</p>";
  about.updatedAt = "2026-12-04T13:00:00Z";
  const ui = await mount("pages", true, initial);
  try {
    assertSharedUi(ui.host);
    const editorHref = "/customer-portal/pages?page=about";
    const first = ui.host.querySelector("tbody tr");
    assert.ok(first?.querySelector(`a[href="${editorHref}"]`));
    assert.ok(first?.querySelector(`a[href="${livePath}/pages/about"]`));
    assert.ok(ui.host.querySelector('a[href="/customer-portal/pages?mode=create"]'));
    await enter(ui.host.querySelector<HTMLInputElement>('input[type="search"]')!, "printing studio");
    assert.equal(ui.host.querySelectorAll("tbody tr").length, 1);
    assert.ok(ui.host.querySelector("tbody")?.textContent?.includes("Read about our printing studio here."));
    const contentColumn = [...ui.host.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')].find(button => button.textContent === "Content");
    assert.ok(contentColumn);
    await React.act(async () => contentColumn.click());
    assert.ok(ui.host.querySelector("tbody a")?.textContent === about.title);
    assert.ok(!ui.host.querySelector("tbody")?.textContent?.includes("printing studio"));
  } finally { await ui.close(); }
});

test("Pages can change visibility in bulk without changing the published snapshot", async () => {
  const ui = await mount("pages");
  try {
    const about = ui.host.querySelector('a[href="/customer-portal/pages?page=about"]')?.closest("tr");
    assert.ok(about);
    await React.act(async () => about.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await ui.click("Hide");
    assert.equal(ui.calls[0].revision, 4);
    assert.equal(ui.calls[0].publish, false);
    const page = ui.calls[0].website.pages.find(page => page.id === "about");
    assert.equal(page?.enabled, false);
    assert.ok(page?.updatedAt);
    const filter = ui.host.querySelector<HTMLSelectElement>('select[aria-label="Filter by visibility"]')!;
    await React.act(async () => {
      filter.value = "hidden";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.ok(ui.host.querySelector(`a[href="${livePath}/pages/about"]`));
    assert.equal(ui.host.querySelector(`a[href="${livePath}"]`), null);
  } finally { await ui.close(); }
});

test("a page editor saves content, SEO, a template, and its publication schedule as one draft", async () => {
  const initial = fixture();
  initial.draft.website!.announcement = "Unpublished announcement.";
  initial.draft.website!.header = { brandName: "Unpublished brand" };
  initial.published = { ...initial.draft, website: { ...initial.draft.website!, announcement: "Published announcement.", header: { brandName: "Published brand" } } };
  const ui = await mount("pages", true, initial, undefined, { create: true });
  try {
    const input = (selector: string) => ui.host.querySelector<HTMLInputElement>(selector)!;
    const handle = input('input[maxlength="64"]');
    const previewUrl = document.getElementById(handle.getAttribute("aria-describedby")!)!;
    const searchListing = handle.closest("section")!;
    await enter(input('input[maxlength="80"]'), "Bulk filament");
    assert.equal(handle.value, "bulk-filament");
    assert.ok(searchListing.textContent?.includes("Bulk filament · Published brand"));
    assert.ok(searchListing.textContent?.includes("Published announcement."));
    await enter(handle, "   ");
    assert.equal(previewUrl.textContent, "/pages/bulk-filament");
    await enter(handle, " bulk-printing ");
    assert.equal(previewUrl.textContent, "/pages/bulk-printing");
    await enter(input('input[aria-label="Rich content"]'), "<p>PLA &amp; PETG</p>");
    assert.ok(searchListing.textContent?.includes("PLA & PETG"));
    await enter(input('input[maxlength="70"]'), "Bulk printing | Test business");
    await enter(ui.host.querySelector<HTMLTextAreaElement>('textarea[maxlength="160"]')!, " Bulk printing discounts. ");
    assert.ok(searchListing.textContent?.includes("Bulk printing discounts."));
    assert.ok(!searchListing.textContent?.includes("PLA & PETG"));
    await React.act(async () => input('input[type="radio"]').click());
    await React.act(async () => ui.host.querySelector<HTMLButtonElement>('button[aria-label="Set publication date"]')!.click());
    await enter(input('input[type="datetime-local"]'), "2030-05-06T19:30");
    const template = ui.host.querySelector<HTMLSelectElement>('select[id$="-template"]')!;
    await React.act(async () => { template.value = "wide"; template.dispatchEvent(new Event("change", { bubbles: true })); });
    await ui.click("Save draft");
    assert.equal(ui.calls[0].publish, false);
    assert.equal(ui.calls[0].section, "pages");
    const newPage = ui.calls[0].website.pages.find(page => page.id === "bulk-printing");
    assert.equal(newPage?.bodyHtml, "<p>PLA &amp; PETG</p>");
    assert.equal(newPage?.seoTitle, "Bulk printing | Test business");
    assert.equal(newPage?.seoDescription, "Bulk printing discounts.");
    assert.equal(newPage?.templateId, "wide");
    assert.equal(newPage?.publishAt, "2030-05-06T11:30:00.000Z");
    assert.deepEqual(ui.replacements, ["/customer-portal/pages?page=bulk-printing"]);
  } finally { await ui.close(); }
});

test("a new page can use a custom template from the website theme", async () => {
  const initial = fixture();
  const liveTemplate = { id: "page-template-contact", name: "Contact", layout: "default" as const, sections: [] };
  const draftTemplate = { id: "page-template-help", name: "Help center", layout: "wide" as const, sections: [] };
  initial.draft.website!.pageTemplates = [liveTemplate, draftTemplate];
  initial.published = { ...initial.draft, website: { ...initial.draft.website!, pageTemplates: [liveTemplate] } };
  initial.themes![1].design.website!.pageTemplates = [{ ...liveTemplate, id: "page-template-other", name: "Alternate layout" }];
  const ui = await mount("pages", true, initial, undefined, { create: true });
  try {
    const select = ui.host.querySelector<HTMLSelectElement>('select[id$="-template"]')!;
    assert.deepEqual(Array.from(select.options, option => option.textContent), ["Default page", "Wide page", "Contact", "Help center (Draft)"]);
    await React.act(async () => { select.value = draftTemplate.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(document.getElementById(select.getAttribute("aria-describedby")!)?.textContent, "Publish the theme before publishing a page with this template.");
    await React.act(async () => { select.value = liveTemplate.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(select.hasAttribute("aria-describedby"), false);
    await enter(ui.host.querySelector<HTMLInputElement>('input[maxlength="80"]')!, "Contact our team");
    await ui.click("Save draft");
    assert.equal(ui.calls[0].website.pages.find(page => page.id === "contact-our-team")?.templateId, liveTemplate.id);
  } finally { await ui.close(); }
});

test("a page can switch to the default layout when its previous template is unavailable", async () => {
  const initial = fixture();
  const about = initial.draft.website!.pages.find(page => page.id === "about")!;
  about.templateId = "page-template-previous-theme";
  const ui = await mount("pages", true, initial, undefined, { pageId: about.id });
  try {
    const select = ui.host.querySelector<HTMLSelectElement>('select[id$="-template"]')!;
    assert.equal(select.value, about.templateId);
    assert.equal(select.selectedOptions[0].textContent, "Unavailable template");
    await React.act(async () => { select.value = "default"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await ui.click("Save draft");
    assert.equal(ui.calls[0].website.pages.find(page => page.id === about.id)?.templateId, undefined);
    assert.equal(select.value, "default");
  } finally { await ui.close(); }
});

test("website management ignores obsolete theme parameters and applies plan and role access", async () => {
  const initial = fixture();
  const workspaceId = "test-workspace";
  const workspaceLogo = "data:image/webp;base64,d29ya3NwYWNl";
  let role = "viewer";
  let hasFeature = true;
  let designReads = 0;
  const { default: Page } = load<typeof import("../app/customer-portal/[section]/page.tsx")>("../app/customer-portal/[section]/page.tsx", {
    "next/navigation": { notFound: () => { throw new Error("not found"); } },
    "@/components/plan-upgrade-banner": { PlanUpgradeBanner: "plan-upgrade-banner" },
    "@/components/website-content-manager": { WebsiteContentManager: "website-content-manager" },
    "@/components/website-menus-manager": { WebsiteMenusManager: "website-menus-manager" },
    "@/components/website-pages-manager": { WebsitePagesManager: "website-pages-manager" },
    "@/components/portal-website": { PortalWebsite: "portal-website" },
    "@/lib/auth": { requireWorkspaceMember: async () => ({ workspaceId, workspaceName: "Test business", role }) },
    "@/lib/billing/feature-access": { workspaceHasFeature: async (id: string, feature: string) => {
      assert.equal(id, workspaceId);
      assert.equal(feature, "website");
      return hasFeature;
    } },
    "@/lib/data/portal-design": { getPortalDesign: async () => { designReads++; return initial; } },
    "@/lib/data/portal-domain-routing": { connectedPortalOrigin: async () => undefined },
    "@/lib/data/public-website": { workspaceWebsitePath: async (id: string) => { assert.equal(id, workspaceId); return livePath; } },
    "@/lib/data/workspace-logo": { getWorkspaceLogo: async (id: string) => { assert.equal(id, workspaceId); return workspaceLogo; } },
    "@/lib/portal-design": designTools,
    "@/lib/portal-website-design": website,
    "@/lib/website-content": content,
    "@/lib/website-shared-content": sharedContent,
    "@/lib/workspace-context": { withWorkspaceViewer: (viewer: { workspaceId: string }, run: () => unknown) => {
      assert.equal(viewer.workspaceId, workspaceId);
      return run();
    } },
  });
  const page = (section: string, theme?: string, search?: { page?: string; mode?: string }) => Page({ params: Promise.resolve({ section }), searchParams: Promise.resolve({ theme, ...search }) });
  const blog = await page("blog-posts");
  assert.equal(blog.type, "website-content-manager");
  assert.equal(blog.props.themeId, undefined);
  assert.equal(blog.props.publicWebsitePath, livePath);
  assert.equal(blog.props.canWrite, false);
  const detail = await page("pages", alternateThemeId, { page: "about" });
  assert.equal(detail.type, "website-pages-manager");
  assert.equal(detail.props.pageId, "about");
  assert.equal(detail.props.canWrite, false);
  const preview = await page("pages", alternateThemeId, { page: "about", mode: "preview" });
  assert.equal(preview.props.className, "h-dvh");
  assert.equal(preview.props.children.type, "portal-website");
  assert.equal(preview.props.children.props.page, "pages/about");
  assert.equal(preview.props.children.props.preview, true);
  assert.deepEqual(preview.props.children.props.design, website.withWorkspaceWebsiteLogo(initial.themes![0].design, workspaceLogo));
  await assert.rejects(page("pages", themeId, { mode: "create" }), /not found/);
  await assert.rejects(page("pages", alternateThemeId, { page: "category" }), /not found/);
  role = "admin";
  const menu = await page("menu");
  assert.equal(menu.type, "website-menus-manager");
  assert.equal(menu.props.canWrite, true);
  await assert.rejects(page("missing"), /not found/);
  assert.equal((await page("pages", "removed-theme")).type, "website-pages-manager");
  hasFeature = false;
  assert.equal((await page("pages")).type, "plan-upgrade-banner");
  assert.equal(designReads, 7);
});
