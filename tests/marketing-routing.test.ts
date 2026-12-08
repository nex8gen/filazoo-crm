import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";
import { agentPartnerClips, agentPartnerMediaDirectory, chatPartnerClips, chatPartnerMediaDirectory, isAiPartnerVideoPath } from "../lib/ai/chat-partner-media.ts";
import { isMarketingHost, MARKETING_APP_ORIGIN, MARKETING_ORIGIN, WINDOWS_DOWNLOAD_PATH } from "../lib/marketing.ts";
import { isPlatformHost, portalRequestHost } from "../lib/portal-domains.ts";
import { isWebsiteRoute } from "../lib/portal-website-routes.ts";
import { websiteRedirectSource } from "../lib/website-redirects.ts";

const require = createRequire(import.meta.url);
function fixture() {
  const calls = { session: 0, portal: 0 };
  const exports: { proxy?: (request: NextRequest) => Promise<Response> } = {};
  const dependencies: Record<string, unknown> = {
    "@/lib/ai/chat-partner-media": { isAiPartnerVideoPath },
    "@/lib/marketing": { isMarketingHost, MARKETING_APP_ORIGIN, MARKETING_ORIGIN, WINDOWS_DOWNLOAD_PATH },
    "@/lib/portal-domains": { isPlatformHost: (host: string) => isPlatformHost(host, {}), portalRequestHost },
    "@/lib/portal-website-routes": { isWebsiteRoute },
    "@/lib/website-redirects": { websiteRedirectSource },
    "@/lib/supabase/proxy": { updateSession: async (request: NextRequest) => { calls.session++; return NextResponse.next({ request: { headers: request.headers } }); } },
    "@/lib/data/portal-domain-routing": { findPortalDomain: async () => { calls.portal++; return null; } },
  };
  const code = ts.transpileModule(readFileSync("proxy.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: (name: string) => dependencies[name] ?? require(name), URL, Headers, process: { env: { NODE_ENV: "production" } } });
  return { calls, proxy: exports.proxy! };
}
function request(host: string, pathname = "/", headers: Record<string, string> = {}) {
  return new NextRequest(`https://${host}${pathname}`, { headers: { host, ...headers } });
}

test("www renders public marketing without session or customer data reads", async () => {
  const { calls, proxy } = fixture();
  const response = await proxy(request("www.newai.xin", "/?utm_source=launch"));
  const target = new URL(response.headers.get("x-middleware-rewrite")!);
  assert.equal(target.pathname, "/marketing");
  assert.equal(target.search, "?utm_source=launch");
  assert.equal(response.headers.get("x-middleware-request-x-newai-marketing"), "1");
  assert.deepEqual(calls, { session: 0, portal: 0 });
});

test("the Windows installer downloads publicly without opening other download paths", async () => {
  const { calls, proxy } = fixture();
  for (const host of ["www.newai.xin", "localhost:3000"]) {
    const response = await proxy(request(host, WINDOWS_DOWNLOAD_PATH));
    assert.equal(response.headers.get("x-middleware-next"), "1");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="NewAI-Setup.exe"');
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  }
  const apex = await proxy(request("newai.xin", WINDOWS_DOWNLOAD_PATH));
  assert.equal(apex.headers.get("location"), `https://www.newai.xin${WINDOWS_DOWNLOAD_PATH}`);
  assert.equal((await proxy(request("www.newai.xin", "/downloads/other.exe"))).status, 404);
  assert.deepEqual(calls, { session: 0, portal: 0 });

  const customer = await proxy(request("customer.example.com", WINDOWS_DOWNLOAD_PATH));
  assert.equal(customer.status, 404);
  assert.equal(calls.portal, 1);
});

test("only bundled Chat and Agent videos bypass staff-session checks for GET and HEAD on the CRM host", async () => {
  const { calls, proxy } = fixture();
  const bundles = [[chatPartnerMediaDirectory, chatPartnerClips], [agentPartnerMediaDirectory, agentPartnerClips]] as const;
  for (const [directory, clips] of bundles) {
    for (const clip of clips) {
      const path = `${directory}/${clip}.webm`;
      const response = await proxy(request("localhost:3000", path, { Range: "bytes=0-63" }));
      assert.equal(response.headers.get("x-middleware-next"), "1");
      const head = await proxy(new NextRequest(`https://localhost:3000${path}`, { method: "HEAD" }));
      assert.equal(head.headers.get("x-middleware-next"), "1");
    }
  }
  assert.deepEqual(calls, { session: 0, portal: 0 });
  for (const [directory] of bundles) {
    const path = `${directory}/greeting.webm`;
    assert.equal((await proxy(request("www.newai.xin", path))).status, 404);
    assert.equal((await proxy(request("customer.example.com", path))).status, 404);
    await proxy(request("localhost:3000", `${directory}/unknown.webm`));
    await proxy(new NextRequest(`https://localhost:3000${path}`, { method: "POST" }));
  }
  await proxy(request("localhost:3000", "/api/recordings/private.webm"));
  assert.deepEqual(calls, { session: 5, portal: 2 });
});

test("pricing is public on marketing and platform hosts", async () => {
  const { calls, proxy } = fixture();
  for (const host of ["www.newai.xin", "localhost:3000", "app.newai.xin"]) {
    const response = await proxy(request(host, "/pricing?utm_source=home"));
    assert.equal(response.headers.get("x-middleware-request-x-newai-marketing"), "1");
    const target = new URL(response.headers.get("x-middleware-rewrite")!);
    assert.equal(target.pathname, "/marketing/pricing");
    assert.equal(target.search, "?utm_source=home");
    assert.equal(response.headers.get("x-robots-tag"), host === "www.newai.xin" ? null : "noindex, follow");
  }
  const duplicate = await proxy(request("www.newai.xin", "/marketing/pricing?utm_source=home"));
  assert.equal(duplicate.status, 308);
  assert.equal(duplicate.headers.get("location"), "https://www.newai.xin/pricing?utm_source=home");
  const preview = await proxy(request("localhost:3000", "/marketing/pricing"));
  assert.equal(preview.headers.get("x-middleware-request-x-newai-marketing"), "1");
  assert.equal(preview.headers.get("x-robots-tag"), "noindex, follow");
  assert.deepEqual(calls, { session: 0, portal: 0 });

  const customer = await proxy(request("customer.example.com", "/pricing", { "x-newai-marketing": "1" }));
  assert.equal(customer.status, 404);
  assert.equal(calls.portal, 1);
});

test("apex canonicalizes to www and account links use the application origin", async () => {
  const { proxy } = fixture();
  const apex = await proxy(request("newai.xin", "/?utm_source=direct"));
  assert.equal(apex.status, 308);
  assert.equal(apex.headers.get("location"), "https://www.newai.xin/?utm_source=direct");
  const login = await proxy(request("www.newai.xin", "/login?next=%2Fcompanies"));
  assert.equal(login.headers.get("location"), "https://app.newai.xin/login?next=%2Fcompanies");
  const duplicate = await proxy(request("www.newai.xin", "/marketing"));
  assert.equal(duplicate.status, 308);
  assert.equal(duplicate.headers.get("location"), "https://www.newai.xin/");
});

test("marketing SEO routes work without authentication, unknown pages and APIs fail closed", async () => {
  const { calls, proxy } = fixture();
  const robots = await proxy(request("www.newai.xin", "/robots.txt"));
  assert.equal(robots.status, 200);
  const robotsText = await robots.text();
  assert.match(robotsText, /Sitemap: https:\/\/www\.newai\.xin\/sitemap\.xml/);
  assert.match(robotsText, /Allow: \/pricing\$/);
  const sitemap = await proxy(request("www.newai.xin", "/sitemap.xml"));
  const sitemapText = await sitemap.text();
  assert.match(sitemapText, /<loc>https:\/\/www\.newai\.xin\/<\/loc>/);
  assert.match(sitemapText, /<loc>https:\/\/www\.newai\.xin\/pricing<\/loc>/);
  for (const path of ["/companies", "/api/ai/assistant", "/marketing/private"]) {
    const response = await proxy(request("www.newai.xin", path));
    assert.equal(response.status, 404);
  }
  assert.deepEqual(calls, { session: 0, portal: 0 });
});

test("marketing preview is public only on platform hosts and cannot bypass CRM authentication", async () => {
  const { calls, proxy } = fixture();
  const preview = await proxy(request("localhost:3000", "/marketing"));
  assert.equal(preview.headers.get("x-middleware-request-x-newai-marketing"), "1");
  assert.equal(calls.session, 0);
  const crm = await proxy(request("app.newai.xin", "/companies", { "x-newai-marketing": "1" }));
  assert.equal(calls.session, 1);
  assert.equal(crm.headers.get("x-middleware-request-x-newai-marketing"), null);
  const portal = await proxy(request("customer.example.com", "/marketing", { "x-newai-marketing": "1" }));
  assert.equal(portal.status, 404);
  assert.equal(calls.portal, 1);
});

test("only exact NewAI domains are reserved as platform hosts", () => {
  for (const host of ["www.newai.xin", "newai.xin", "app.newai.xin"]) assert.equal(isPlatformHost(host, {}), true);
  for (const host of ["newai.xin.example.com", "customer.newai.xin", "www-newai.xin"]) assert.equal(isMarketingHost(host), false);
});

test("static CRM demos are public and cannot execute scripts, connect to APIs, or submit forms", async () => {
  const { calls, proxy } = fixture();
  for (const host of ["www.newai.xin", "app.newai.xin"]) {
    for (const view of ["home", "email", "workflow", "orders"]) {
      const response = await proxy(request(host, `/marketing/crm-demo/${view}.html`));
      assert.equal(response.status, 200);
      const policy = response.headers.get("Content-Security-Policy")!;
      for (const rule of ["script-src 'none'", "connect-src 'none'", "form-action 'none'", "sandbox allow-same-origin"]) assert.ok(policy.includes(rule));
      assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
    }
  }
  for (const path of ["/marketing/crm-demo/private.html", "/marketing/demo-source"]) assert.equal((await proxy(request("www.newai.xin", path))).status, 404);
  assert.deepEqual(calls, { session: 0, portal: 0 });
});
