import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { KindBadge } from "@/components/badge";
import { DataTable, type Column } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Pieces } from "@/components/pieces";
import { PrintButton } from "@/components/print-button";
import { requireUser } from "@/lib/auth";
import { formatDateCe, formatDateTime } from "@/lib/dates";
import { documentMovements, type MovementRow } from "@/lib/queries";

export const metadata: Metadata = { title: "รายละเอียดรายการ" };

const COLUMNS: Column<MovementRow>[] = [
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
  { key: "category", header: "หัวข้อ", cell: (row) => row.categoryName },
  {
    key: "expiry",
    header: "วันหมดอายุ",
    cell: (row) => formatDateCe(row.expiry),
  },
  {
    key: "qty",
    header: "จำนวน",
    align: "right",
    cell: (row) => <Pieces qty={row.qty} sizes={row} signed />,
  },
];

export default async function DocumentPage({
  params,
}: PageProps<"/history/[docNo]">) {
  await requireUser();
  const { docNo } = await params;
  const rows = /^(IN|OUT|ADJ)-\d{8}-\d{3,}$/.test(docNo)
    ? await documentMovements(docNo)
    : [];
  const first = rows[0];
  if (!first) notFound();
  const details = [
    ["วันที่", formatDateTime(first.at)],
    ["ผู้ทำรายการ", first.by],
    [first.kind === "in" ? "รับจาก" : "เบิกให้ / ใช้ทำอะไร", first.party],
    [first.kind === "adjust" ? "เหตุผล" : "หมายเหตุ", first.note],
  ].filter((item): item is [string, string] => Boolean(item[1]));
  return (
    <>
      <PageHeader
        title={first.docNo}
        backHref="/history"
        backLabel="ประวัติ"
        actions={<PrintButton />}
      />
      <dl className="mb-4 grid gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-[13px] text-muted-foreground">ประเภท</dt>
          <dd>
            <KindBadge kind={first.kind} />
          </dd>
        </div>
        {details.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd className="font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <DataTable
        caption="สินค้าในรายการนี้"
        columns={COLUMNS}
        rows={rows}
        getRowKey={(row) => String(row.id)}
      />
    </>
  );
}
