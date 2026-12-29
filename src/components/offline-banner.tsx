"use client";

import { WifiOffIcon } from "lucide-react";

import { useOnline } from "@/lib/online";

// Shown on every page while the browser is offline. Stock numbers are only
// correct while the screen is connected, so the buttons that change stock are disabled too (they
// read useOnline()).
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="alert"
      data-testid="offline-banner"
      className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-danger px-4 py-3 text-center text-base font-semibold text-danger-foreground"
    >
      <WifiOffIcon className="size-5 shrink-0" aria-hidden="true" />
      เครื่องนี้ไม่ได้ต่อเครือข่าย บันทึกรายการไม่ได้จนกว่าจะต่อได้
    </div>
  );
}
