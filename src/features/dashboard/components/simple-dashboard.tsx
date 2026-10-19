"use client";

import { AlertTriangleIcon } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { LiveKpiCard } from "@/components/live-kpi-card";
import { LiveStatus } from "@/components/live-status";
import { StockMovementChart } from "@/features/dashboard/components/stock-movement-chart";
import { StockStatusDonut } from "@/features/dashboard/components/stock-status-donut";
import { loadSimpleDashboardAction } from "@/features/dashboard/simple-actions";
import type { SimpleDashboardData } from "@/features/dashboard/simple-types";
import type { RecentDocument } from "@/features/dashboard/types";
import { formatNumber } from "@/lib/dates";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { cn } from "@/lib/utils";

const timeFormat = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const dayFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
});

function when(iso: string, today: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Bangkok",
  }).format(date);
  return day === today
    ? timeFormat.format(date)
    : `${dayFormat.format(date)} ${timeFormat.format(date)}`;
}

const KIND_LABELS: Record<RecentDocument["kind"], string> = {
  receipt: "รับเข้า",
  issue: "ส่งของออก",
  order: "ออเดอร์",
  return: "รับคืน",
  transfer: "ย้ายตำแหน่ง",
  adjustment: "ปรับยอด",
};

function documentHref(doc: RecentDocument): string | null {
  if (doc.kind === "receipt") return `/receiving/${doc.id}`;
  if (doc.kind === "issue") return `/shipments/${doc.id}`;
  return null;
}

const RECENT_SHOWN = 8;

// The simple dashboard (docs/DESIGN.md v2.5): the stock on hand, the shipments waiting to go out,
// the shipments sent today, two charts (stock in/out of the last 7 days, products by stock status)
// and a short list of recent documents. One server action refreshes the
// whole screen whenever stock levels, receipts or issues change (and every 60 s as a safety net).
// The numbers are never calculated in the browser.
export function SimpleDashboard({
  initialData,
}: {
  initialData: SimpleDashboardData;
}) {
  const live = useLiveQuery<SimpleDashboardData>({
    key: "dashboard:simple",
    fetcher: () => loadSimpleDashboardAction(),
    initialData,
    subscriptions: [
      { table: "stock_levels" },
      { table: "inbound_receipts" },
      { table: "outbound_issues" },
    ],
    pollMs: 60_000,
  });
  const data = live.data;

  return (
    <div className="flex flex-col gap-4" data-testid="dashboard">
      <LiveStatus
        status={live.status}
        lastUpdatedAt={live.lastUpdatedAt}
        failed={live.failed}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:gap-4">
        <LiveKpiCard
          testId="kpi-units"
          label="สินค้าในคลัง (ชิ้น)"
          value={formatNumber(data.totalUnitsEa)}
          hint={`${formatNumber(data.skusWithStock)} รหัสสินค้า`}
          href="/stock"
        />
        <LiveKpiCard
          testId="kpi-pending-shipments"
          label="รอส่ง"
          value={formatNumber(data.pendingShipments)}
          hint={
            data.pendingShipments === 0
              ? "ไม่มีรายการค้าง"
              : "รายการที่ยังไม่ใส่เลขพัสดุ"
          }
          href="/shipments?status=pending"
        />
        <LiveKpiCard
          testId="kpi-shipped-today"
          label="ส่งแล้ววันนี้"
          value={formatNumber(data.shippedToday)}
          hint="รายการ"
          href="/shipments?status=shipped"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section
          className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
          data-testid="section-movements"
        >
          <h2 className="text-xl font-semibold">การเคลื่อนไหวสต็อก</h2>
          <StockMovementChart data={data.movements} />
        </section>
        <section
          className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
          data-testid="section-status"
        >
          <h2 className="text-xl font-semibold">สัดส่วนสถานะสินค้า</h2>
          <StockStatusDonut status={data.stockStatus} />
        </section>
      </div>

      <section
        className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
        data-testid="section-recent"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">ความเคลื่อนไหวล่าสุด</h2>
          <Link
            href="/reports/movements"
            className="min-h-11 content-center text-base font-medium text-info hover:underline"
          >
            ดูทั้งหมด
          </Link>
        </div>
        {data.recent.length === 0 ? (
          <EmptyState icon={AlertTriangleIcon} title="ยังไม่มีความเคลื่อนไหว" />
        ) : (
          <ul className="flex flex-col" data-testid="recent-list">
            {data.recent.slice(0, RECENT_SHOWN).map((doc) => {
              const href = documentHref(doc);
              const sign = doc.qtyEa > 0 ? "+" : doc.qtyEa < 0 ? "−" : "";
              const row = (
                <>
                  <span className="w-14 shrink-0 text-[14px] text-muted-foreground tabular-nums">
                    {when(doc.createdAt, data.today)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-base">
                    {doc.docNo ? (
                      <span className="font-mono font-semibold">
                        {doc.docNo}
                      </span>
                    ) : null}
                    {doc.docNo ? " · " : ""}
                    {KIND_LABELS[doc.kind]} {formatNumber(doc.lineCount)} รายการ
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-base font-semibold tabular-nums",
                      doc.qtyEa > 0 && "text-success-soft-foreground",
                      doc.qtyEa < 0 && "text-danger-soft-foreground",
                    )}
                  >
                    {sign}
                    {formatNumber(Math.abs(doc.qtyEa))} ชิ้น
                  </span>
                </>
              );
              return (
                <li
                  key={`${doc.kind}-${doc.id}`}
                  className="border-t border-border first:border-t-0"
                  data-testid="recent-row"
                >
                  {href ? (
                    <Link
                      href={href}
                      className="flex min-h-12 items-center gap-3 px-1 py-2 hover:bg-muted"
                    >
                      {row}
                    </Link>
                  ) : (
                    <div className="flex min-h-12 items-center gap-3 px-1 py-2">
                      {row}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
