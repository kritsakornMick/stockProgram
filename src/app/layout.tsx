import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Inter, Sarabun } from "next/font/google";
import { DevChannelCount } from "@/components/dev-channel-count";
import { OfflineBanner } from "@/components/offline-banner";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

// Latin text uses Inter (easy to read, clear digits); Inter has no Thai glyphs, so Thai text falls
// through to Sarabun. The order is set in globals.css (--font-sans).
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
      className={`${inter.variable} ${sarabun.variable} ${plexMono.variable} h-full antialiased`}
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
