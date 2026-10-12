import type { Metadata } from "next";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/brand-mark";

export const metadata: Metadata = {
  title: "ติดตามพัสดุ · Pinnacle Express",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// The public tracking pages (DESIGN §5.4): a white page with a thin charcoal header, one column,
// no navigation and no sign-in. Nothing here talks to the database from the browser.
export default function TrackLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-white text-foreground">
      <header className="bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex h-14 max-w-xl items-center gap-3 px-4">
          <BrandMark variant="light" className="h-7" />
          <span className="text-base font-semibold">
            จัดส่งโดย Pinnacle Express
          </span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-xl px-4 py-6">{children}</main>
    </div>
  );
}
