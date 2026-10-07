import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { CustomerForm } from "@/features/customers/components/customer-form";

export const metadata: Metadata = {
  title: "เพิ่มเจ้าของสินค้า · Pinnacle Express",
};

export default function NewCustomerPage() {
  return (
    <>
      <PageHeader
        title="เพิ่มเจ้าของสินค้า"
        backHref="/admin/customers"
        backLabel="เจ้าของสินค้า"
      />
      <CustomerForm mode="create" />
    </>
  );
}
