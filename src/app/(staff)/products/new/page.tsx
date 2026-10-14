import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getSerialDefaultSetting,
  listCustomerTrackingOptions,
} from "@/features/customers/queries";
import { ProductForm } from "@/features/products/components/product-form";
import { photosEnabled } from "@/lib/r2";

export const metadata: Metadata = { title: "เพิ่มสินค้า · Pinnacle Express" };

async function NewProduct() {
  const [customers, serialDefault] = await Promise.all([
    listCustomerTrackingOptions(),
    getSerialDefaultSetting(),
  ]);
  return (
    <ProductForm
      mode="create"
      customers={customers}
      serialDefault={serialDefault}
      photo={photosEnabled() ? { currentUrl: null } : null}
    />
  );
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
