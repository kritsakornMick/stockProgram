import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";
import { requireFeature } from "@/lib/feature-gate";

// The printable invoice of an admin: no app shell, and only an admin whose session passed the
// second step may open it (the invoice tables are readable by nobody else).
async function Gate({ children }: { children: ReactNode }) {
  await requireFeature("billing");
  await requireRole(["admin"], { mfa: true });
  return <>{children}</>;
}

export default function BillingPrintLayout({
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
