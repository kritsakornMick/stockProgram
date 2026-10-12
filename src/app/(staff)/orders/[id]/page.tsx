import { PrinterIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { LinkButton } from "@/components/link-button";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  OrderActions,
  UnpickButton,
} from "@/features/orders/components/order-actions";
import { OrderTimeline } from "@/features/orders/components/order-timeline";
import { returnReasonLabel } from "@/features/orders/labels";
import { loadOrder } from "@/features/orders/queries";
import type {
  OrderItemRow,
  OrderPickRow,
  OrderReturnRow,
} from "@/features/orders/types";
import { requireRole } from "@/lib/auth";
import { carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import { formatBbd, formatDateTime } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { isOverdue, slaText } from "@/lib/order-sla";
import { uuid } from "@/lib/zod-helpers";
import type { StatusKey } from "@/lib/status";

export const metadata: Metadata = { title: "ออเดอร์ · Pinnacle Express" };

function Info({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-base break-words">{children}</dd>
    </div>
  );
}

const ITEM_COLUMNS: Column<OrderItemRow>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (item) => item.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (item) => item.productName },
  {
    key: "qty",
    header: "สั่ง",
    cell: (item) => item.qty.toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "picked",
    header: "หยิบแล้ว",
    cell: (item) => (
      <span
        className={item.pickedQty === item.qty ? "font-semibold" : undefined}
        data-testid={`picked-${item.sku}`}
      >
        {item.pickedQty.toLocaleString("th-TH")}
      </span>
    ),
    align: "right",
  },
  {
    key: "returned",
    header: "รับคืน",
    cell: (item) => item.returnedQty.toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "price",
    header: "ราคา/ชิ้น",
    cell: (item) =>
      item.unitPrice === null ? "-" : formatAmount(item.unitPrice),
    align: "right",
  },
];

async function OrderView({
  params,
}: {
  params: PageProps<"/orders/[id]">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  await requireRole(["admin", "staff"]);
  const loaded = await loadOrder(id);
  if (!loaded) notFound();
  const { order, items, picks, returns } = loaded;
  const now = new Date();
  const overdue = isOverdue(order.status, order.slaDueAt, now);
  const complete =
    items.length > 0 && items.every((item) => item.pickedQty === item.qty);
  const livePicks = picks.filter((pick) => !pick.reversed);
  const canUnpick = order.status === "picking";
  const trackingUrl = carrierTrackingUrl(
    order.carrier,
    order.carrierTrackingNo,
  );

  const pickColumns: Column<OrderPickRow>[] = [
    {
      key: "time",
      header: "เวลา",
      cell: (pick) => formatDateTime(pick.pickedAt),
    },
    { key: "sku", header: "รหัสสินค้า", cell: (pick) => pick.sku, mono: true },
    {
      key: "loc",
      header: "ตำแหน่ง",
      cell: (pick) => pick.locationCode,
      mono: true,
    },
    {
      key: "lot",
      header: "ล็อต / BBD",
      cell: (pick) =>
        pick.lotNo ? `${pick.lotNo} · ${formatBbd(pick.expiryDate)}` : "-",
    },
    {
      key: "qty",
      header: "จำนวน",
      cell: (pick) => pick.qty.toLocaleString("th-TH"),
      align: "right",
    },
    {
      key: "serials",
      header: "Serial",
      cell: (pick) => (pick.serials.length > 0 ? pick.serials.join(", ") : "-"),
    },
    {
      key: "reason",
      header: "เหตุผล (ไม่ตาม FEFO)",
      cell: (pick) => pick.overrideReason ?? "-",
    },
    {
      key: "state",
      header: "",
      cell: (pick) =>
        pick.reversed ? (
          <span className="text-muted-foreground">คืนที่เดิมแล้ว</span>
        ) : canUnpick ? (
          <UnpickButton pickId={pick.id} />
        ) : null,
    },
  ];

  const returnColumns: Column<OrderReturnRow>[] = [
    { key: "no", header: "เลขที่รับคืน", cell: (r) => r.returnNo, mono: true },
    {
      key: "reason",
      header: "เหตุผล",
      cell: (r) => returnReasonLabel(r.reason),
    },
    {
      key: "units",
      header: "จำนวน",
      cell: (r) => r.units.toLocaleString("th-TH"),
      align: "right",
    },
    {
      key: "at",
      header: "รับเมื่อ",
      cell: (r) => formatDateTime(r.receivedAt),
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <dl className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 md:p-5">
          <Info label="สถานะ">
            <span className="flex flex-wrap gap-1" data-testid="order-status">
              <StatusBadge status={`order.${order.status}` as StatusKey} />
              {overdue ? <StatusBadge status="overdue" /> : null}
            </span>
          </Info>
          <Info label="เลขที่ออเดอร์ของร้าน">
            <span className="font-mono font-semibold" data-testid="order-no">
              {order.orderNo}
            </span>
          </Info>
          <Info label="ร้าน (เจ้าของสินค้า)">
            <span className="font-mono font-semibold">
              {order.customerCode}
            </span>{" "}
            {order.customerName}
          </Info>
          <Info label="คลัง">
            <span className="font-mono">{order.warehouseCode}</span>
          </Info>
          <Info label="กำหนดส่ง">
            {formatDateTime(order.slaDueAt)}
            {slaText(order.status, order.slaDueAt, now) ? (
              <span className="block text-[14px] text-muted-foreground">
                {slaText(order.status, order.slaDueAt, now)}
              </span>
            ) : null}
          </Info>
          <Info label="ผู้รับ">
            {order.recipientName}
            {order.recipientPhone ? ` · ${order.recipientPhone}` : ""}
          </Info>
          <Info label="ที่อยู่จัดส่ง">
            {order.recipientAddress}
            {order.recipientPostcode ? ` ${order.recipientPostcode}` : ""}
          </Info>
          <Info label="ขนส่ง / เลขพัสดุ">
            {order.carrier ? (
              <>
                {carrierLabel(order.carrier, order.carrierOther)}
                {order.carrierTrackingNo ? (
                  <>
                    {" · "}
                    {trackingUrl ? (
                      <a
                        href={trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-info hover:underline"
                      >
                        {order.carrierTrackingNo}
                      </a>
                    ) : (
                      <span className="font-mono">
                        {order.carrierTrackingNo}
                      </span>
                    )}
                  </>
                ) : null}
              </>
            ) : (
              "-"
            )}
          </Info>
          <Info label="รหัสติดตามพัสดุ (ให้ผู้ซื้อ)">
            <span className="font-mono">{order.trackingCode}</span>
          </Info>
          <Info label="หมายเหตุ">{order.note ?? "-"}</Info>
          {order.status === "cancelled" ? (
            <Info label="เหตุผลที่ยกเลิก">{order.cancelReason}</Info>
          ) : null}
        </dl>
        <section className="rounded-xl border border-border bg-card p-4 md:p-5">
          <h2 className="mb-3 text-xl font-semibold">ความคืบหน้า</h2>
          <OrderTimeline input={order} />
        </section>
      </div>

      <OrderActions
        orderId={order.id}
        status={order.status}
        complete={complete}
        hasPicks={livePicks.length > 0}
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          รายการสินค้า ({items.length.toLocaleString("th-TH")})
        </h2>
        <DataTable
          caption="รายการสินค้าในออเดอร์"
          columns={ITEM_COLUMNS}
          rows={items}
          getRowKey={(item) => item.id}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          การหยิบ ({picks.length.toLocaleString("th-TH")})
        </h2>
        {picks.length === 0 ? (
          <p className="text-base text-muted-foreground">ยังไม่มีการหยิบ</p>
        ) : (
          <DataTable
            caption="รายการหยิบสินค้า"
            columns={pickColumns}
            rows={picks}
            getRowKey={(pick) => pick.id}
          />
        )}
      </section>

      {returns.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-[22px] font-semibold">การรับคืน</h2>
          <DataTable
            caption="การรับคืนของออเดอร์นี้"
            columns={returnColumns}
            rows={returns}
            getRowKey={(r) => r.id}
          />
        </section>
      ) : null}
    </div>
  );
}

async function LiveOrder({
  params,
}: {
  params: PageProps<"/orders/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) return null;
  return (
    <LiveRefresh
      liveKey={`order-${id}`}
      subscriptions={[
        { table: "orders", filter: `id=eq.${id}` },
        { table: "stock_levels" },
      ]}
      className="mb-3"
    />
  );
}

async function PrintLinks({
  params,
}: {
  params: PageProps<"/orders/[id]">["params"];
}) {
  const { id } = await params;
  return (
    <>
      <LinkButton
        href={`/orders/print/pick-list?ids=${id}&mode=order`}
        variant="secondary"
        prefetch={false}
      >
        <PrinterIcon aria-hidden="true" />
        พิมพ์ใบหยิบ
      </LinkButton>
      <LinkButton
        href={`/orders/${id}/packing-slip`}
        variant="secondary"
        prefetch={false}
      >
        <PrinterIcon aria-hidden="true" />
        พิมพ์ใบแพ็กสินค้า
      </LinkButton>
    </>
  );
}

export default function OrderDetailPage(props: PageProps<"/orders/[id]">) {
  return (
    <>
      <PageHeader
        title="ออเดอร์"
        backHref="/orders"
        backLabel="เบิก/ขาย"
        actions={
          <Suspense fallback={null}>
            <PrintLinks params={props.params} />
          </Suspense>
        }
      />
      <Suspense fallback={null}>
        <LiveOrder params={props.params} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <OrderView params={props.params} />
      </Suspense>
    </>
  );
}
