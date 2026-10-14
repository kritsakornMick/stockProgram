import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ShipmentForm } from "@/features/shipments/components/shipment-form";
import { listWarehouseOptions } from "@/features/stock/queries";

export const metadata: Metadata = {
  title: "สร้างรายการส่ง · Pinnacle Express",
};

async function NewShipment() {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return <ShipmentForm customers={customers} warehouses={warehouses} />;
}

export default function NewShipmentPage() {
  return (
    <>
      <PageHeader
        title="สร้างรายการส่ง"
        backHref="/shipments"
        backLabel="ส่งของออก"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-3xl" />}>
        <NewShipment />
      </Suspense>
    </>
  );
}
