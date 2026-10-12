import { CalendarClockIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  loadStockReportFilters,
  StockReportFilterForm,
} from "@/features/stock/components/stock-report-filters";
import { createGuardedClient } from "@/lib/auth";
import { formatBbd } from "@/lib/dates";
import { logger } from "@/lib/logger";
import type { RawParams } from "@/lib/search-params";
import type { Database } from "@/types/database";

export const metadata: Metadata = {
  title: "สินค้าใกล้หมดอายุ · Pinnacle Express",
};

type ExpiringRow =
  Database["public"]["Functions"]["report_expiring"]["Returns"][number];

const COLUMNS: Column<ExpiringRow>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (row) => row.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (row) => row.product_name },
  {
    key: "customer",
    header: "เจ้าของ",
    cell: (row) => row.customer_code,
    mono: true,
  },
  { key: "lot", header: "ล็อต", cell: (row) => row.lot_no, mono: true },
  {
    key: "bbd",
    header: "BBD",
    cell: (row) => formatBbd(row.expiry_date),
    align: "right",
  },
  {
    key: "left",
    header: "เหลืออีก (วัน)",
    cell: (row) => (
      <span data-testid={`expiring-days-${row.sku}-${row.lot_no}`}>
        {String(row.days_left)}
      </span>
    ),
    align: "right",
  },
  {
    key: "state",
    header: "สถานะ",
    cell: (row) => (
      <StatusBadge status={row.expired ? "expiry.expired" : "expiry.soon"} />
    ),
  },
  {
    key: "qty",
    header: "คงเหลือ (ชิ้น)",
    cell: (row) => Number(row.on_hand).toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "places",
    header: "จำนวนตำแหน่ง",
    cell: (row) => Number(row.location_count).toLocaleString("th-TH"),
    align: "right",
  },
];

const DEFAULT_DAYS = 30;

async function Report({ params }: { params: RawParams }) {
  await connection();
  const filters = await loadStockReportFilters(params, {
    defaultDays: DEFAULT_DAYS,
  });
  const days = filters.days ?? DEFAULT_DAYS;
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("report_expiring", {
    p_days: days,
    p_warehouse_id: filters.warehouseId || undefined,
    p_customer_id: filters.customerId || undefined,
  });
  const controls = (
    <StockReportFilterForm
      action="/reports/expiring"
      filters={filters}
      showDays
    />
  );
  if (error) {
    logger.error("reports.expiring_failed", error);
    return (
      <>
        {controls}
        <EmptyState
          icon={CalendarClockIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }
  const expired = data.filter((row) => row.expired).length;

  return (
    <>
      {controls}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-base" data-testid="expiring-summary">
            ล็อตที่หมดอายุภายใน {days.toLocaleString("th-TH")} วัน:{" "}
            <strong className="tabular-nums">
              {data.length.toLocaleString("th-TH")}
            </strong>{" "}
            ล็อต (หมดอายุแล้ว{" "}
            <strong className="tabular-nums">
              {expired.toLocaleString("th-TH")}
            </strong>{" "}
            ล็อต)
          </p>
          <ExportButton href={`/api/reports/expiring?${filters.query}`} />
        </div>
        {data.length === 0 ? (
          <EmptyState
            icon={CalendarClockIcon}
            title="ไม่มีล็อตที่ใกล้หมดอายุตามเงื่อนไขนี้"
          />
        ) : (
          <DataTable
            caption="ล็อตที่ใกล้หมดอายุ"
            columns={COLUMNS}
            rows={data}
            getRowKey={(row) => row.lot_id}
          />
        )}
      </div>
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/expiring">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function ExpiringReportPage(
  props: PageProps<"/reports/expiring">,
) {
  return (
    <>
      <PageHeader
        title="สินค้าใกล้หมดอายุ"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
