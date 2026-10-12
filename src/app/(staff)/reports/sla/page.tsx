import { TimerIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { loadOrderReportFilters } from "@/features/orders/components/order-report-filters";
import { SlaChart } from "@/features/orders/components/sla-chart";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import type { RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "รายงานการส่งทันเวลา (SLA) · Pinnacle Express",
};

function Total({
  label,
  id,
  text,
}: {
  label: string;
  id: string;
  text: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-bold tabular-nums" data-testid={id}>
        {text}
      </dd>
    </div>
  );
}

const hours = (value: number | null) =>
  value === null ? "-" : `${Number(value).toLocaleString("th-TH")} ชม.`;

async function Report({ params }: { params: RawParams }) {
  await connection();
  const filters = await loadOrderReportFilters(params, "/reports/sla");
  if (!filters.valid) {
    return (
      <>
        {filters.controls}
        <EmptyState
          icon={TimerIcon}
          title="เลือกช่วงวันที่ให้ถูกต้อง (ไม่เกิน 366 วัน)"
        />
      </>
    );
  }
  const supabase = await createGuardedClient(["admin", "staff"]);
  const [summary, daily] = await Promise.all([
    supabase.rpc("report_sla", {
      p_from: filters.from,
      p_to: filters.to,
      p_customer_id: filters.customerId || undefined,
    }),
    supabase.rpc("report_sla_daily", {
      p_from: filters.from,
      p_to: filters.to,
      p_customer_id: filters.customerId || undefined,
    }),
  ]);
  if (summary.error || daily.error) {
    logger.error("reports.sla_failed", summary.error ?? daily.error);
    return (
      <>
        {filters.controls}
        <EmptyState
          icon={TimerIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }
  const row = summary.data[0];
  return (
    <>
      {filters.controls}
      <div className="flex flex-col gap-5">
        <dl
          className="grid grid-cols-2 gap-3 md:grid-cols-5"
          data-testid="sla-totals"
        >
          <Total
            label="ออเดอร์ที่ส่งแล้ว"
            id="sla-shipped"
            text={Number(row?.orders_shipped ?? 0).toLocaleString("th-TH")}
          />
          <Total
            label="ส่งทันเวลา"
            id="sla-on-time"
            text={
              row?.on_time_pct === null || row?.on_time_pct === undefined
                ? "-"
                : `${Number(row.on_time_pct).toLocaleString("th-TH")}% (${Number(row.on_time).toLocaleString("th-TH")})`
            }
          />
          <Total
            label="เฉลี่ยสร้าง ถึง ส่ง"
            id="sla-avg"
            text={hours(row?.avg_hours ?? null)}
          />
          <Total
            label="90% ส่งภายใน"
            id="sla-p90"
            text={hours(row?.p90_hours ?? null)}
          />
          <Total
            label="เกินกำหนดตอนนี้"
            id="sla-overdue"
            text={Number(row?.overdue_now ?? 0).toLocaleString("th-TH")}
          />
        </dl>
        <SlaChart
          data={daily.data.map((point) => ({
            day: point.day,
            shipped: Number(point.shipped),
            onTime: Number(point.on_time),
          }))}
        />
        <div className="flex justify-end">
          <ExportButton href={`/api/reports/sla?${filters.query}`} />
        </div>
      </div>
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/sla">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function SlaReportPage(props: PageProps<"/reports/sla">) {
  return (
    <>
      <PageHeader
        title="รายงานการส่งทันเวลา (SLA)"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
