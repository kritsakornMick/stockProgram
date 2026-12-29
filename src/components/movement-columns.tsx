import Link from "next/link";

import { KindBadge } from "@/components/badge";
import type { Column } from "@/components/data-table";
import { Pieces } from "@/components/pieces";
import { formatDateCe, formatDateTime } from "@/lib/dates";
import type { MovementRow } from "@/lib/queries";

export function movementColumns({
  product,
}: {
  // false on the page of one product, where every row is the same product.
  product: boolean;
}): Column<MovementRow>[] {
  const columns: Column<MovementRow>[] = [
    { key: "at", header: "เวลา", cell: (row) => formatDateTime(row.at) },
    {
      key: "document",
      header: "เลขที่",
      cell: (row) => (
        <Link
          href={`/history/${row.docNo}`}
          className="font-mono font-semibold text-primary hover:underline"
        >
          {row.docNo}
        </Link>
      ),
    },
    {
      key: "kind",
      header: "ประเภท",
      cell: (row) => <KindBadge kind={row.kind} />,
    },
    {
      key: "product",
      header: "สินค้า",
      cell: (row) => (
        <Link
          href={`/products/${row.productId}`}
          className="block hover:underline"
        >
          <span className="block font-semibold">{row.name}</span>
          <span className="font-mono text-[13px] text-muted-foreground">
            {row.code}
          </span>
        </Link>
      ),
    },
    {
      key: "qty",
      header: "จำนวน",
      align: "right",
      cell: (row) => <Pieces qty={row.qty} sizes={row} signed />,
    },
    {
      key: "balance",
      header: "คงเหลือหลังรายการ",
      align: "right",
      cell: (row) => `${row.balanceAfter.toLocaleString("th-TH")} ชิ้น`,
    },
    {
      key: "expiry",
      header: "วันหมดอายุ",
      cell: (row) => formatDateCe(row.expiry),
    },
    {
      key: "party",
      header: "รับจาก / เบิกให้",
      cell: (row) => row.party ?? row.note ?? "-",
    },
    { key: "by", header: "ผู้ทำรายการ", cell: (row) => row.by },
  ];
  return product
    ? columns
    : columns.filter((column) => column.key !== "product");
}
