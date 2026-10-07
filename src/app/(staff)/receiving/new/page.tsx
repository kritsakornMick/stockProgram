import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ReceiptForm } from "@/features/stock/components/receipt-form";
import { listWarehouseOptions } from "@/features/stock/queries";
import { bangkokDateString } from "@/lib/report-dates";

export const metadata: Metadata = {
  title: "สร้างใบรับสินค้า · Pinnacle Express",
};

async function NewReceipt() {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return (
    <ReceiptForm
      customers={customers}
      warehouses={warehouses}
      today={bangkokDateString()}
    />
  );
}

export default function NewReceiptPage() {
  return (
    <>
      <PageHeader
        title="สร้างใบรับสินค้า"
        backHref="/receiving"
        backLabel="รับสินค้า"
        description="สร้างแล้วจึงใส่รายการตาม Invoice (ถ้ามี) และสแกนรับของ"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-2xl" />}>
        <NewReceipt />
      </Suspense>
    </>
  );
}
