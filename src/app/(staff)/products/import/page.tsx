import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ImportWizard } from "@/features/products/components/import-wizard";

export const metadata: Metadata = { title: "นำเข้าสินค้า · Pinnacle Express" };

async function Import() {
  const customers = await listCustomerOptions();
  return <ImportWizard customers={customers} />;
}

export default function ImportProductsPage() {
  return (
    <>
      <PageHeader
        title="นำเข้าสินค้าจากไฟล์"
        description="ระบบตรวจทุกแถวก่อนบันทึก ถ้ามีแถวผิดแม้แถวเดียวจะไม่นำเข้าเลย"
        backHref="/products"
        backLabel="สินค้า"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full max-w-xl" />}>
        <Import />
      </Suspense>
    </>
  );
}
