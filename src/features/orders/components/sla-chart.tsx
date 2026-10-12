"use client";

import { BarChart3Icon } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { EmptyState } from "@/components/empty-state";

export type SlaPoint = { day: string; shipped: number; onTime: number };

const tickFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

function tick(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : tickFormat.format(date);
}

// Orders shipped against orders shipped on time, per day (DESIGN §6 charts: two series, Thai date
// ticks, an always visible legend). The numbers are drawn as the database returns them.
export function SlaChart({ data }: { data: SlaPoint[] }) {
  if (data.length === 0 || data.every((point) => point.shipped === 0)) {
    return (
      <EmptyState
        icon={BarChart3Icon}
        title="ยังไม่มีออเดอร์ที่ส่งในช่วงวันที่นี้"
      />
    );
  }
  return (
    <div
      role="img"
      aria-label="กราฟออเดอร์ที่ส่งและส่งทันเวลารายวัน"
      data-testid="sla-chart"
      className="h-72 w-full"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 8, right: 8, bottom: 20, left: 8 }}
        >
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="day"
            tickFormatter={tick}
            interval="preserveStartEnd"
            minTickGap={24}
            tick={{ fill: "var(--muted-foreground)", fontSize: 13 }}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 13 }}
            width={48}
          />
          <Tooltip
            labelFormatter={(label) => tick(String(label))}
            cursor={{ fill: "var(--muted)" }}
          />
          <Legend verticalAlign="top" height={32} iconType="square" />
          <Bar
            dataKey="shipped"
            name="ส่งแล้ว"
            fill="var(--charcoal)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="onTime"
            name="ส่งทันเวลา"
            fill="var(--success)"
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
