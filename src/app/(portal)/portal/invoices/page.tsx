import { ReceiptTextIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { loadPortalInvoices } from "@/features/billing/queries";
import { PortalNav } from "@/features/portal/components/portal-nav";
import { periodLabel } from "@/lib/billing";
import { formatDate } from "@/lib/dates";
import { formatAmount } from "@/lib/money";

export const metadata: Metadata = {
  title: "ค่าบริการของฉัน · Pinnacle Express",
};

type Row = Awaited<ReturnType<typeof loadPortalInvoices>>["rows"][number];

const COLUMNS: Column<Row>[] = [
  {
    key: "no",
    header: "เลขที่ใบแจ้ง",
    cell: (row) => (
      <Link
        href={`/portal/invoices/${row.id}`}
        className="font-mono font-semibold text-info hover:underline"
      >
        {row.invoiceNo}
      </Link>
    ),
  },
  {
    key: "period",
    header: "ประจำเดือน",
    cell: (row) => periodLabel(row.periodMonth),
  },
  {
    key: "issued",
    header: "วันที่ออก",
    cell: (row) => formatDate(row.finalizedAt),
  },
  {
    key: "total",
    header: "ยอดรวม (บาท)",
    cell: (row) => formatAmount(row.total),
    align: "right",
  },
];

// The merchant's finalized invoices. Row-level security shows only the merchant's own finalized
// invoices: drafts and voided ones never reach the browser.
async function Invoices() {
  await connection();
  const { rows, failed } = await loadPortalInvoices();
  if (failed) {
    return (
      <EmptyState
        icon={ReceiptTextIcon}
        title="โหลดรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={ReceiptTextIcon}
        title="ยังไม่มีใบแจ้งค่าบริการ ใบแจ้งจะแสดงที่นี่เมื่อ Pinnacle Express ออกให้ในแต่ละเดือน"
      />
    );
  }
  return (
    <DataTable
      caption="ใบแจ้งค่าบริการของฉัน"
      columns={COLUMNS}
      rows={rows}
      getRowKey={(row) => row.id}
    />
  );
}

export default function PortalInvoicesPage() {
  return (
    <>
      <PageHeader title="ค่าบริการของฉัน" />
      <PortalNav active="invoices" />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Invoices />
      </Suspense>
    </>
  );
}
