import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { DispatchScan } from "@/features/shipments/components/dispatch-scan";
import {
  countShippedToday,
  loadUnscanned,
} from "@/features/shipments/scan-queries";
import { TruckIcon } from "lucide-react";

export const metadata: Metadata = {
  title: "ยิงส่งมอบขนส่ง · Pinnacle Express",
};

async function Scan() {
  await connection();
  const [customers, unscanned, todayCount] = await Promise.all([
    listCustomerOptions({ activeOnly: false }),
    loadUnscanned(null),
    countShippedToday(),
  ]);
  if (!unscanned) {
    return (
      <EmptyState
        icon={TruckIcon}
        tone="error"
        title="โหลดรายการรอส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  return (
    <DispatchScan
      customers={customers}
      initialUnscanned={unscanned.shipments}
      initialTruncated={unscanned.truncated}
      initialTodayCount={todayCount}
    />
  );
}

export default function DispatchScanPage() {
  return (
    <>
      <PageHeader
        title="ยิงส่งมอบขนส่ง"
        description="ยิงใบปะหน้าของรายการส่ง แล้วยิงบาร์โค้ดเลขพัสดุบนป้ายขนส่ง ระบบผูกเลขให้ทีละกล่อง"
        backHref="/shipments"
        backLabel="ส่งของออก"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Scan />
      </Suspense>
    </>
  );
}
