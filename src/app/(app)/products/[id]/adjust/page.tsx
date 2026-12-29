import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AdjustForm } from "@/app/(app)/products/[id]/adjust/adjust-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/params";
import { getBalances, getProduct } from "@/lib/queries";

export const metadata: Metadata = { title: "ปรับยอด" };

export default async function AdjustPage({
  params,
}: PageProps<"/products/[id]/adjust">) {
  await requireUser({ admin: true });
  const { id } = await params;
  const product = isUuid(id) ? await getProduct(id) : null;
  if (!product) notFound();
  return (
    <>
      <PageHeader
        title="ปรับยอด"
        description="ใช้เมื่อนับของจริงแล้วไม่ตรงกับในระบบ เช่น ของหาย แตก หรือบันทึกผิด"
        backHref={`/products/${id}`}
        backLabel={product.name}
      />
      <AdjustForm product={product} balances={await getBalances(id)} />
    </>
  );
}
