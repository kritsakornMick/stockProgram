import { ClipboardCheckIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  isValidRange,
  loadStockReportFilters,
  StockReportFilterForm,
} from "@/features/stock/components/stock-report-filters";
import { createGuardedClient } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { resolvePreset } from "@/lib/report-dates";
import type { RawParams } from "@/lib/search-params";
import type { Database } from "@/types/database";

export const metadata: Metadata = {
  title: "ผลต่างจากการนับสต็อก · Pinnacle Express",
};

type Row =
  Database["public"]["Functions"]["report_count_accuracy"]["Returns"][number];

function percent(value: number | null): string {
  return value === null ? "-" : `${Number(value).toLocaleString("th-TH")}%`;
}

const COLUMNS: Column<Row>[] = [
  {
    key: "no",
    header: "เลขที่ใบนับ",
    cell: (row) =>
      row.row_kind === "total" ? (
        <strong>รวมทั้งหมด</strong>
      ) : (
        <Link
          href={`/counts/${row.count_id}`}
          className="font-mono font-semibold text-info hover:underline"
        >
          {row.count_no}
        </Link>
      ),
  },
  {
    key: "warehouse",
    header: "คลัง",
    cell: (row) => row.warehouse_code ?? "",
    mono: true,
  },
  {
    key: "approved",
    header: "อนุมัติเมื่อ",
    cell: (row) => (row.approved_at ? formatDateTime(row.approved_at) : ""),
  },
  {
    key: "lines",
    header: "รายการที่นับ",
    cell: (row) => Number(row.lines).toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "zero",
    header: "ตรงกับระบบ",
    cell: (row) => Number(row.zero_variance_lines).toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "accuracy",
    header: "ความแม่นยำ",
    cell: (row) => (
      <span
        className="font-bold"
        data-testid={row.row_kind === "total" ? "accuracy-total" : undefined}
      >
        {percent(row.accuracy_pct)}
      </span>
    ),
    align: "right",
  },
  {
    key: "over",
    header: "นับได้เกิน (ชิ้น)",
    cell: (row) => `+${Number(row.units_over).toLocaleString("th-TH")}`,
    align: "right",
  },
  {
    key: "short",
    header: "นับได้ขาด (ชิ้น)",
    cell: (row) => `−${Number(row.units_short).toLocaleString("th-TH")}`,
    align: "right",
  },
];

async function Report({ params }: { params: RawParams }) {
  await connection();
  const filters = await loadStockReportFilters(params, {
    range: resolvePreset("this-month"),
    withCustomer: false,
  });
  const controls = (
    <StockReportFilterForm
      action="/reports/count-variance"
      filters={filters}
      showRange
      showCustomer={false}
    />
  );
  if (!isValidRange(filters.from, filters.to)) {
    return (
      <>
        {controls}
        <EmptyState
          icon={ClipboardCheckIcon}
          title="เลือกช่วงวันที่ให้ถูกต้อง (ไม่เกิน 366 วัน)"
        />
      </>
    );
  }
  const supabase = await createGuardedClient(["admin"]);
  const { data, error } = await supabase.rpc("report_count_accuracy", {
    p_from: filters.from,
    p_to: filters.to,
    p_warehouse_id: filters.warehouseId || undefined,
  });
  if (error) {
    logger.error("reports.count_accuracy_failed", error);
    return (
      <>
        {controls}
        <EmptyState
          icon={ClipboardCheckIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }
  const counts = data.filter((row) => row.row_kind === "count");
  return (
    <>
      {controls}
      {counts.length === 0 ? (
        <EmptyState
          icon={ClipboardCheckIcon}
          title="ไม่มีใบนับที่อนุมัติในช่วงวันที่นี้"
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex justify-end">
            <ExportButton
              href={`/api/reports/count-accuracy?${filters.query}`}
            />
          </div>
          <DataTable
            caption="ความแม่นยำของสต็อกจากการนับ"
            columns={COLUMNS}
            rows={data}
            getRowKey={(row) => row.count_id ?? "total"}
          />
          <p className="text-sm text-muted-foreground">
            ความแม่นยำ = จำนวนรายการที่นับได้ตรงกับระบบ ÷
            จำนวนรายการที่นับทั้งหมด
          </p>
        </div>
      )}
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/count-variance">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function CountVarianceReportPage(
  props: PageProps<"/reports/count-variance">,
) {
  return (
    <>
      <PageHeader
        title="ผลต่างจากการนับสต็อก"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
