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
import type { DailyPoint } from "@/features/dashboard/types";

const tickFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

function tick(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : tickFormat.format(date);
}

// EA in against EA out for the last 30 days (docs/phase-3 B3): two series, Thai date ticks,
// labelled axes, an always visible legend, no pie and no 3D. Colours are the DESIGN tokens:
// in = success, out = danger.
export function MovementChart({ data }: { data: DailyPoint[] }) {
  const total = data.reduce(
    (sum, point) => sum + point.qtyIn + point.qtyOut,
    0,
  );
  if (data.length === 0 || total === 0) {
    return (
      <EmptyState
        icon={BarChart3Icon}
        title="ยังไม่มีการรับหรือส่งสินค้าใน 30 วันที่ผ่านมา"
      />
    );
  }
  const totalIn = data.reduce((sum, point) => sum + point.qtyIn, 0);
  const totalOut = data.reduce((sum, point) => sum + point.qtyOut, 0);
  return (
    <div
      role="img"
      aria-label={`กราฟรับเข้าเทียบส่งออกรายวัน 30 วันที่ผ่านมา รับเข้ารวม ${totalIn.toLocaleString("th-TH")} ชิ้น ส่งออกรวม ${totalOut.toLocaleString("th-TH")} ชิ้น`}
      data-testid="movement-chart"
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
            label={{
              value: "วันที่",
              position: "insideBottom",
              offset: -12,
              fill: "var(--muted-foreground)",
              fontSize: 13,
            }}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: "var(--muted-foreground)", fontSize: 13 }}
            tickFormatter={(value: number) => value.toLocaleString("th-TH")}
            width={64}
            label={{
              value: "จำนวน (EA)",
              angle: -90,
              position: "insideLeft",
              fill: "var(--muted-foreground)",
              fontSize: 13,
            }}
          />
          <Tooltip
            labelFormatter={(label) => tick(String(label))}
            formatter={(value) => Number(value).toLocaleString("th-TH")}
            cursor={{ fill: "var(--muted)" }}
          />
          <Legend verticalAlign="top" height={32} iconType="square" />
          <Bar
            dataKey="qtyIn"
            name="รับเข้า"
            fill="var(--success)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="qtyOut"
            name="ส่งออก"
            fill="var(--danger)"
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
