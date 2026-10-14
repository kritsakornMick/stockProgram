import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ShipmentImportWizard } from "@/features/shipments/components/shipment-import-wizard";
import { listWarehouseOptions } from "@/features/stock/queries";

export const metadata: Metadata = {
  title: "นำเข้าไฟล์รายชื่อ · Pinnacle Express",
};

async function Wizard() {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return <ShipmentImportWizard customers={customers} warehouses={warehouses} />;
}

export default function ShipmentImportPage() {
  return (
    <>
      <PageHeader
        title="นำเข้าไฟล์รายชื่อ"
        backHref="/shipments"
        backLabel="ส่งของออก"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-xl" />}>
        <Wizard />
      </Suspense>
    </>
  );
}
