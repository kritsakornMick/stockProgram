import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { MoveFlow } from "@/features/stock/components/move-flow";
import { textParam } from "@/lib/search-params";

export const metadata: Metadata = { title: "ย้ายสินค้า · Pinnacle Express" };

export default async function MovePage(props: PageProps<"/scan/move">) {
  const product = textParam((await props.searchParams).product);
  return (
    <>
      <PageHeader
        title="ย้ายสินค้า"
        description="สแกนต้นทาง → สแกนสินค้าและเลือกล็อต → ใส่จำนวน → สแกนปลายทาง → ยืนยัน"
      />
      <div className="max-w-2xl">
        <MoveFlow initialProduct={product || undefined} />
      </div>
    </>
  );
}
