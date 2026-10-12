import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { OrderImportWizard } from "@/features/orders/components/order-import-wizard";
import { listWarehouseOptions } from "@/features/stock/queries";

export const metadata: Metadata = {
  title: "นำเข้าไฟล์ออเดอร์ · Pinnacle Express",
};

async function Wizard() {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return <OrderImportWizard customers={customers} warehouses={warehouses} />;
}

export default function OrderImportPage() {
  return (
    <>
      <PageHeader
        title="นำเข้าไฟล์ออเดอร์"
        backHref="/orders"
        backLabel="ออเดอร์"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-xl" />}>
        <Wizard />
      </Suspense>
    </>
  );
}
