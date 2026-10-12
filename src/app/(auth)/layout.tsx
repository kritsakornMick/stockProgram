import type { ReactNode } from "react";

import { BrandLockup } from "@/components/brand-mark";

// Frame for login, MFA and password pages: a white card with a 4px teal top border
// (docs/DESIGN.md §0).
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-t-4 border-border border-t-primary bg-card p-6 md:p-8">
        <div className="mb-6 flex flex-col gap-1">
          <BrandLockup />
          <p className="text-base text-muted-foreground">ระบบคลังสินค้า</p>
        </div>
        {children}
      </div>
    </main>
  );
}
