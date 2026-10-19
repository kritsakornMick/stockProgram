"use client";

import { BarChart3Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { EmptyState } from "@/components/empty-state";
import type { MovementDay } from "@/features/dashboard/simple-types";
import { formatNumber } from "@/lib/dates";

const tickFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

// "2026-10-13" -> "13 ต.ค." (a plain calendar date, so it is formatted in UTC and never shifts).
export function movementTick(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : tickFormat.format(date);
}

// Below this chart width seven "13 ต.ค." labels touch each other, so the day and the month go on
// two lines.
const COMPACT_BELOW_PX = 460;

function DateTick({
  x,
  y,
  payload,
  compact,
}: {
  x?: number;
  y?: number;
  payload?: { value: string };
  compact: boolean;
}) {
  const label = movementTick(payload?.value ?? "");
  const [dayPart, ...rest] = label.split(" ");
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      fill="var(--muted-foreground)"
      fontSize={13}
    >
      {compact && rest.length > 0 ? (
        <>
          <tspan x={x} dy="1em">
            {dayPart}
          </tspan>
          <tspan x={x} dy="1.2em">
            {rest.join(" ")}
          </tspan>
        </>
      ) : (
        <tspan x={x} dy="1em">
          {label}
        </tspan>
      )}
    </text>
  );
}

const IN_NAME = "รับเข้า (ชิ้น)";
const OUT_NAME = "ส่งออก (ชิ้น)";

export function movementSummary(data: readonly MovementDay[]): string {
  const totalIn = data.reduce((sum, point) => sum + point.qtyIn, 0);
  const totalOut = data.reduce((sum, point) => sum + point.qtyOut, 0);
  const perDay = data
    .map(
      (point) =>
        `${movementTick(point.day)} รับเข้า ${formatNumber(point.qtyIn)} ส่งออก ${formatNumber(point.qtyOut)}`,
    )
    .join(", ");
  return `กราฟแท่งการเคลื่อนไหวสต็อก ${data.length} วันที่ผ่านมา รับเข้ารวม ${formatNumber(totalIn)} ชิ้น ส่งออกรวม ${formatNumber(totalOut)} ชิ้น รายวัน: ${perDay}`;
}

// Stock in against stock out for the last 7 Bangkok days, in pieces (no money). Two bars per day
// with the value on top, Thai date ticks and an always visible legend. Colours are the design
// tokens: in = success, out = danger. The numbers come from the server; the only sums made here
// are the totals read out by the screen reader.
export function StockMovementChart({ data }: { data: MovementDay[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setCompact(entry.contentRect.width < COMPACT_BELOW_PX);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [data.length]);
  const total = data.reduce(
    (sum, point) => sum + point.qtyIn + point.qtyOut,
    0,
  );
  if (data.length === 0 || total === 0) {
    return (
      <EmptyState
        icon={BarChart3Icon}
        title="ยังไม่มีการรับหรือส่งสินค้าใน 7 วันที่ผ่านมา"
        className="border-0 py-8"
      />
    );
  }
  return (
    <div
      ref={box}
      role="img"
      aria-label={movementSummary(data)}
      data-testid="chart-movements"
      className="h-72 w-full"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 8, right: 4, bottom: 4, left: 4 }}
          barCategoryGap="12%"
          barGap={4}
        >
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="day"
            tickFormatter={movementTick}
            interval={0}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            height={compact ? 44 : 28}
            tick={<DateTick compact={compact} />}
          />
          <YAxis hide allowDecimals={false} domain={[0, "dataMax"]} />
          <Tooltip
            labelFormatter={(label) => movementTick(String(label))}
            formatter={(value) => formatNumber(Number(value))}
            cursor={{ fill: "var(--muted)" }}
          />
          <Legend
            verticalAlign="top"
            height={32}
            iconType="square"
            wrapperStyle={{ color: "var(--foreground)", fontSize: 14 }}
          />
          <Bar
            dataKey="qtyIn"
            name={IN_NAME}
            fill="var(--success)"
            isAnimationActive={false}
          >
            <LabelList
              dataKey="qtyIn"
              position="top"
              fill="var(--foreground)"
              fontSize={13}
              formatter={(value) => formatNumber(Number(value))}
            />
          </Bar>
          <Bar
            dataKey="qtyOut"
            name={OUT_NAME}
            fill="var(--danger)"
            isAnimationActive={false}
          >
            <LabelList
              dataKey="qtyOut"
              position="top"
              fill="var(--foreground)"
              fontSize={13}
              formatter={(value) => formatNumber(Number(value))}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
