import { BarChart3Icon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { CategoryChips } from "@/components/category-chips";
import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { Pieces } from "@/components/pieces";
import { ReportFilter } from "@/components/report-filter";
import { requireUser } from "@/lib/auth";
import { hrefWith, numberParam, rangeParams } from "@/lib/params";
import { listCategories, periodSummary, type SummaryRow } from "@/lib/queries";

export const metadata: Metadata = { title: "รายงานสรุป" };

const pieces = (value: number) => value.toLocaleString("th-TH");

const COLUMNS: Column<SummaryRow>[] = [
  {
    key: "product",
    header: "สินค้า",
    cell: (row) => (
      <Link href={`/products/${row.id}`} className="block hover:underline">
        <span className="block font-semibold">{row.name}</span>
        <span className="font-mono text-[13px] text-muted-foreground">
          {row.code}
        </span>
      </Link>
    ),
  },
  {
    key: "opening",
    header: "ยกมา",
    align: "right",
    cell: (row) => pieces(row.opening),
  },
  {
    key: "received",
    header: "รับเข้า",
    align: "right",
    cell: (row) => pieces(row.received),
  },
  {
    key: "issued",
    header: "เบิกออก",
    align: "right",
    cell: (row) => pieces(row.issued),
  },
  {
    key: "adjusted",
    header: "ปรับยอด",
    align: "right",
    cell: (row) => pieces(row.adjusted),
  },
  {
    key: "closing",
    header: "คงเหลือ",
    align: "right",
    cell: (row) => <Pieces qty={row.closing} sizes={row} />,
  },
];

export default async function ReportPage({
  searchParams,
}: PageProps<"/report">) {
  await requireUser();
  const raw = await searchParams;
  const range = rangeParams(raw);
  const category = numberParam(raw.category, 1, 1000);
  const [categories, rows] = await Promise.all([
    listCategories(),
    periodSummary({ ...range, categoryId: category }),
  ]);
  return (
    <>
      <PageHeader
        title="รายงานสรุป"
        description="ยอดยกมา รับเข้า เบิกออก และคงเหลือของแต่ละสินค้า (หน่วยเป็นชิ้น)"
        actions={
          <ExportButton
            href={hrefWith("/api/export/report", { ...range, category })}
          />
        }
      />
      <CategoryChips
        path="/report"
        params={range}
        categories={categories}
        current={category}
      />
      <ReportFilter path="/report" params={{ category }} {...range}>
        {category ? (
          <input type="hidden" name="category" value={category} />
        ) : null}
      </ReportFilter>
      {rows.length === 0 ? (
        <EmptyState icon={BarChart3Icon} title="ยังไม่มีสินค้าในหัวข้อนี้" />
      ) : (
        <DataTable
          caption="สรุปสต็อกตามช่วงวันที่"
          columns={COLUMNS}
          rows={rows}
          getRowKey={(row) => row.id}
        />
      )}
    </>
  );
}
