import type { ReactNode } from "react";
import { Suspense } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { requireRole } from "@/lib/auth";

// Admin pages need an admin. While the switch admin_mfa_required is on, the session must also have
// passed MFA (aal2): an admin without it is sent to the MFA pages. Staff are sent back to the
// dashboard. RLS and the server actions enforce the same rules independently.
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
