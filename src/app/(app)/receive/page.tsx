import type { Metadata } from "next";

import { MoveForm } from "@/components/move-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/params";
import { listCategories, pickById } from "@/lib/queries";

export const metadata: Metadata = { title: "รับเข้า" };

export default async function ReceivePage({
  searchParams,
}: PageProps<"/receive">) {
  await requireUser();
  const { product } = await searchParams;
  return (
    <>
      <PageHeader
        title="รับเข้า"
        description="เลือกสินค้า ใส่จำนวน แล้วกดบันทึก"
      />
      <MoveForm
        kind="in"
        categories={await listCategories()}
        first={isUuid(product) ? await pickById(product) : null}
      />
    </>
  );
}
