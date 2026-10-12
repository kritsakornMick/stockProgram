import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { CountForm } from "@/features/counts/components/count-form";
import { listCustomerOptions } from "@/features/customers/queries";
import { listWarehouseOptions } from "@/features/stock/queries";
import { ClipboardCheckIcon } from "lucide-react";

export const metadata: Metadata = {
  title: "นับสต็อกใหม่ · Pinnacle Express",
};

async function NewCount() {
  const [warehouses, customers] = await Promise.all([
    listWarehouseOptions(),
    listCustomerOptions({ activeOnly: true }),
  ]);
  if (warehouses.length === 0) {
    return (
      <EmptyState
        icon={ClipboardCheckIcon}
        title="ยังไม่มีคลังที่ใช้งานอยู่ สร้างคลังก่อนจึงจะนับสต็อกได้"
      />
    );
  }
  return (
    <CountForm
      warehouses={warehouses.map((warehouse) => ({
        id: warehouse.id,
        label: `${warehouse.code} · ${warehouse.name}`,
      }))}
      customers={customers.map((customer) => ({
        id: customer.id,
        label: `${customer.code} · ${customer.name}`,
      }))}
    />
  );
}

export default function NewCountPage() {
  return (
    <>
      <PageHeader
        title="นับสต็อกใหม่"
        backHref="/counts"
        backLabel="นับสต็อก"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-3xl" />}>
        <NewCount />
      </Suspense>
    </>
  );
}
