import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  // One folder with everything the server needs (Dockerfile).
  output: "standalone",
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  // Photos are already compressed in the browser and served by /api/photos: the image optimizer is off.
  images: { unoptimized: true },
  experimental: {
    // Excel files (5 MB) and photos (2 MB) are sent through server actions.
    serverActions: { bodySizeLimit: "6mb" },
  },
  // The dev button covers the last item of the phone bottom bar.
  devIndicators: false,
  // Without this rule the build fails to resolve the Tailwind v4 CSS imports in globals.css.
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
