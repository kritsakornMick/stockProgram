import { InboxIcon } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { LinkButton } from "@/components/link-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ReceiptForm } from "@/features/stock/components/receipt-form";
import { listWarehouseOptions } from "@/features/stock/queries";
import { getFeatures } from "@/lib/features.server";
import { bangkokDateString } from "@/lib/report-dates";

export const metadata: Metadata = {
  title: "สร้างใบรับสินค้า · Pinnacle Express",
};

async function InvoiceGate({ children }: { children: ReactNode }) {
  const features = await getFeatures();
  if (features.invoiceReceiving) return children;
  return (
    <EmptyState
      icon={InboxIcon}
      title="การรับสินค้าตาม Invoice ปิดใช้งานอยู่ ใช้ “รับสินค้า” แบบด่วนแทน"
      action={<LinkButton href="/receiving/quick">ไปหน้ารับสินค้า</LinkButton>}
    />
  );
}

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
        <InvoiceGate>
          <NewReceipt />
        </InvoiceGate>
      </Suspense>
    </>
  );
}
