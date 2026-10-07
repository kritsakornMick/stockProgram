import { BoxesIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardView } from "@/features/dashboard/components/dashboard-view";
import { loadDashboardData } from "@/features/dashboard/queries";
import { listWarehouseOptions } from "@/features/stock/queries";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { uuidParam } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "แดชบอร์ด · Pinnacle Express",
};

async function Dashboard({
  searchParams,
}: {
  searchParams: PageProps<"/dashboard">["searchParams"];
}) {
  const params = await searchParams;
  const supabase = await createGuardedClient(["admin", "staff"]);
  const warehouses = await listWarehouseOptions();
  // Only a warehouse the caller can see is accepted; anything else means "all warehouses".
  const requested = uuidParam(params.warehouse);
  const warehouseId = warehouses.some((item) => item.id === requested)
    ? requested
    : null;

  const data = await loadDashboardData(supabase, warehouseId);
  if (!data) {
    logger.error(
      "dashboard.page_failed",
      new Error("a dashboard function failed"),
    );
    return (
      <EmptyState
        icon={BoxesIcon}
        title="โหลดแดชบอร์ดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  return <DashboardView initialData={data} warehouses={warehouses} />;
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 10 }, (_, index) => (
          <Skeleton key={index} className="h-32 w-full" />
        ))}
      </div>
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <>
      <PageHeader
        title="แดชบอร์ด"
        description="ภาพรวมสต็อกและงานค้าง อัปเดตเองเมื่อมีการรับหรือส่งสินค้า"
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Dashboard searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
