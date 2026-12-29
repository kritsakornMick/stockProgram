import type { Metadata } from "next";

import { ImportForm } from "@/app/(app)/products/import/import-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "เพิ่มสินค้าจากไฟล์" };

export default async function ImportPage() {
  await requireUser({ admin: true });
  return (
    <>
      <PageHeader
        title="เพิ่มสินค้าจากไฟล์ Excel"
        description="เพิ่มสินค้าหลายรายการพร้อมยอดเริ่มต้นในครั้งเดียว"
        backHref="/products"
        backLabel="สินค้าและสต็อก"
      />
      <ImportForm />
    </>
  );
}
