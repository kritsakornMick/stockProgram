import type { Metadata } from "next";

import { MoveForm } from "@/components/move-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/params";
import { listCategories, pickById } from "@/lib/queries";

export const metadata: Metadata = { title: "เบิกออก" };

export default async function TakeOutPage({
  searchParams,
}: PageProps<"/take-out">) {
  await requireUser();
  const { product } = await searchParams;
  return (
    <>
      <PageHeader
        title="เบิกออก"
        description="เลือกสินค้า ใส่จำนวน แล้วกดบันทึก"
      />
      <MoveForm
        kind="out"
        categories={await listCategories()}
        first={isUuid(product) ? await pickById(product) : null}
      />
    </>
  );
}
