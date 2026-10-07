import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { listCustomerOptions } from "@/features/customers/queries";
import { ProductForm } from "@/features/products/components/product-form";

export const metadata: Metadata = { title: "เพิ่มสินค้า · Pinnacle Express" };

async function NewProduct() {
  const customers = await listCustomerOptions();
  return <ProductForm mode="create" customers={customers} />;
}

export default function NewProductPage() {
  return (
    <>
      <PageHeader title="เพิ่มสินค้า" backHref="/products" backLabel="สินค้า" />
      <Suspense fallback={<Skeleton className="h-96 w-full max-w-2xl" />}>
        <NewProduct />
      </Suspense>
    </>
  );
}
