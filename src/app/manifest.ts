import type { MetadataRoute } from "next";

// The web app manifest (docs/phase-3 B6, NFR-13): "Add to home screen" opens the app full screen.
// Colours are --primary (theme) and --background (docs/DESIGN.md §1). The icons are generated from
// the brand mark by scripts/generate-pwa-icons.ts. There is deliberately no service worker: the
// app needs the network for correct stock numbers, and installability does not require one.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pinnacle Express",
    short_name: "Pinnacle",
    description: "ระบบคลังสินค้า Pinnacle Express",
    start_url: "/",
    scope: "/",
    display: "standalone",
    lang: "th",
    background_color: "#F5F6F6",
    theme_color: "#0E7C7B",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
