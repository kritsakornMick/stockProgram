import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

// The printable invoice of a merchant: no app shell, and only a customer user may open it. Row-level
// security still decides which invoice is visible (the customer's own finalized ones).
async function Gate({ children }: { children: ReactNode }) {
  await requireRole(["customer"]);
  return <>{children}</>;
}

export default function PortalInvoicePrintLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64 w-96" />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}
