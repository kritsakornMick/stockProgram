"use client";

import {
  AlertTriangleIcon,
  ClipboardListIcon,
  PackageCheckIcon,
  TimerIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LiveKpiCard } from "@/components/live-kpi-card";
import { LiveStatus } from "@/components/live-status";
import { StatusBadge } from "@/components/status-badge";
import { loadDashboardAction } from "@/features/dashboard/actions";
import { MovementChart } from "@/features/dashboard/components/movement-chart";
import {
  PENDING_PROBLEM_LABELS,
  type DashboardData,
} from "@/features/dashboard/types";
import { formatBbd, formatNumber } from "@/lib/dates";
import { formatThbCompact } from "@/lib/money";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { formatSignedQuantity } from "@/lib/status";
import { cn } from "@/lib/utils";

export type WarehouseOption = { id: string; code: string; name: string };

const MOVEMENT_LABELS: Record<string, string> = {
  receive: "รับเข้า",
  issue: "เบิกออก",
  adjust: "ปรับยอด",
  transfer_out: "ย้ายออก",
  transfer_in: "ย้ายเข้า",
  import: "นำเข้ายอด",
  pick: "หยิบ",
  unpick: "คืนจากหยิบ",
  return: "รับคืน",
  count: "นับสต็อก",
};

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

function Section({
  title,
  testId,
  action,
  children,
}: {
  title: string;
  testId: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      data-testid={testId}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[22px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const SHOWN = 8;

// The staff dashboard (docs/phase-3 B3). Everything here comes from one server action that
// the live query repeats whenever stock levels, receipts or issues change (and every 60 s as a
// safety net). The numbers are never calculated in the browser.
export function DashboardView({
  initialData,
  warehouses,
}: {
  initialData: DashboardData;
  warehouses: WarehouseOption[];
}) {
  const router = useRouter();
  const warehouseId = initialData.warehouseId;
  const live = useLiveQuery<DashboardData>({
    key: `dashboard:${warehouseId ?? "all"}`,
    fetcher: () => loadDashboardAction({ warehouseId }),
    initialData,
    subscriptions: [
      { table: "stock_levels" },
      { table: "inbound_receipts" },
      { table: "outbound_issues" },
    ],
    pollMs: 60_000,
  });
  const data = live.data;
  const k = data.kpis;

  const stockLink = (extra: Record<string, string> = {}) => {
    const query = new URLSearchParams(extra);
    if (warehouseId) query.set("warehouse", warehouseId);
    const text = query.toString();
    return text ? `/stock?${text}` : "/stock";
  };
  const withWarehouse = (path: string, extra: Record<string, string> = {}) => {
    const query = new URLSearchParams(extra);
    if (warehouseId) query.set("warehouse", warehouseId);
    const text = query.toString();
    return text ? `${path}?${text}` : path;
  };

  return (
    <div className="flex flex-col gap-4" data-testid="dashboard">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <LiveStatus
          status={live.status}
          lastUpdatedAt={live.lastUpdatedAt}
          failed={live.failed}
        />
        {warehouses.length > 1 ? (
          <label className="flex items-center gap-2 text-base font-semibold">
            คลัง
            <NativeSelect
              value={warehouseId ?? ""}
              className="min-w-40"
              onChange={(event) => {
                const value = event.target.value;
                router.push(
                  value ? `/dashboard?warehouse=${value}` : "/dashboard",
                );
              }}
            >
              <option value="">ทุกคลัง</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 xl:grid-cols-5">
        <LiveKpiCard
          testId="kpi-skus"
          label="สินค้าที่มีสต็อก"
          value={formatNumber(k.activeSkusWithStock)}
          hint="รหัสสินค้าที่มียอดคงเหลือ"
          href={stockLink()}
        />
        <LiveKpiCard
          testId="kpi-units"
          label="ชิ้นทั้งหมดในคลัง"
          value={formatNumber(k.totalUnitsEa)}
          hint="หน่วย EA รวมทุกตำแหน่ง"
          href={stockLink()}
        />
        <LiveKpiCard
          testId="kpi-low"
          label="ใกล้หมด"
          value={formatNumber(k.lowStockCount)}
          hint="สินค้าที่ถึงจุดสั่งเติมแล้ว"
          href="/products?low=1"
          danger={k.lowStockCount > 0}
        />
        <LiveKpiCard
          testId="kpi-near-expiry"
          label="ล็อตใกล้หมดอายุ"
          value={formatNumber(k.nearExpiryLots)}
          hint="จำนวนล็อตที่ BBD ภายใน 30 วัน (รายการแยกตามตำแหน่ง)"
          href={stockLink({ bbdWithin: "30" })}
        />
        <LiveKpiCard
          testId="kpi-stock-value"
          label="มูลค่าสต็อก"
          value={formatThbCompact(k.stockValueThb)}
          hint="ตามต้นทุนเฉลี่ย (ไม่รวมล็อตที่ไม่มีต้นทุน)"
          href={withWarehouse("/reports/valuation")}
        />
        <LiveKpiCard
          testId="kpi-sales-month"
          label="ยอดขายเดือนนี้"
          value={formatThbCompact(k.salesMonthThb)}
          hint="จากใบเบิกที่คิดราคา"
          href={withWarehouse("/reports/sales")}
        />
        <LiveKpiCard
          testId="kpi-profit-month"
          label="กำไรขั้นต้นเดือนนี้"
          value={formatThbCompact(k.grossProfitMonthThb)}
          hint="รายได้ลบต้นทุน"
          href={withWarehouse("/reports/sales")}
        />
        <LiveKpiCard
          testId="kpi-no-cost"
          label="ล็อตที่ไม่มีต้นทุน"
          value={formatNumber(k.lotsWithoutCost)}
          hint="ยังคิดมูลค่าไม่ได้ กดเพื่อดูรายการ"
          href={stockLink({ nocost: "1" })}
          danger={k.lotsWithoutCost > 0}
        />
        <LiveKpiCard
          testId="kpi-expired"
          label="ล็อตหมดอายุแล้ว"
          value={formatNumber(k.expiredLotsOnHand)}
          hint="จำนวนล็อตที่ยังมียอดคงเหลือ"
          href={stockLink({ bbdWithin: "-1" })}
          danger={k.expiredLotsOnHand > 0}
        />
        <LiveKpiCard
          testId="kpi-receipts-today"
          label="ใบรับวันนี้"
          value={formatNumber(k.receiptsToday)}
          hint="ใบรับสินค้าที่ลงวันที่วันนี้"
          href={withWarehouse("/receiving")}
        />
        <LiveKpiCard
          testId="kpi-received-today"
          label="รับเข้าวันนี้"
          value={formatNumber(k.unitsReceivedToday)}
          hint="ชิ้น (หน่วย EA)"
          href={withWarehouse("/reports/movements", {
            type: "receive",
            from: data.today,
            to: data.today,
          })}
        />
        <LiveKpiCard
          testId="kpi-issued-today"
          label="เบิกออกวันนี้"
          value={formatNumber(k.unitsIssuedToday)}
          hint="ชิ้น (หน่วย EA)"
          href={withWarehouse("/reports/movements", {
            type: "issue",
            from: data.today,
            to: data.today,
          })}
        />
        <LiveKpiCard
          testId="kpi-receipt-diff"
          label="ใบรับที่ยอดยังไม่ตรง"
          value={formatNumber(k.openReceiptsWithDiscrepancy)}
          hint="ใบที่ยังเปิดและต่างจาก Invoice"
          href={withWarehouse("/receiving", { status: "open" })}
          danger={k.openReceiptsWithDiscrepancy > 0}
        />
        <LiveKpiCard
          testId="kpi-issue-missing"
          label="ใบเบิกที่ยังไม่มีข้อมูลส่ง"
          value={formatNumber(k.openIssuesMissingDeliveryInfo)}
          hint="ขาดเลขเอกสารส่งหรือวันที่ส่ง"
          href={withWarehouse("/issues", { status: "open" })}
          danger={k.openIssuesMissingDeliveryInfo > 0}
        />
      </div>

      <Section title="รับเข้า เทียบ ส่งออก 30 วันล่าสุด" testId="section-chart">
        <MovementChart data={data.daily} />
      </Section>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Section
          title="ใกล้หมด"
          testId="section-low-stock"
          action={
            data.lowStock.length > SHOWN ? (
              <Link
                href="/products?low=1"
                className="min-h-11 content-center text-base font-medium text-info hover:underline"
              >
                ดูทั้งหมด ({formatNumber(data.lowStock.length)})
              </Link>
            ) : null
          }
        >
          {data.lowStock.length === 0 ? (
            <EmptyState
              icon={PackageCheckIcon}
              title="ไม่มีสินค้าที่ถึงจุดสั่งเติม"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[14px]">
                <caption className="sr-only">สินค้าใกล้หมด</caption>
                <thead>
                  <tr className="bg-muted text-[13px] font-semibold">
                    <th scope="col" className="px-3 py-2">
                      สินค้า
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      คงเหลือ
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      จุดสั่งเติม
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.lowStock.slice(0, SHOWN).map((item) => (
                    <tr
                      key={item.productId}
                      className="border-t border-border"
                      data-testid="low-stock-row"
                    >
                      <td className="px-3 py-2">
                        <Link
                          href={`/products/${item.productId}`}
                          className="font-mono font-semibold hover:underline"
                        >
                          {item.sku}
                        </Link>{" "}
                        <span className="text-muted-foreground">
                          {item.name} · {item.customerCode}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {formatNumber(item.available)}{" "}
                        <StatusBadge status="low-stock" />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatNumber(item.reorderPoint)} {item.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section
          title="ใกล้หมดอายุ / หมดอายุ"
          testId="section-expiring"
          action={
            data.expiring.length > SHOWN ? (
              <Link
                href={stockLink({ bbdWithin: "30" })}
                className="min-h-11 content-center text-base font-medium text-info hover:underline"
              >
                ดูทั้งหมด ({formatNumber(data.expiring.length)})
              </Link>
            ) : null
          }
        >
          {data.expiring.length === 0 ? (
            <EmptyState
              icon={TimerIcon}
              title="ไม่มีล็อตที่ใกล้หมดอายุภายใน 30 วัน"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[14px]">
                <caption className="sr-only">ล็อตใกล้หมดอายุและหมดอายุ</caption>
                <thead>
                  <tr className="bg-muted text-[13px] font-semibold">
                    <th scope="col" className="px-3 py-2">
                      สินค้า / ล็อต
                    </th>
                    <th scope="col" className="px-3 py-2">
                      BBD
                    </th>
                    <th scope="col" className="px-3 py-2 text-right">
                      คงเหลือ
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.expiring.slice(0, SHOWN).map((item) => {
                    const expired = item.daysLeft < 0;
                    return (
                      <tr
                        key={`${item.productId}-${item.lotNo}`}
                        data-testid="expiring-row"
                        data-expired={expired ? "true" : "false"}
                        className={cn(
                          "border-t border-border",
                          expired && "bg-danger-soft",
                        )}
                      >
                        <td className="px-3 py-2">
                          <Link
                            href={`/stock?q=${encodeURIComponent(item.sku)}`}
                            className="font-mono font-semibold hover:underline"
                          >
                            {item.sku}
                          </Link>{" "}
                          <span className="font-mono">{item.lotNo}</span>{" "}
                          <span className="text-muted-foreground">
                            {item.customerCode}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {formatBbd(item.expiryDate)}{" "}
                          <StatusBadge
                            status={expired ? "expiry.expired" : "expiry.soon"}
                          />
                          <span className="block text-[13px] text-muted-foreground tabular-nums">
                            {expired
                              ? `หมดอายุมา ${formatNumber(-item.daysLeft)} วัน`
                              : `อีก ${formatNumber(item.daysLeft)} วัน`}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {formatNumber(item.onHand)}
                          <span className="block text-[13px] font-normal text-muted-foreground">
                            {formatNumber(item.locationCount)} ตำแหน่ง
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="เอกสารค้าง" testId="section-pending">
          {data.pending.length === 0 ? (
            <EmptyState
              icon={ClipboardListIcon}
              title="ไม่มีเอกสารที่ต้องตามต่อ"
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.pending.map((doc) => (
                <li
                  key={`${doc.kind}-${doc.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  data-testid="pending-row"
                >
                  <div className="min-w-0">
                    <Link
                      href={
                        doc.kind === "receipt"
                          ? `/receiving/${doc.id}`
                          : `/issues/${doc.id}`
                      }
                      className="font-mono font-semibold hover:underline"
                    >
                      {doc.docNo}
                    </Link>{" "}
                    <span className="text-muted-foreground">
                      {doc.kind === "receipt" ? "ใบรับ" : "ใบเบิก"} ·{" "}
                      {doc.customerCode}
                      {doc.referenceNo ? ` · ${doc.referenceNo}` : ""}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-sm bg-warning-soft px-2 py-1 text-[13px] font-semibold text-warning-soft-foreground">
                    <AlertTriangleIcon
                      className="size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    {PENDING_PROBLEM_LABELS[doc.problem]}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="ความเคลื่อนไหวล่าสุด" testId="section-recent">
          {data.recent.length === 0 ? (
            <EmptyState
              icon={TimerIcon}
              title="ยังไม่มีความเคลื่อนไหวของสต็อก"
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.recent.map((movement) => {
                const signed = formatSignedQuantity(movement.qtyChange);
                return (
                  <li
                    key={movement.id}
                    className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 py-2"
                    data-testid="recent-row"
                  >
                    <span className="text-[13px] text-muted-foreground tabular-nums">
                      {when(movement.createdAt, data.today)}
                    </span>
                    <span className="min-w-0 truncate">
                      <span className="font-mono font-semibold">
                        {movement.sku}
                      </span>{" "}
                      <span className="text-muted-foreground">
                        {MOVEMENT_LABELS[movement.movementType] ??
                          movement.movementType}{" "}
                        · {movement.locationCode}
                        {movement.docNo ? ` · ${movement.docNo}` : ""}
                        {movement.actorName ? ` · ${movement.actorName}` : ""}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "text-right font-semibold tabular-nums",
                        signed.className,
                      )}
                    >
                      {signed.text}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
