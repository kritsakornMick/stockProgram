import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";
import { requireFeature } from "@/lib/feature-gate";

// Label pages have no app shell (nothing to hide when printing), but only staff may open them, and
// only while the "advanced tools" switch is on (otherwise 404).
async function PrintGate({ children }: { children: ReactNode }) {
  await requireFeature("advancedTools");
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
