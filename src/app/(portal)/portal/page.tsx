import { PackageIcon } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { logger } from "@/lib/logger";
import { createGuardedClient } from "@/lib/auth";

export const metadata: Metadata = {
  title: "สินค้าของฉัน · Pinnacle Express",
};

type PortalProduct = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  is_active: boolean;
};

const COLUMNS: Column<PortalProduct>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (row) => row.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (row) => row.name },
  { key: "unit", header: "หน่วย", cell: (row) => row.unit },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => (
      <StatusBadge status={row.is_active ? "active" : "inactive"} />
    ),
  },
];

// Read-only list of the merchant's own products. Row-level security returns only rows of the
// signed-in customer, so no filter by customer is needed (or trusted) here.
async function ProductList() {
  const supabase = await createGuardedClient(["customer"]);
  const { data, error } = await supabase
    .from("products")
    .select("id, sku, name, unit, is_active")
    .order("sku", { ascending: true })
    .limit(500);

  if (error) {
    logger.error("portal.products_failed", error);
    return (
      <EmptyState
        icon={PackageIcon}
        title="โหลดรายการสินค้าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (data.length === 0) {
    return <EmptyState icon={PackageIcon} title="ยังไม่มีสินค้าของคุณในระบบ" />;
  }
  return (
    <DataTable
      caption="สินค้าของฉัน"
      columns={COLUMNS}
      rows={data}
      getRowKey={(row) => row.id}
    />
  );
}

export default function PortalHomePage() {
  return (
    <>
      <PageHeader
        title="สินค้าของฉัน"
        description="รายการสินค้าที่ฝากไว้กับ Pinnacle Express"
      />
      <Suspense fallback={<Skeleton className="h-48 w-full" />}>
        <ProductList />
      </Suspense>
    </>
  );
}
