import { PlusIcon, Undo2Icon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { HubTabs, RECEIVING_HUB_TABS } from "@/components/hub-tabs";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { returnReasonLabel } from "@/features/orders/labels";
import { createGuardedClient } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { logger } from "@/lib/logger";

export const metadata: Metadata = { title: "รับคืน · Pinnacle Express" };

type ReturnRow = {
  id: string;
  returnNo: string;
  customerCode: string;
  orderId: string | null;
  orderNo: string | null;
  reason: string;
  receivedAt: string;
  trackingNo: string | null;
  good: number;
  damaged: number;
};

const COLUMNS: Column<ReturnRow>[] = [
  { key: "no", header: "เลขที่รับคืน", cell: (r) => r.returnNo, mono: true },
  { key: "at", header: "รับเมื่อ", cell: (r) => formatDateTime(r.receivedAt) },
  { key: "customer", header: "ร้าน", cell: (r) => r.customerCode, mono: true },
  {
    key: "order",
    header: "ออเดอร์",
    cell: (r) =>
      r.orderId ? (
        <Link
          href={`/orders/${r.orderId}`}
          className="font-mono text-info hover:underline"
        >
          {r.orderNo}
        </Link>
      ) : (
        "-"
      ),
  },
  { key: "reason", header: "เหตุผล", cell: (r) => returnReasonLabel(r.reason) },
  {
    key: "good",
    header: "สภาพดี",
    cell: (r) => r.good.toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "damaged",
    header: "ชำรุด",
    cell: (r) => r.damaged.toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "tracking",
    header: "เลขพัสดุ",
    cell: (r) => r.trackingNo ?? "-",
    mono: true,
  },
];

async function ReturnList() {
  const supabase = await createGuardedClient(["admin", "staff"]);
  const { data, error } = await supabase
    .from("returns")
    .select(
      "id, return_no, reason, received_at, carrier_tracking_no, order_id, customers(code), orders(order_no), return_items(qty, condition)",
    )
    .order("received_at", { ascending: false })
    .limit(100);
  if (error) {
    logger.error("returns.list_failed", error);
    return (
      <EmptyState
        icon={Undo2Icon}
        title="โหลดรายการรับคืนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  const rows: ReturnRow[] = data.map((row) => ({
    id: row.id,
    returnNo: row.return_no,
    customerCode: row.customers?.code ?? "",
    orderId: row.order_id,
    orderNo: row.orders?.order_no ?? null,
    reason: row.reason,
    receivedAt: row.received_at,
    trackingNo: row.carrier_tracking_no,
    good: row.return_items
      .filter((item) => item.condition === "good")
      .reduce((sum, item) => sum + item.qty, 0),
    damaged: row.return_items
      .filter((item) => item.condition === "damaged")
      .reduce((sum, item) => sum + item.qty, 0),
  }));
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Undo2Icon}
        title="ยังไม่มีการรับคืน"
        action={
          <LinkButton href="/returns/new">
            <PlusIcon aria-hidden="true" />
            รับคืน
          </LinkButton>
        }
      />
    );
  }
  return (
    <DataTable
      caption="รายการรับคืน"
      columns={COLUMNS}
      rows={rows}
      getRowKey={(row) => row.id}
    />
  );
}

export default function ReturnsPage() {
  return (
    <>
      <PageHeader
        title="รับสินค้า"
        actions={
          <LinkButton href="/returns/new" data-testid="new-return">
            <PlusIcon aria-hidden="true" />
            รับคืน
          </LinkButton>
        }
      />
      <HubTabs tabs={RECEIVING_HUB_TABS} active="returns" label="รับสินค้า" />
      <LiveRefresh
        liveKey="returns-list"
        subscriptions={[{ table: "orders" }]}
        className="mb-3"
      />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ReturnList />
      </Suspense>
    </>
  );
}
