import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

// Security headers for every route (docs/STANDARDS.md Phase 0, Task 8). A full CSP comes in Phase 7.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=()",
  },
  // HSTS only in production: it is meaningless over plain http on localhost.
  ...(isProduction
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
];

const trackingHeaders = [
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Cache Components needs this set explicitly: leaving it unset logs a warning
  // (node_modules/next/dist/docs/01-app/01-getting-started/08-caching.md).
  partialPrefetching: true,
  poweredByHeader: false,
  // The dev indicator button covers the last item of the phone bottom bar (it blocked clicks in the mobile E2E run).
  devIndicators: false,
  // Without this rule the build fails to resolve the Tailwind v4 CSS imports in globals.css
  // ("Can't resolve tw-animate-css"). Verified by removing it in Phase 1 Task 0.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The public tracking pages (Phase 4): not indexed, no referrer, never cached.
      { source: "/track", headers: trackingHeaders },
      { source: "/track/:path*", headers: trackingHeaders },
    ];
  },
};

export default nextConfig;
