import { PackageIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PortalNav } from "@/features/portal/components/portal-nav";
import { searchPattern } from "@/features/products/search";
import { createGuardedClient } from "@/lib/auth";
import { carrierLabel } from "@/lib/carriers";
import { quoteFilterValue } from "@/lib/cursor";
import { formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";
import { isOverdue, type OrderStatusValue } from "@/lib/order-sla";
import { oneOf, textParam } from "@/lib/search-params";
import type { StatusKey } from "@/lib/status";

export const metadata: Metadata = { title: "ออเดอร์ของฉัน · Pinnacle Express" };

const STATUSES = [
  "",
  "pending",
  "picking",
  "packed",
  "shipped",
  "cancelled",
] as const;

type Row = {
  id: string;
  orderNo: string;
  recipientName: string;
  status: OrderStatusValue;
  createdAt: string;
  slaDueAt: string;
  carrier: string | null;
  carrierOther: string | null;
  trackingNo: string | null;
  units: number;
};

// The merchant's orders with their live status. Row-level security shows only the merchant's own
// orders; the page never sends a customer id.
async function Orders({
  searchParams,
}: {
  searchParams: PageProps<"/portal/orders">["searchParams"];
}) {
  await connection();
  const raw = await searchParams;
  const status = oneOf(raw.status, STATUSES, "");
  const q = textParam(raw.q, 100);
  const supabase = await createGuardedClient(["customer"]);
  let query = supabase
    .from("orders")
    .select(
      "id, order_no, recipient_name, status, created_at, sla_due_at, carrier, carrier_other, carrier_tracking_no, order_items(qty)",
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(100);
  if (status) query = query.eq("status", status);
  const pattern = searchPattern(q);
  if (pattern) {
    const upper = searchPattern(q.toUpperCase()) as string;
    query = query.or(
      [
        `order_no.ilike.${quoteFilterValue(pattern)}`,
        `carrier_tracking_no.ilike.${quoteFilterValue(upper)}`,
        `recipient_name.ilike.${quoteFilterValue(pattern)}`,
      ].join(","),
    );
  }
  const { data, error } = await query;
  if (error) {
    logger.error("portal.orders_failed", error);
    return (
      <EmptyState
        icon={PackageIcon}
        title="โหลดออเดอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  const now = new Date();
  const rows: Row[] = data.map((row) => ({
    id: row.id,
    orderNo: row.order_no,
    recipientName: row.recipient_name,
    status: row.status,
    createdAt: row.created_at,
    slaDueAt: row.sla_due_at,
    carrier: row.carrier,
    carrierOther: row.carrier_other,
    trackingNo: row.carrier_tracking_no,
    units: row.order_items.reduce((sum, item) => sum + item.qty, 0),
  }));
  const columns: Column<Row>[] = [
    {
      key: "no",
      header: "เลขที่ออเดอร์",
      cell: (row) => (
        <Link
          href={`/portal/orders/${row.id}`}
          className="font-mono font-semibold text-info hover:underline"
        >
          {row.orderNo}
        </Link>
      ),
    },
    { key: "recipient", header: "ผู้รับ", cell: (row) => row.recipientName },
    {
      key: "units",
      header: "จำนวน (ชิ้น)",
      cell: (row) => row.units.toLocaleString("th-TH"),
      align: "right",
    },
    {
      key: "status",
      header: "สถานะ",
      cell: (row) => (
        <span
          className="flex flex-wrap justify-end gap-1"
          data-testid="order-row-status"
        >
          <StatusBadge status={`order.${row.status}` as StatusKey} />
          {isOverdue(row.status, row.slaDueAt, now) ? (
            <StatusBadge status="overdue" />
          ) : null}
        </span>
      ),
    },
    {
      key: "carrier",
      header: "ขนส่ง / เลขพัสดุ",
      cell: (row) =>
        row.carrier ? (
          <span className="flex flex-col items-end md:items-start">
            <span>{carrierLabel(row.carrier, row.carrierOther)}</span>
            <span className="font-mono text-[13px]">
              {row.trackingNo ?? ""}
            </span>
          </span>
        ) : (
          "-"
        ),
    },
    {
      key: "created",
      header: "สร้างเมื่อ",
      cell: (row) => formatDateTime(row.createdAt),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <form
        method="get"
        action="/portal/orders"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ค้นหา
          <Input
            name="q"
            defaultValue={q}
            placeholder="เลขที่ออเดอร์ เลขพัสดุ ชื่อผู้รับ"
            autoComplete="off"
            className="w-72"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          สถานะ
          <NativeSelect name="status" defaultValue={status} className="w-44">
            <option value="">ทั้งหมด</option>
            <option value="pending">รอดำเนินการ</option>
            <option value="picking">กำลังหยิบ</option>
            <option value="packed">แพ็กแล้ว</option>
            <option value="shipped">ส่งแล้ว</option>
            <option value="cancelled">ยกเลิก</option>
          </NativeSelect>
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          ค้นหา
        </Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState
          icon={PackageIcon}
          title={
            q || status ? "ไม่พบออเดอร์ตามเงื่อนไขที่เลือก" : "ยังไม่มีออเดอร์"
          }
        />
      ) : (
        <DataTable
          caption="ออเดอร์ของฉัน"
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
        />
      )}
    </div>
  );
}

export default function PortalOrdersPage(props: PageProps<"/portal/orders">) {
  return (
    <>
      <PageHeader title="ออเดอร์ของฉัน" />
      <PortalNav active="orders" />
      <LiveRefresh
        liveKey="portal-orders"
        subscriptions={[{ table: "orders" }]}
        className="mb-3"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <Orders searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
