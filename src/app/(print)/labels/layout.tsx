import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

// Label pages have no app shell (nothing to hide when printing), but only staff may open them.
async function PrintGate({ children }: { children: ReactNode }) {
  await requireRole(["admin", "staff"]);
  return <>{children}</>;
}

export default function LabelsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-64 w-96" />}>
      <PrintGate>{children}</PrintGate>
    </Suspense>
  );
}
