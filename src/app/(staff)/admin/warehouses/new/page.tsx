import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { WarehouseForm } from "@/features/warehouses/components/warehouse-form";

export const metadata: Metadata = { title: "เพิ่มคลัง · Pinnacle Express" };

export default function NewWarehousePage() {
  return (
    <>
      <PageHeader
        title="เพิ่มคลัง"
        backHref="/admin/warehouses"
        backLabel="คลังสินค้า"
      />
      <WarehouseForm mode="create" />
    </>
  );
}
