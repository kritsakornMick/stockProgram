import { PackageIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { ExportButton } from "@/components/export-button";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { loadOrderReportFilters } from "@/features/orders/components/order-report-filters";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import type { RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "รายงานออเดอร์ · Pinnacle Express",
};

const STATUSES = [
  ["pending", "รอดำเนินการ"],
  ["picking", "กำลังหยิบ"],
  ["packed", "แพ็กแล้ว"],
  ["shipped", "ส่งแล้ว"],
  ["cancelled", "ยกเลิก"],
] as const;

async function Report({ params }: { params: RawParams }) {
  await connection();
  const filters = await loadOrderReportFilters(params, "/reports/orders");
  if (!filters.valid) {
    return (
      <>
        {filters.controls}
        <EmptyState
          icon={PackageIcon}
          title="เลือกช่วงวันที่ให้ถูกต้อง (ไม่เกิน 366 วัน)"
        />
      </>
    );
  }
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase.rpc("report_orders_summary", {
    p_from: filters.from,
    p_to: filters.to,
    p_customer_id: filters.customerId || undefined,
  });
  if (error) {
    logger.error("reports.orders_failed", error);
    return (
      <>
        {filters.controls}
        <EmptyState
          icon={PackageIcon}
          title="โหลดรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
        />
      </>
    );
  }

  // One row per day, one column per status.
  const days = new Map<
    string,
    { counts: Record<string, number>; units: number; shipped: number }
  >();
  for (const row of data) {
    const entry = days.get(row.day) ?? {
      counts: {},
      units: 0,
      shipped: 0,
    };
    entry.counts[row.status] = Number(row.orders);
    entry.units += Number(row.units_ordered);
    entry.shipped += Number(row.units_shipped);
    days.set(row.day, entry);
  }
  const rows = [...days.entries()].sort(([a], [b]) => b.localeCompare(a));
  const total = (status: string) =>
    rows.reduce((sum, [, entry]) => sum + (entry.counts[status] ?? 0), 0);

  return (
    <>
      {filters.controls}
      {rows.length === 0 ? (
        <EmptyState icon={PackageIcon} title="ไม่มีออเดอร์ในช่วงวันที่นี้" />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex justify-end">
            <ExportButton href={`/api/reports/orders?${filters.query}`} />
          </div>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[44rem] text-left text-[14px]"
              data-testid="orders-report"
            >
              <caption className="sr-only">ออเดอร์ตามวันและสถานะ</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    วันที่สร้าง
                  </th>
                  {STATUSES.map(([key, label]) => (
                    <th
                      key={key}
                      scope="col"
                      className="px-3 py-2.5 text-right"
                    >
                      {label}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2.5 text-right">
                    สั่ง (ชิ้น)
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    ส่งแล้ว (ชิ้น)
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([day, entry]) => (
                  <tr key={day} className="border-t border-border">
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                      {day}
                    </td>
                    {STATUSES.map(([key]) => (
                      <td
                        key={key}
                        className="px-3 py-2.5 text-right tabular-nums"
                      >
                        {(entry.counts[key] ?? 0).toLocaleString("th-TH")}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {entry.units.toLocaleString("th-TH")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {entry.shipped.toLocaleString("th-TH")}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-border bg-muted font-semibold">
                  <td className="px-3 py-2.5">รวม</td>
                  {STATUSES.map(([key]) => (
                    <td
                      key={key}
                      className="px-3 py-2.5 text-right tabular-nums"
                    >
                      {total(key).toLocaleString("th-TH")}
                    </td>
                  ))}
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {rows
                      .reduce((sum, [, entry]) => sum + entry.units, 0)
                      .toLocaleString("th-TH")}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {rows
                      .reduce((sum, [, entry]) => sum + entry.shipped, 0)
                      .toLocaleString("th-TH")}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

async function ReportFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/reports/orders">["searchParams"];
}) {
  return <Report params={await searchParams} />;
}

export default function OrdersReportPage(props: PageProps<"/reports/orders">) {
  return (
    <>
      <PageHeader
        title="รายงานออเดอร์"
        backHref="/reports"
        backLabel="รายงาน"
      />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ReportFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
