import { BoxesIcon, StoreIcon, WarehouseIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { KpiCard } from "@/components/kpi-card";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";

export const metadata: Metadata = {
  title: "แดชบอร์ด · Pinnacle Express",
};

async function Totals() {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [products, customers, warehouses] = await Promise.all([
    supabase.from("products").select("id", { count: "exact", head: true }),
    supabase.from("customers").select("id", { count: "exact", head: true }),
    supabase.from("warehouses").select("id", { count: "exact", head: true }),
  ]);
  for (const result of [products, customers, warehouses]) {
    if (result.error) logger.error("dashboard.count_failed", result.error);
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <KpiCard
        label="สินค้าทั้งหมด"
        value={formatNumber(products.count ?? 0)}
        hint="รายการสินค้าในระบบ"
      />
      <KpiCard
        label="เจ้าของสินค้า"
        value={formatNumber(customers.count ?? 0)}
        hint="ร้านค้าและแบรนด์ที่ฝากของ"
      />
      <KpiCard
        label="คลังสินค้า"
        value={formatNumber(warehouses.count ?? 0)}
        hint="คลังที่เปิดใช้งาน"
      />
    </div>
  );
}

function TotalsSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {[0, 1, 2].map((index) => (
        <Skeleton key={index} className="h-32 w-full" />
      ))}
    </div>
  );
}

export default function DashboardPage() {
  return (
    <>
      <PageHeader
        title="แดชบอร์ด"
        description="ภาพรวมของระบบ (หน้านี้จะเพิ่มข้อมูลสต็อกในเฟสถัดไป)"
      />
      <Suspense fallback={<TotalsSkeleton />}>
        <Totals />
      </Suspense>
      <p className="mt-6 flex items-center gap-2 text-base text-muted-foreground">
        <BoxesIcon className="size-5" aria-hidden="true" />
        <StoreIcon className="size-5" aria-hidden="true" />
        <WarehouseIcon className="size-5" aria-hidden="true" />
        เริ่มจากเมนู &quot;สินค้า&quot; เพื่อดูและเพิ่มสินค้า
      </p>
    </>
  );
}
