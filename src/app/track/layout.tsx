import type { Metadata } from "next";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/brand-mark";

export const metadata: Metadata = {
  title: "ติดตามพัสดุ · Pinnacle Express",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// The public tracking pages (DESIGN §5.4, v2.1): a white page with a white header (the logo and
// "Pinnacle Express", a teal line on top), one column, no navigation and no sign-in. Nothing here
// talks to the database from the browser.
export default function TrackLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-card text-foreground">
      <header className="border-t-4 border-b border-t-primary border-b-border bg-card">
        <div className="mx-auto flex h-14 max-w-xl items-center gap-3 px-4">
          <BrandMark className="h-7" />
          <span className="text-base font-semibold">
            จัดส่งโดย Pinnacle Express
          </span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-xl px-4 py-6">{children}</main>
    </div>
  );
}
