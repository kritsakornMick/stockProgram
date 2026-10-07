import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { StockImportWizard } from "@/features/stock/components/stock-import-wizard";
import { listWarehouseOptions } from "@/features/stock/queries";
import { bangkokDateString } from "@/lib/report-dates";

export const metadata: Metadata = {
  title: "นำเข้าสต็อกตั้งต้น · Pinnacle Express",
};

async function ImportContent() {
  const [customers, warehouses] = await Promise.all([
    listCustomerOptions(),
    listWarehouseOptions(),
  ]);
  return (
    <StockImportWizard
      customers={customers}
      warehouses={warehouses}
      today={bangkokDateString()}
    />
  );
}

export default function StockImportPage() {
  return (
    <>
      <PageHeader
        title="นำเข้าสต็อกตั้งต้น"
        backHref="/stock"
        backLabel="สต็อก"
        description="นำเข้ายอดตั้งต้นหรือรับเข้าครั้งละมากๆ จากไฟล์ ระบบสร้างใบรับสินค้าที่ปิดแล้วให้ 1 ใบ"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-xl" />}>
        <ImportContent />
      </Suspense>
    </>
  );
}
