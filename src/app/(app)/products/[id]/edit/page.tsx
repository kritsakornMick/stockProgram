import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ProductForm } from "@/app/(app)/products/product-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/params";
import { getProduct, listCategories } from "@/lib/queries";

export const metadata: Metadata = { title: "แก้ไขสินค้า" };

export default async function EditProductPage({
  params,
}: PageProps<"/products/[id]/edit">) {
  await requireUser();
  const { id } = await params;
  const product = isUuid(id) ? await getProduct(id) : null;
  if (!product) notFound();
  return (
    <>
      <PageHeader
        title="แก้ไขสินค้า"
        backHref={`/products/${id}`}
        backLabel={product.name}
      />
      <ProductForm
        categories={await listCategories()}
        product={product}
        defaultCategory={null}
      />
    </>
  );
}
