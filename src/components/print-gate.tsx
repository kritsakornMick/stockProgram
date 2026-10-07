import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

// Print pages have no app shell, but only staff may open them. Used by the layouts of the
// printable documents.
async function Gate({ children }: { children: ReactNode }) {
  await requireRole(["admin", "staff"]);
  return <>{children}</>;
}

export function PrintGate({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64 w-96" />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}
