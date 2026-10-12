"use client";

import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  HandIcon,
  PackageIcon,
  ReceiptTextIcon,
  TimerIcon,
  TruckIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/empty-state";
import { useFeatures } from "@/components/features-provider";
import { NativeSelect } from "@/components/form-controls";
import { LiveKpiCard } from "@/components/live-kpi-card";
import { LiveStatus } from "@/components/live-status";
import { loadDashboardAction } from "@/features/dashboard/actions";
import { MovementChart } from "@/features/dashboard/components/movement-chart";
import {
  PENDING_PROBLEM_LABELS,
  type DashboardData,
  type RecentDocument,
} from "@/features/dashboard/types";
import { periodLabel } from "@/lib/billing";
import { formatBbd, formatNumber } from "@/lib/dates";
import { slaText } from "@/lib/order-sla";
import { formatThbCompact } from "@/lib/money";
import { useLiveQuery } from "@/lib/realtime/use-live-query";
import { cn } from "@/lib/utils";

export type WarehouseOption = { id: string; code: string; name: string };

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
        <h2 className="text-xl font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

type Action = {
  key: string;
  icon: LucideIcon;
  tone: "danger" | "warning";
  label: string;
  detail: string;
  href: string;
};

const ACTIONS_SHOWN = 10;
const RECENT_SHOWN = 8;

const KIND_LABELS: Record<RecentDocument["kind"], string> = {
  receipt: "รับเข้า",
  issue: "เบิกออก",
  order: "ออเดอร์",
  return: "รับคืน",
  transfer: "ย้ายตำแหน่ง",
  adjustment: "ปรับยอด",
};

function documentHref(doc: RecentDocument): string | null {
  if (doc.kind === "receipt") return `/receiving/${doc.id}`;
  if (doc.kind === "issue") return `/issues/${doc.id}`;
  if (doc.kind === "order") return `/orders/${doc.id}`;
  return null;
}

// The staff dashboard (docs/phase-3b F2, DESIGN v2.5): four numbers, one "ต้องดำเนินการ" list with
// a single action per row, a compact 30-day chart and the recent activity grouped per document.
// Everything comes from one server action that the live query repeats whenever stock levels,
// receipts or issues change (and every 60 s as a safety net). The numbers are never calculated in
// the browser, except the count of things to do, which adds up counts (not money).
export function DashboardView({
  initialData,
  warehouses,
}: {
  initialData: DashboardData;
  warehouses: WarehouseOption[];
}) {
  const router = useRouter();
  const features = useFeatures();
  const warehouseId = initialData.warehouseId;
  const live = useLiveQuery<DashboardData>({
    key: `dashboard:${warehouseId ?? "all"}`,
    fetcher: () => loadDashboardAction({ warehouseId }),
    initialData,
    subscriptions: [
      { table: "stock_levels" },
      { table: "inbound_receipts" },
      { table: "outbound_issues" },
      { table: "orders" },
      { table: "stock_counts" },
      { table: "invoices" },
    ],
    pollMs: 60_000,
  });
  const data = live.data;
  const k = data.kpis;

  const withWarehouse = (path: string, extra: Record<string, string> = {}) => {
    const query = new URLSearchParams(extra);
    if (warehouseId) query.set("warehouse", warehouseId);
    const text = query.toString();
    return text ? `${path}?${text}` : path;
  };

  // The things to do, most urgent first: lots about to expire or expired, documents that need
  // attention, low stock.
  const actions: Action[] = [];
  // Things that wait for an approval or an invoice (Phase 5): a count waiting for an admin, and the
  // draft invoices of last month.
  for (const item of data.billingActions) {
    if (item.kind === "count_approval") {
      actions.push({
        key: `count-${item.refId}`,
        icon: ClipboardCheckIcon,
        tone: "warning",
        label: `ใบนับสต็อกรออนุมัติ: ${item.label}`,
        detail: `คลัง ${item.scopeCode} · ส่งเมื่อ ${when(item.at, data.today)}`,
        href: `/counts/${item.refId}`,
      });
    } else {
      actions.push({
        key: `invoice-${item.refId}`,
        icon: ReceiptTextIcon,
        tone: "warning",
        label: `ใบแจ้งค่าบริการฉบับร่าง ${periodLabel(`${item.label}-01`)}: ${item.scopeCode}`,
        detail: "ตรวจรายการแล้วออกใบแจ้งให้ลูกค้า",
        href: `/admin/billing/invoices/${item.refId}`,
      });
    }
  }
  // Orders first: overdue ones, then packed orders waiting to ship, then orders waiting to be picked.
  for (const order of data.orderActions) {
    actions.push({
      key: `order-${order.orderId}`,
      icon: order.kind === "to_ship" ? TruckIcon : HandIcon,
      tone: order.kind === "overdue" ? "danger" : "warning",
      label: `${order.kind === "overdue" ? "ออเดอร์เกินกำหนด" : order.kind === "to_ship" ? "แพ็กแล้ว รอส่ง" : "รอหยิบ"}: ${order.orderNo} · ${order.customerCode}`,
      detail:
        slaText(order.status, order.slaDueAt) ??
        (order.kind === "to_ship"
          ? "แพ็กแล้วยังไม่ได้ส่ง"
          : "ยังไม่ได้เริ่มหยิบ"),
      href:
        order.kind === "to_ship"
          ? `/orders/${order.orderId}`
          : order.status === "packed"
            ? `/orders/${order.orderId}`
            : `/orders/${order.orderId}/pick`,
    });
  }
  if (features.lots) {
    for (const lot of data.expiring) {
      actions.push({
        key: `lot-${lot.productId}-${lot.lotNo}`,
        icon: TimerIcon,
        tone: lot.daysLeft < 0 ? "danger" : "warning",
        label: `${lot.daysLeft < 0 ? "หมดอายุแล้ว" : "ใกล้หมดอายุ"}: ${lot.sku} ล็อต ${lot.lotNo}`,
        detail: `BBD ${formatBbd(lot.expiryDate)} · ${formatNumber(lot.onHand)} ชิ้น`,
        href: withWarehouse("/stock", {
          q: lot.sku,
          bbdWithin: lot.daysLeft < 0 ? "-1" : "30",
        }),
      });
    }
  }
  for (const doc of data.pending) {
    if (doc.problem === "discrepancy" && !features.invoiceReceiving) continue;
    actions.push({
      key: `doc-${doc.id}`,
      icon: doc.kind === "issue" ? TruckIcon : ClipboardListIcon,
      tone: "warning",
      label: `${doc.docNo} · ${doc.customerCode}`,
      detail: PENDING_PROBLEM_LABELS[doc.problem],
      href: doc.kind === "issue" ? `/issues/${doc.id}` : `/receiving/${doc.id}`,
    });
  }
  for (const item of data.lowStock) {
    actions.push({
      key: `low-${item.productId}`,
      icon: PackageIcon,
      tone: "warning",
      label: `ใกล้หมด: ${item.sku} ${item.name}`,
      detail: `เหลือ ${formatNumber(item.available)} ${item.unit} (จุดสั่งเติม ${formatNumber(item.reorderPoint)})`,
      href: `/products/${item.productId}`,
    });
  }
  const todoCount =
    data.billingActions.length +
    data.orderActions.length +
    k.lowStockCount +
    k.openIssuesMissingDeliveryInfo +
    (features.lots ? k.nearExpiryLots + k.expiredLotsOnHand : 0) +
    (features.invoiceReceiving ? k.openReceiptsWithDiscrepancy : 0);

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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <LiveKpiCard
          testId="kpi-units"
          label="สินค้าในคลัง (EA)"
          value={formatNumber(k.totalUnitsEa)}
          hint={`${formatNumber(k.activeSkusWithStock)} รหัสสินค้า`}
          href={withWarehouse("/stock")}
        />
        <LiveKpiCard
          testId="kpi-stock-value"
          label="มูลค่าสต็อก"
          value={formatThbCompact(k.stockValueThb)}
          hint={
            k.lotsWithoutCost > 0
              ? `ยังไม่รวม ${formatNumber(k.lotsWithoutCost)} ล็อตที่ไม่มีต้นทุน`
              : "ตามต้นทุนเฉลี่ย"
          }
          href={
            k.lotsWithoutCost > 0
              ? withWarehouse("/stock", { nocost: "1" })
              : withWarehouse("/reports/valuation")
          }
        />
        <LiveKpiCard
          testId="kpi-sales-month"
          label="ยอดขายเดือนนี้"
          value={formatThbCompact(k.salesMonthThb)}
          hint={`กำไรขั้นต้น ${formatThbCompact(k.grossProfitMonthThb)}`}
          href="/reports/sales"
        />
        <LiveKpiCard
          testId="kpi-todo"
          label="ต้องดำเนินการ"
          value={formatNumber(todoCount)}
          hint={todoCount === 0 ? "ไม่มีงานค้าง" : "รายการที่ต้องจัดการ"}
          danger={todoCount > 0}
        />
      </div>

      <section
        aria-label="สถานะออเดอร์วันนี้"
        data-testid="order-strip"
        className="grid grid-cols-2 gap-3 md:grid-cols-4"
      >
        {[
          {
            id: "pending",
            label: "รอหยิบ",
            value: data.orders.pending,
            href: "/orders?status=pending",
          },
          {
            id: "picking",
            label: "กำลังหยิบ",
            value: data.orders.picking,
            href: "/orders?status=picking",
          },
          {
            id: "packed",
            label: "แพ็กแล้ว รอส่ง",
            value: data.orders.packed,
            href: "/orders?status=packed",
          },
          {
            id: "shipped",
            label: "ส่งแล้ววันนี้",
            value: data.orders.shippedToday,
            href: "/orders?status=shipped",
          },
        ].map((item) => (
          <Link
            key={item.id}
            href={item.href}
            data-testid={`order-strip-${item.id}`}
            data-count={item.value}
            className="flex min-h-16 flex-col justify-center rounded-xl border border-border bg-card px-4 py-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="text-[13px] font-medium text-muted-foreground">
              ออเดอร์ · {item.label}
            </span>
            <span className="text-2xl font-bold tabular-nums">
              {formatNumber(item.value)}
            </span>
          </Link>
        ))}
      </section>

      <Section title="ต้องดำเนินการ" testId="section-todo">
        {actions.length === 0 ? (
          <EmptyState icon={CheckCircle2Icon} title="ไม่มีงานค้าง" />
        ) : (
          <ul className="flex flex-col" data-testid="todo-list">
            {actions.slice(0, ACTIONS_SHOWN).map((action) => (
              <li
                key={action.key}
                className="border-t border-border first:border-t-0"
              >
                <Link
                  href={action.href}
                  data-testid="todo-row"
                  className="flex min-h-14 items-center gap-3 rounded-md px-1 py-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <action.icon
                    className={cn(
                      "size-5 shrink-0",
                      action.tone === "danger"
                        ? "text-danger"
                        : "text-warning-soft-foreground",
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold">
                      {action.label}
                    </span>
                    <span className="block truncate text-[14px] text-muted-foreground">
                      {action.detail}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-base font-medium text-info">
                    จัดการ
                    <ArrowRightIcon className="size-4" aria-hidden="true" />
                  </span>
                </Link>
              </li>
            ))}
            {actions.length > ACTIONS_SHOWN ? (
              <li className="pt-2 text-base text-muted-foreground">
                และอีก {formatNumber(actions.length - ACTIONS_SHOWN)} รายการ
              </li>
            ) : null}
          </ul>
        )}
      </Section>

      <Section
        title="รับเข้า ส่งออก และยอดขาย 30 วันล่าสุด"
        testId="section-chart"
      >
        <MovementChart data={data.daily} />
      </Section>

      <Section
        title="ความเคลื่อนไหวล่าสุด"
        testId="section-recent"
        action={
          <Link
            href="/reports/movements"
            className="min-h-11 content-center text-base font-medium text-info hover:underline"
          >
            ดูทั้งหมด
          </Link>
        }
      >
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
                    {formatNumber(Math.abs(doc.qtyEa))} EA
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
      </Section>
    </div>
  );
}
