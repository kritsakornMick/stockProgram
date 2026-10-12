import { HourglassIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import {
  loadStockReportFilters,
  StockReportFilterForm,
} from "@/features/stock/components/stock-report-filters";
import { createGuardedClient } from "@/lib/auth";
import { formatDateCe } from "@/lib/dates";
import { logger } from "@/lib/logger";
import type { RawParams } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import type { Database } from "@/types/database";

export const metadata: Metadata = {
  title: "สินค้าค้างสต็อก · Pinnacle Express",
};

type AgingRow =
  Database["public"]["Functions"]["report_aging"]["Returns"][number];

const MAX_ROWS = 500;

const BUCKETS = [
  { key: "0-30", label: "0–30 วัน", bar: "bg-success" },
  { key: "31-60", label: "31–60 วัน", bar: "bg-info" },
  { key: "61-90", label: "61–90 วัน", bar: "bg-warning" },
  { key: "90+", label: "เกิน 90 วัน", bar: "bg-danger" },
] as const;

const COLUMNS: Column<AgingRow>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (row) => row.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (row) => row.product_name },
  {
    key: "customer",
    header: "เจ้าของ",
    cell: (row) => row.customer_code,
    mono: true,
  },
  {
    key: "location",
    header: "ตำแหน่ง",
    cell: (row) => `${row.warehouse_code} / ${row.location_code}`,
    mono: true,
  },
  {
    key: "qty",
    header: "คงเหลือ (ชิ้น)",
    cell: (row) => Number(row.on_hand).toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "in",
    header: "รับเข้าล่าสุด",
    cell: (row) => formatDateCe(row.last_inbound_date),
    align: "right",
  },
  {
    key: "out",
    header: "ส่งออกล่าสุด",
    cell: (row) => formatDateCe(row.last_outbound_date),
    align: "right",
  },
  {
    key: "days",
    header: "ไม่เคลื่อนไหว (วัน)",
    cell: (row) => (
      <span data-testid={`aging-days-${row.sku}`}>
        {(row.days_since_movement ?? 0).toLocaleString("th-TH")}
      </span>
    ),
    align: "right",
  },
  {
    key: "bucket",
    header: "ช่วง",
    cell: (row) =>
      BUCKETS.find((bucket) => bucket.key === row.bucket)?.label ?? row.bucket,
  },
];

async function Report({ params }: { params: RawParams }) {
  await connection();
  const filters = await loadStockReportFilters(params);
  const supabase = await createGuardedClient(["admin", "staff"]);
  const args = {
    p_warehouse_id: filters.warehouseId || undefined,
    p_customer_id: filters.customerId || undefined,
  };
  const [rows, summary] = await Promise.all([
    supabase.rpc("report_aging", args),
    supabase.rpc("report_aging_summary", args),
  ]);
  const controls = (
    <StockReportFilterForm action="/reports/aging" filters={filters} />
  );
  if (rows.error || summary.error) {
    logger.error("reports.aging_failed", rows.error ?? summary.error);
    return (
      <>
        {controls}
        <EmptyState
          icon={HourglassIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }
  const maxUnits = Math.max(1, ...summary.data.map((b) => Number(b.units)));

  return (
    <>
      {controls}
      <div className="flex flex-col gap-5">
        <section
          className="grid gap-3 md:grid-cols-4"
          aria-label="สรุปตามช่วงอายุสต็อก"
          data-testid="aging-summary"
        >
          {BUCKETS.map((bucket) => {
            const row = summary.data.find((item) => item.bucket === bucket.key);
            const units = Number(row?.units ?? 0);
            return (
              <div
                key={bucket.key}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
                data-testid={`aging-bucket-${bucket.key}`}
              >
                <p className="text-[13px] font-medium text-muted-foreground">
                  {bucket.label}
                </p>
                <p className="text-2xl font-bold tabular-nums">
                  {units.toLocaleString("th-TH")}{" "}
                  <span className="text-base font-medium">ชิ้น</span>
                </p>
                <p className="text-base text-muted-foreground">
                  {Number(row?.skus ?? 0).toLocaleString("th-TH")} สินค้า ·{" "}
                  {Number(row?.places ?? 0).toLocaleString("th-TH")} ตำแหน่ง
                </p>
                <div
                  className="h-3 w-full overflow-hidden rounded-sm border border-border bg-muted"
                  role="img"
                  aria-label={`${bucket.label} ${units.toLocaleString("th-TH")} ชิ้น`}
                >
                  <div
                    className={cn("h-full", bucket.bar)}
                    style={{
                      width: `${Math.round((units * 100) / maxUnits)}%`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            นับจากวันที่รับเข้าหรือส่งออกล่าสุดของสินค้านั้นในคลัง
            (การย้ายตำแหน่ง การปรับยอด และการนับไม่นับเป็นการเคลื่อนไหว)
          </p>
          <ExportButton href={`/api/reports/aging?${filters.query}`} />
        </div>

        {rows.data.length === 0 ? (
          <EmptyState
            icon={HourglassIcon}
            title="ไม่มีสต็อกคงเหลือตามเงื่อนไขนี้"
          />
        ) : (
          <>
            <DataTable
              caption="สินค้าค้างสต็อก"
              columns={COLUMNS}
              rows={rows.data.slice(0, MAX_ROWS)}
              getRowKey={(row) => `${row.product_id}-${row.location_id}`}
            />
            {rows.data.length > MAX_ROWS ? (
              <p className="text-sm text-muted-foreground">
                แสดง {MAX_ROWS.toLocaleString("th-TH")} แถวแรกจาก{" "}
                {rows.data.length.toLocaleString("th-TH")} แถว (เก่าสุดก่อน)
                ส่งออก Excel เพื่อดูทั้งหมด
              </p>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/aging">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function AgingReportPage(props: PageProps<"/reports/aging">) {
  return (
    <>
      <PageHeader
        title="สินค้าค้างสต็อก (Aging)"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
