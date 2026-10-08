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
import { formatAmount } from "@/lib/money";

export type SalesPoint = { day: string; revenue: number; cost: number };

const tickFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

function tick(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : tickFormat.format(date);
}

// Revenue against cost per day (docs/phase-3b E5): two series, Thai date ticks, an always visible
// legend. The values are drawn as they come from the database; nothing is calculated here.
export function SalesChart({ data }: { data: SalesPoint[] }) {
  const any = data.some((point) => point.revenue !== 0 || point.cost !== 0);
  if (data.length === 0 || !any) {
    return (
      <EmptyState icon={BarChart3Icon} title="ยังไม่มียอดขายในช่วงวันที่นี้" />
    );
  }
  return (
    <div
      role="img"
      aria-label="กราฟรายได้เทียบต้นทุนรายวัน"
      data-testid="sales-chart"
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
            tick={{ fill: "var(--muted-foreground)", fontSize: 13 }}
            tickFormatter={(value: number) => value.toLocaleString("th-TH")}
            width={72}
            label={{
              value: "บาท",
              angle: -90,
              position: "insideLeft",
              fill: "var(--muted-foreground)",
              fontSize: 13,
            }}
          />
          <Tooltip
            labelFormatter={(label) => tick(String(label))}
            formatter={(value) => formatAmount(Number(value))}
            cursor={{ fill: "var(--muted)" }}
          />
          <Legend verticalAlign="top" height={32} iconType="square" />
          <Bar
            dataKey="revenue"
            name="รายได้"
            fill="var(--success)"
            isAnimationActive={false}
          />
          <Bar
            dataKey="cost"
            name="ต้นทุน"
            fill="var(--charcoal)"
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
