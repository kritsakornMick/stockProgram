import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { PortalShell } from "@/components/shells";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { requireRole } from "@/lib/auth";
import { getFeatures } from "@/lib/features.server";
import { createClient } from "@/lib/supabase/server";

async function PortalGate({ children }: { children: ReactNode }) {
  const user = await requireRole(["customer"]);

  // RLS lets a customer read only their own customer row.
  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customers")
    .select("name")
    .maybeSingle();

  const features = await getFeatures();

  return (
    <PortalShell user={user} customerName={customer?.name ?? ""}>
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
          <div className="p-4 md:p-6">
            <Skeleton className="h-40 w-full" />
          </div>
        </div>
      }
    >
      <PortalGate>{children}</PortalGate>
    </Suspense>
  );
}
