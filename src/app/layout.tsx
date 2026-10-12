import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_Thai } from "next/font/google";
import { DevChannelCount } from "@/components/dev-channel-count";
import { OfflineBanner } from "@/components/offline-banner";
import { Toaster } from "@/components/ui/sonner";
// Headings font (docs/DESIGN.md v2.1.3): self-hosted, so the CSP font-src 'self' holds. Only the
// two weights and the two subsets the app uses.
import "@fontsource/kanit/latin-600.css";
import "@fontsource/kanit/latin-700.css";
import "@fontsource/kanit/thai-600.css";
import "@fontsource/kanit/thai-700.css";
import "./globals.css";

const plexSansThai = IBM_Plex_Sans_Thai({
  variable: "--font-plex-sans-thai",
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
  title: "Pinnacle Express · ระบบคลังสินค้า",
  // iOS: opens full screen from the home screen with the app name below the icon.
  appleWebApp: { capable: true, title: "Pinnacle", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#0E7C7B",
  // Lets the bottom bar extend into the safe area (env(safe-area-inset-bottom)).
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="th"
      className={`${plexSansThai.variable} ${plexMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <OfflineBanner />
        {children}
        <Toaster position="top-center" />
        <DevChannelCount />
      </body>
    </html>
  );
}
