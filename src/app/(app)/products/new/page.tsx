import type { Metadata } from "next";

import { ProductForm } from "@/app/(app)/products/product-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { numberParam } from "@/lib/params";
import { listCategories } from "@/lib/queries";

export const metadata: Metadata = { title: "เพิ่มสินค้า" };

export default async function NewProductPage({
  searchParams,
}: PageProps<"/products/new">) {
  await requireUser();
  const categories = await listCategories();
  const category = numberParam((await searchParams).category, 1, 1000);
  return (
    <>
      <PageHeader
        title="เพิ่มสินค้า"
        backHref="/products"
        backLabel="สินค้าและสต็อก"
      />
      <ProductForm
        categories={categories}
        product={null}
        defaultCategory={
          categories.some((item) => item.id === category) ? category : null
        }
      />
    </>
  );
}
