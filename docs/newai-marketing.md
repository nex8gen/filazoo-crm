# NewAI marketing website

The marketing host is `https://www.newai.xin`. Signup, login, and legal links use `https://app.newai.xin`. Preview the marketing homepage and pricing locally at `http://localhost:3000/marketing` and `http://localhost:3000/pricing`.

The redesigned homepage and pricing page went live on 28 November 2026 on deployment `dpl_3WRBhZCepqhD2VQ1CqaVB2mFMK6y`, built from `85e3370c` and the marketing changes. The build was staged with automatic domain assignment disabled, then assigned to `www.newai.xin`. The app and legacy CRM domains still point to `dpl_GaX41Ds3P1WmnABzoZktaNxq7cVG`. The shared project's next automatic production promotion can reassign the marketing domain.

The brand color update was published to `www.newai.xin` on deployment `dpl_3cHkvfVMA1uSiHZ5qeZd9Jd2i4dE` on 28 November 2026. The app domain stayed on its existing deployment.

The previous marketing release was deployed as `dpl_AjTemA7KdGUecUgGmozQWtYFwKJh` from commit `366fa99c` plus the reference-style landing page and actual CRM sample-data exports. Public HTTPS checks passed on 28 November 2026.

## Content and design

`components/marketing/marketing-site.tsx` describes the sales journey from buyer inquiry to purchase order, with an interactive example workspace, a filterable feature directory, and integration availability. `marketing-data.ts` holds the feature copy and FAQs. The homepage and pricing page share navigation and footer components.

Public pricing uses `lib/billing/plans.ts` and `lib/billing/features.ts` for monthly and annual CNY prices, package limits, and feature details. Plan links carry the selected plan and billing period into signup. Applying that selection at checkout requires the app-side preselection change, which is local.

The interactive hero workspace renders inline with sample data. Each view links to a full-size read-only export of the actual CRM interface. `components/marketing/crm-demo-source.tsx` supplies synthetic companies, email messages, orders, team members, workflow steps, and an AI credit balance for those exports. The source route `/marketing/demo-source` is available only on localhost in development.

The four static exports in `public/marketing/crm-demo/` retain the CRM’s actual markup, fonts, styles, sidebar, and controls. The exports contain sample data, and HTTP Content Security Policy disables scripts, API connections, and form submission.

To regenerate after changing the real CRM, run the local development server, then `node --experimental-strip-types scripts/export-marketing-crm-demo.mjs`. The exporter downloads only local styles/fonts, resolves streamed markup without executing scripts, and applies the shared `formatCredits` helper to the fixture credit balance. It rejects non-local source servers and external resource URLs.

Homepage styles are scoped in `components/marketing/marketing.module.css`. `app/marketing/page.tsx` defines homepage metadata and the sharing image in `public/marketing/`.

The homepage, pricing, shared navigation, preview, and sharing image use the original NewAI logo palette. The shared app tokens are navy `#0A2D53` and orange-red `#F43425`.

Built-in ImageGen created the editorial photo saved at `public/marketing/wholesale-worktable.webp` using this brief.

```text
Use case: photorealistic-natural. Create a wide editorial photograph for NewAI's B2B CRM landing page, of a small wholesale supplier's working table as two people review a product sample and paperwork together. Show only naturally posed arms and hands at the edge, natural wooden table, open kraft sample box holding neatly packed neutral manufactured goods, a paper material swatch and order sheets with indistinct marks, warm daylight from one side. Composition deliberately calm, commercially usable, landscape about 3:2, slight elevated 3/4 view, warm oat and olive tones with soft moss green details, subtle film grain. Elegant and orderly but feels like real working sales operations. No legible text, no logos, no watermark, no computer screen or fake app UI.
```

## Domain routing

`proxy.ts` handles the exact `www.newai.xin` and `newai.xin` hosts before staff authentication or customer portal lookup. The www root rewrites to `/marketing`, public `/pricing` rewrites to `/marketing/pricing`, and the apex redirects permanently to www. The public host serves its own robots file and sitemap. Account and legal paths redirect to the app. Local and platform-host previews bypass staff authentication for the marketing homepage and pricing page.

Both domains are attached to the existing `filazoo-crm` Vercel project. Vercel reported external authoritative DNS at `dns9.hichina.com` and `dns10.hichina.com`. The following records were recommended by Vercel on 28 November 2026:

| Type | Host | Value |
| --- | --- | --- |
| CNAME | www | a5d0417ca761d3f9.vercel-dns-017.com |
| A | @ | 216.150.1.1 |

The www CNAME became active during deployment and Vercel now reports `misconfigured: false`; HTTPS was verified publicly. DNS changes were not made by this implementation. The apex A record enables the bare-domain redirect; Vercel still reported it missing at the last check. Add it in Alibaba Cloud DNS if the bare `newai.xin` domain should also work.

## Verification

- Run `npm run build` and the marketing, portal domain, and billing regression tests.
- In a browser, check the four product views and full-size CRM export links, feature filters, FAQ disclosures, mobile navigation, and monthly and annual pricing.
- On the public host, confirm homepage and pricing responses, sitemap entries, the apex redirect, and a 404 for staff routes.
