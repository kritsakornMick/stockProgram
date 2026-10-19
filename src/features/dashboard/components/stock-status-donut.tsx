"use client";

import { PackageIcon } from "lucide-react";
import { Pie, PieChart, ResponsiveContainer } from "recharts";

import { EmptyState } from "@/components/empty-state";
import { percentages } from "@/features/dashboard/simple-chart-data";
import type { StockStatusCounts } from "@/features/dashboard/simple-types";
import { formatNumber } from "@/lib/dates";

type Slice = {
  key: "normal" | "low" | "out";
  label: string;
  count: number;
  // A design token (CSS variable), never a hex value.
  color: string;
};

export function statusSlices(status: StockStatusCounts): Slice[] {
  return [
    {
      key: "normal",
      label: "ปกติ",
      count: status.normal,
      color: "var(--success)",
    },
    {
      key: "low",
      label: "ใกล้หมด",
      count: status.low,
      color: "var(--warning)",
    },
    {
      key: "out",
      label: "หมดสต็อก",
      count: status.out,
      color: "var(--danger)",
    },
  ];
}

export function statusSummary(status: StockStatusCounts): string {
  const slices = statusSlices(status);
  const shares = percentages(slices.map((slice) => slice.count));
  const parts = slices.map(
    (slice, index) =>
      `${slice.label} ${formatNumber(slice.count)} รายการ (${shares[index] ?? 0}%)`,
  );
  return `กราฟโดนัทสัดส่วนสถานะสินค้า สินค้าทั้งหมด ${formatNumber(status.total)} รายการ ${parts.join(", ")}`;
}

// The active products by stock status as a donut with the total in the middle and a legend with
// the count and the percent of each group. Every group has its Thai label and its numbers, so the
// colour is never the only signal. Colours are the design tokens: normal = success, low = warning,
// out = danger.
export function StockStatusDonut({ status }: { status: StockStatusCounts }) {
  if (status.total === 0) {
    return (
      <EmptyState
        icon={PackageIcon}
        title="ยังไม่มีสินค้าที่ใช้งานอยู่"
        className="border-0 py-8"
      />
    );
  }
  const slices = statusSlices(status);
  const shares = percentages(slices.map((slice) => slice.count));
  const data = slices
    .filter((slice) => slice.count > 0)
    .map((slice) => ({ ...slice, fill: slice.color }));
  return (
    <div className="@container w-full">
      <div
        role="img"
        aria-label={statusSummary(status)}
        data-testid="chart-status"
        className="flex flex-col items-center gap-4 @[420px]:flex-row @[420px]:justify-center @[420px]:gap-6"
      >
        <div className="relative size-48 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="count"
                nameKey="label"
                innerRadius="68%"
                outerRadius="100%"
                startAngle={90}
                endAngle={-270}
                stroke="var(--card)"
                strokeWidth={2}
                isAnimationActive={false}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
            <span className="text-[13px] text-muted-foreground">
              สินค้าทั้งหมด
            </span>
            <span
              className="text-[32px] font-bold tabular-nums"
              data-testid="status-total"
            >
              {formatNumber(status.total)}
            </span>
            <span className="text-[13px] text-muted-foreground">รายการ</span>
          </div>
        </div>
        <ul
          className="flex w-full max-w-xs min-w-0 flex-col gap-2"
          data-testid="status-legend"
        >
          {slices.map((slice, index) => (
            <li
              key={slice.key}
              className="flex items-center gap-2 text-base"
              data-testid={`status-${slice.key}`}
            >
              <span
                className="size-4 shrink-0 rounded-sm border border-foreground/40"
                style={{ backgroundColor: slice.color }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 whitespace-nowrap">
                {slice.label}
              </span>
              <span className="font-semibold whitespace-nowrap tabular-nums">
                {formatNumber(slice.count)} รายการ
              </span>
              <span className="w-11 text-right text-muted-foreground tabular-nums">
                {shares[index] ?? 0}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
