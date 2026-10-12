import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { DataTable, type Column } from "@/components/data-table";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderTimeline } from "@/features/orders/components/order-timeline";
import { CopyLink } from "@/features/portal/components/copy-link";
import { createGuardedClient } from "@/lib/auth";
import { carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";
import { publicEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { formatAmount } from "@/lib/money";
import { isOverdue } from "@/lib/order-sla";
import type { StatusKey } from "@/lib/status";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = { title: "ออเดอร์ · Pinnacle Express" };

type Line = {
  id: string;
  sku: string;
  name: string;
  qty: number;
  price: number | null;
};

const COLUMNS: Column<Line>[] = [
  { key: "sku", header: "รหัสสินค้า", cell: (line) => line.sku, mono: true },
  { key: "name", header: "ชื่อสินค้า", cell: (line) => line.name },
  {
    key: "qty",
    header: "จำนวน",
    cell: (line) => line.qty.toLocaleString("th-TH"),
    align: "right",
  },
  {
    key: "price",
    header: "ราคา/ชิ้น",
    cell: (line) => (line.price === null ? "-" : formatAmount(line.price)),
    align: "right",
  },
];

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

// One order of the merchant. Another merchant's order (or an id that does not exist) is a 404: row
// level security returns no row in both cases, so the page cannot tell the difference.
async function Order({
  params,
}: {
  params: PageProps<"/portal/orders/[id]">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const supabase = await createGuardedClient(["customer"]);
  const { data, error } = await supabase
    .from("orders")
    .select(
      "id, order_no, status, tracking_code, recipient_name, recipient_phone, recipient_address, recipient_postcode, carrier, carrier_other, carrier_tracking_no, note, sla_due_at, created_at, picking_started_at, packed_at, shipped_at, cancelled_at, cancel_reason, order_items(id, qty, unit_price, products(sku, name))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) logger.error("portal.order_failed", error);
  if (!data) notFound();

  const lines: Line[] = data.order_items.map((item) => ({
    id: item.id,
    sku: item.products?.sku ?? "",
    name: item.products?.name ?? "",
    qty: item.qty,
    price: item.unit_price,
  }));
  const trackingUrl = `${publicEnv.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/track/${data.tracking_code}`;
  const carrierUrl = carrierTrackingUrl(data.carrier, data.carrier_tracking_no);
  const overdue = isOverdue(data.status, data.sla_due_at);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <dl className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 md:p-5">
          <Info label="สถานะ">
            <span className="flex flex-wrap gap-1" data-testid="order-status">
              <StatusBadge status={`order.${data.status}` as StatusKey} />
              {overdue ? <StatusBadge status="overdue" /> : null}
            </span>
          </Info>
          <Info label="เลขที่ออเดอร์">
            <span className="font-mono font-semibold" data-testid="order-no">
              {data.order_no}
            </span>
          </Info>
          <Info label="กำหนดส่ง">{formatDateTime(data.sla_due_at)}</Info>
          <Info label="ผู้รับ">
            {data.recipient_name}
            {data.recipient_phone ? ` · ${data.recipient_phone}` : ""}
          </Info>
          <Info label="ที่อยู่จัดส่ง">
            {data.recipient_address}
            {data.recipient_postcode ? ` ${data.recipient_postcode}` : ""}
          </Info>
          <Info label="ขนส่ง / เลขพัสดุ">
            {data.carrier ? (
              <>
                {carrierLabel(data.carrier, data.carrier_other)}
                {data.carrier_tracking_no ? (
                  <>
                    {" · "}
                    {carrierUrl ? (
                      <a
                        href={carrierUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-info hover:underline"
                        data-testid="carrier-tracking-no"
                      >
                        {data.carrier_tracking_no}
                      </a>
                    ) : (
                      <span
                        className="font-mono"
                        data-testid="carrier-tracking-no"
                      >
                        {data.carrier_tracking_no}
                      </span>
                    )}
                  </>
                ) : null}
              </>
            ) : (
              "ยังไม่ได้ส่ง"
            )}
          </Info>
          <Info label="หมายเหตุ">{data.note ?? "-"}</Info>
          {data.status === "cancelled" ? (
            <Info label="เหตุผลที่ยกเลิก">{data.cancel_reason}</Info>
          ) : null}
        </dl>
        <section className="rounded-xl border border-border bg-card p-4 md:p-5">
          <h2 className="mb-3 text-xl font-semibold">ความคืบหน้า</h2>
          <OrderTimeline
            input={{
              status: data.status,
              createdAt: data.created_at,
              pickingStartedAt: data.picking_started_at,
              packedAt: data.packed_at,
              shippedAt: data.shipped_at,
              cancelledAt: data.cancelled_at,
            }}
          />
        </section>
      </div>

      <section className="flex max-w-3xl flex-col gap-2 rounded-xl border border-border bg-card p-4">
        <h2 className="text-xl font-semibold">ลิงก์ติดตามพัสดุสำหรับผู้ซื้อ</h2>
        <p className="text-base text-muted-foreground">
          ส่งลิงก์นี้ให้ผู้ซื้อ เปิดดูสถานะได้โดยไม่ต้องเข้าสู่ระบบ
          (เห็นชื่อผู้รับแบบปกปิด ไม่เห็นที่อยู่ เบอร์โทร หรือรายการสินค้า)
        </p>
        <CopyLink value={trackingUrl} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          รายการสินค้า ({lines.length.toLocaleString("th-TH")})
        </h2>
        <DataTable
          caption="รายการสินค้าในออเดอร์"
          columns={COLUMNS}
          rows={lines}
          getRowKey={(line) => line.id}
        />
      </section>
    </div>
  );
}

async function LiveOrder({
  params,
}: {
  params: PageProps<"/portal/orders/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) return null;
  return (
    <LiveRefresh
      liveKey={`portal-order-${id}`}
      subscriptions={[{ table: "orders", filter: `id=eq.${id}` }]}
      className="mb-3"
    />
  );
}

export default function PortalOrderPage(
  props: PageProps<"/portal/orders/[id]">,
) {
  return (
    <>
      <PageHeader
        title="ออเดอร์"
        backHref="/portal/orders"
        backLabel="ออเดอร์ของฉัน"
      />
      <Suspense fallback={null}>
        <LiveOrder params={props.params} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Order params={props.params} />
      </Suspense>
    </>
  );
}
