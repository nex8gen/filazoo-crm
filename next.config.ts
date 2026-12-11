import type { NextConfig } from "next";

const stableLocalRuntime = process.env.FILAZOO_STABLE_RUNTIME === "1";

const nextConfig: NextConfig = {
  // Keep development controls from covering drawer footer actions.
  devIndicators: false,
  // Normal local CRM use must not share build assets with next dev or CI builds.
  distDir: stableLocalRuntime ? ".next-crm" : ".next",
  ...(stableLocalRuntime ? { typescript: { tsconfigPath: "tsconfig.crm.json" } } : {}),
  cacheComponents: true,
  partialPrefetching: true,
  // Keep Next's default crawler list and put canonical links in Google's initial HTML head.
  htmlLimitedBots: /Googlebot|[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight/i,
  redirects() {
    return [
      { source: "/lead-channel/ai-leads/history", destination: "/lead-channel/ai-leads", permanent: true },
      { source: "/lead-channel/ai-agent/:path*", destination: "/workflow/:path*", permanent: true },
      { source: "/automation", destination: "/workflow", permanent: true },
      { source: "/catalogs/companies/:path*", destination: "/company-quotations/:path*", permanent: true },
      { source: "/catalogs/products/:path*", destination: "/products/:path*", permanent: true },
      { source: "/catalogs", destination: "/products", permanent: true },
      { source: "/emails/flows/:path*", destination: "/email/workflows/:path*", permanent: true },
      { source: "/emails/:path*", destination: "/email/:path*", permanent: true },
    ];
  },
  experimental: {
    serverActions: { bodySizeLimit: "3mb" },
    // Next 16.4 can restore a stale HMR version from the persisted dev cache,
    // forcing continuous full-page reloads after a restart (next.js#100267).
    // Keep build caching; only development compilation starts with a fresh cache.
    turbopackFileSystemCacheForDev: false,
    // Bound build workers on developer machines and small deployment builders.
    cpus: 2,
    // Keep visited routes in this tab for a full working day. Saves, explicit
    // refresh, reconnects and framework memory limits can still invalidate them.
    // Private route payloads stay in browser memory, never a shared data cache.
    staleTimes: { dynamic: 86_400, static: 86_400 },
  },
  outputFileTracingIncludes: {
    "/api/email/campaigns": ["./public/catalog-default-product.*", "./public/quotation-2610/**/*"],
    "/api/documents/pdf-worker": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"],
    "/api/documents/pdf-assets/*": ["./node_modules/pdfjs-dist/cmaps/*", "./node_modules/pdfjs-dist/standard_fonts/*", "./node_modules/pdfjs-dist/wasm/*"],
    "/api/catalogs/*/quotation/pdf": ["./public/fonts/*.woff", "./public/fonts/noto-sans-sc-regular.otf"],
    "/api/customer/invoices/*/pdf": ["./public/fonts/*.woff", "./public/fonts/allison-regular.ttf", "./public/fonts/noto-sans-sc-regular.otf", "./public/paid-stamp.png", "./public/catalog-default-product.jpg"],
    "/api/catalogs/*/pdf": ["./public/catalog-default-product.jpg"],
    "/company-quotations": ["./public/catalog-default-product.jpg"],
    "/api/invoices/*/pdf": ["./public/fonts/*.woff", "./public/fonts/allison-regular.ttf", "./public/fonts/noto-sans-sc-regular.otf", "./public/paid-stamp.png", "./public/catalog-default-product.jpg"],
    "/api/invoices/*/send": ["./public/fonts/*.woff", "./public/fonts/allison-regular.ttf", "./public/fonts/noto-sans-sc-regular.otf", "./public/paid-stamp.png", "./public/catalog-default-product.jpg"],
    "/api/tasks/*/work": ["./public/fonts/*.woff", "./public/fonts/allison-regular.ttf", "./public/fonts/noto-sans-sc-regular.otf", "./public/paid-stamp.png", "./public/catalog-default-product.jpg"],
    "/api/ai/assistant": ["./public/fonts/*.woff", "./public/fonts/noto-sans-sc-regular.otf"],
    "/api/mobile/v1/ai/chat": ["./public/fonts/*.woff", "./public/fonts/noto-sans-sc-regular.otf"],
    "/api/mobile/v1/ai/library/*": ["./public/fonts/*.woff", "./public/fonts/allison-regular.ttf", "./public/fonts/noto-sans-sc-regular.otf", "./public/paid-stamp.png", "./public/catalog-default-product.jpg"],
    "/api/ai/assistant/action": ["./public/fonts/*.woff", "./public/fonts/allison-regular.ttf", "./public/fonts/noto-sans-sc-regular.otf", "./public/paid-stamp.png", "./public/catalog-default-product.jpg"],
    "/api/ai/history/*/files": ["./public/fonts/*.woff", "./public/fonts/noto-sans-sc-regular.otf"],
  },
  turbopack: {
    rules: {
      "*.css": {
        // CSS Modules need Turbopack's native class-name exports.
        condition: { not: { path: /\.module\.css$/ } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
