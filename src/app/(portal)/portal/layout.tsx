import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PortalShell } from "@/components/shells";
import { PortalHomeSkeleton } from "@/features/portal/components/portal-skeleton";
import { loadPortalCustomerName } from "@/features/portal/customer";
import { requireRole } from "@/lib/auth";
import { getFeatures } from "@/lib/features.server";

async function PortalGate({ children }: { children: ReactNode }) {
  const user = await requireRole(["customer"]);
  const customerName = await loadPortalCustomerName();
  const features = await getFeatures();

  return (
    <PortalShell user={user} customerName={customerName}>
      {features.portal ? (
        children
      ) : (
        <EmptyState
          icon={LockIcon}
          title="หน้าเจ้าของสินค้าปิดใช้งานอยู่ กรุณาติดต่อ Pinnacle Express"
        />
      )}
    </PortalShell>
  );
}

export default function PortalLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh">
          <div className="h-16 bg-sidebar" />
          <div className="mx-auto w-full max-w-[1280px] px-4 pt-5 md:px-6 md:pt-7">
            <PortalHomeSkeleton />
          </div>
        </div>
      }
    >
      <PortalGate>{children}</PortalGate>
    </Suspense>
  );
}
