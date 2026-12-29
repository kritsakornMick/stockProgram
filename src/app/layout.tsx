import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Inter, Sarabun } from "next/font/google";

import { OfflineBanner } from "@/components/offline-banner";
import { Toaster } from "@/components/ui/sonner";

import "./globals.css";

// The fonts are downloaded once, when the system is built, and served by the server itself.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});
const sarabun = Sarabun({
  variable: "--font-sarabun",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});
const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["500"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "ระบบสต็อกสินค้า · Pinnacle Express",
    template: "%s · Pinnacle Express",
  },
  appleWebApp: { capable: true, title: "สต็อก", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#0E7C7B",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="th"
      className={`${inter.variable} ${sarabun.variable} ${plexMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <OfflineBanner />
        {children}
        <Toaster position="top-center" />
      </body>
    </html>
  );
}
