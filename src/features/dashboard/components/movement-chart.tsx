"use client";

import { BarChart3Icon } from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { EmptyState } from "@/components/empty-state";
import type { DailyPoint } from "@/features/dashboard/types";
import { formatAmount } from "@/lib/money";

const tickFormat = new Intl.DateTimeFormat("th-TH-u-ca-gregory", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

function tick(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : tickFormat.format(date);
}

// EA in against EA out for the last 30 days, and the sales (THB) as a line on the right axis
// (docs/phase-3b F2): three series, Thai date ticks, labelled axes, an always visible legend, no
// pie and no 3D. Colours are the DESIGN tokens: in = success, out = danger, sales = bronze accent.
// The sales line is drawn only when there are sales in the period.
export function MovementChart({ data }: { data: DailyPoint[] }) {
  const total = data.reduce(
    (sum, point) => sum + point.qtyIn + point.qtyOut,
    0,
  );
  const hasSales = data.some((point) => point.revenueThb !== 0);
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
      aria-label={`กราฟรับเข้าเทียบส่งออกรายวัน 30 วันที่ผ่านมา รับเข้ารวม ${totalIn.toLocaleString("th-TH")} ชิ้น ส่งออกรวม ${totalOut.toLocaleString("th-TH")} ชิ้น${hasSales ? " และเส้นยอดขาย" : ""}`}
      data-testid="movement-chart"
      className="h-64 w-full"
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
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
            yAxisId="ea"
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
          {hasSales ? (
            <YAxis
              yAxisId="thb"
              orientation="right"
              tick={{ fill: "var(--muted-foreground)", fontSize: 13 }}
              tickFormatter={(value: number) => value.toLocaleString("th-TH")}
              width={72}
              label={{
                value: "ยอดขาย (บาท)",
                angle: 90,
                position: "insideRight",
                fill: "var(--muted-foreground)",
                fontSize: 13,
              }}
            />
          ) : null}
          <Tooltip
            labelFormatter={(label) => tick(String(label))}
            formatter={(value, name) =>
              name === "ยอดขาย (บาท)"
                ? formatAmount(Number(value))
                : Number(value).toLocaleString("th-TH")
            }
            cursor={{ fill: "var(--muted)" }}
          />
          <Legend verticalAlign="top" height={32} iconType="square" />
          <Bar
            yAxisId="ea"
            dataKey="qtyIn"
            name="รับเข้า"
            fill="var(--success)"
            isAnimationActive={false}
          />
          <Bar
            yAxisId="ea"
            dataKey="qtyOut"
            name="ส่งออก"
            fill="var(--danger)"
            isAnimationActive={false}
          />
          {hasSales ? (
            <Line
              yAxisId="thb"
              type="monotone"
              dataKey="revenueThb"
              name="ยอดขาย (บาท)"
              stroke="var(--bronze)"
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
