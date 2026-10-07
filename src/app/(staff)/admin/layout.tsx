import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

// Admin pages need an admin whose session passed MFA (aal2). Staff are sent back to the
// dashboard; an admin without MFA is sent to the MFA pages. RLS and the server actions enforce
// the same rule independently.
async function AdminGate({ children }: { children: ReactNode }) {
  await requireRole(["admin"], { mfa: true });
  return <>{children}</>;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <AdminGate>{children}</AdminGate>
    </Suspense>
  );
}
