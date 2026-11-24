import { ExternalLinkIcon } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { CarrierMark } from "@/components/carrier-mark";
import { DataTable, type Column } from "@/components/data-table";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { ProductThumb } from "@/components/product-thumb";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { loadProductImageUrls } from "@/features/products/images";
import { ShipmentActions } from "@/features/shipments/components/shipment-actions";
import { ShipmentActivity } from "@/features/shipments/components/shipment-activity";
import { ShipmentEventsTimeline } from "@/features/shipments/components/shipment-events-timeline";
import { loadShipmentEvents } from "@/features/shipments/events";
import { ShipmentProofs } from "@/features/shipments/components/shipment-proofs";
import { loadShipmentProofs } from "@/features/shipments/proof-queries";
import { photosEnabled } from "@/lib/r2";
import { loadShipment } from "@/features/shipments/queries";
import { shipmentStatusKey } from "@/features/shipments/status";
import type { ShipmentLine } from "@/features/shipments/types";
import { createGuardedClient } from "@/lib/auth";
import { carrierTrackingUrl } from "@/lib/carriers";
import { formatDateTime, isBangkokToday } from "@/lib/dates";
import { uuid } from "@/lib/zod-helpers";

export const metadata: Metadata = {
  title: "รายการส่งของออก · Pinnacle Express",
};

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

async function ShipmentView({
  params,
}: {
  params: PageProps<"/shipments/[id]">["params"];
}) {
  await connection();
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const shipment = await loadShipment(id);
  if (!shipment) notFound();
  const [proofs, events] = await Promise.all([
    loadShipmentProofs(id),
    loadShipmentEvents(id),
  ]);
  const supabase = await createGuardedClient(["admin", "staff"]);
  const images = await loadProductImageUrls(
    supabase,
    shipment.lines.map((line) => line.productId),
  );
  const trackingUrl = carrierTrackingUrl(
    shipment.carrier,
    shipment.carrierTrackingNo,
  );

  const columns: Column<ShipmentLine>[] = [
    {
      key: "thumb",
      header: "",
      cell: (line) => (
        <ProductThumb url={images.get(line.productId)} className="size-10" />
      ),
    },
    { key: "sku", header: "รหัสสินค้า", cell: (line) => line.sku, mono: true },
    { key: "name", header: "ชื่อสินค้า", cell: (line) => line.name },
    {
      key: "qty",
      header: "จำนวน",
      cell: (line) => `${line.qtyEa.toLocaleString("th-TH")} ${line.unit}`,
      align: "right",
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      <dl className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 md:p-5">
        <Info label="สถานะ">
          <span data-testid="shipment-status">
            <StatusBadge status={shipmentStatusKey(shipment.status)} />
          </span>
        </Info>
        <Info label="เลขที่">
          <span className="font-mono font-semibold" data-testid="shipment-no">
            {shipment.issueNo}
          </span>
        </Info>
        <Info label="เจ้าของสินค้า">
          <span className="font-mono font-semibold">
            {shipment.customerCode}
          </span>{" "}
          {shipment.customerName}
        </Info>
        <Info label="คลัง">
          <span className="font-mono">{shipment.warehouseCode}</span>
        </Info>
        <Info label="ผู้รับ">
          {shipment.recipientName}
          {shipment.recipientPhone ? ` · ${shipment.recipientPhone}` : ""}
        </Info>
        <Info label="ที่อยู่จัดส่ง">
          {shipment.recipientAddress}
          {shipment.recipientPostcode ? ` ${shipment.recipientPostcode}` : ""}
        </Info>
        <Info label="ขนส่ง / เลขพัสดุ">
          {shipment.carrier ? (
            <>
              <CarrierMark code={shipment.carrier} />
              {shipment.carrierTrackingNo ? (
                <>
                  {" · "}
                  <span className="font-mono">
                    {shipment.carrierTrackingNo}
                  </span>
                </>
              ) : null}
            </>
          ) : (
            "ยังไม่ใส่เลขพัสดุ"
          )}
          {trackingUrl ? (
            <a
              href={trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex min-h-11 items-center gap-1 font-medium text-info hover:underline"
              data-testid="shipment-track-link"
            >
              ติดตามพัสดุที่เว็บขนส่ง
              <ExternalLinkIcon className="size-4" aria-hidden="true" />
            </a>
          ) : null}
        </Info>
        <Info label="สร้างเมื่อ">{formatDateTime(shipment.createdAt)}</Info>
        {shipment.deliveredAt ? (
          <Info label="ถึงผู้รับเมื่อ">
            {formatDateTime(shipment.deliveredAt)}
          </Info>
        ) : null}
        {shipment.note ? <Info label="หมายเหตุ">{shipment.note}</Info> : null}
        {shipment.statusNote ? (
          <Info
            label={
              shipment.status === "cancelled"
                ? "เหตุผลที่ยกเลิก"
                : "เหตุผล / หมายเหตุสถานะ"
            }
          >
            {shipment.statusNote}
          </Info>
        ) : null}
      </dl>

      <ShipmentActivity
        key={shipment.activityRef}
        issueId={id}
        activityRef={shipment.activityRef}
        cancelled={shipment.status === "cancelled"}
      />

      <ShipmentActions
        issueId={shipment.issueId}
        status={shipment.status}
        carrier={shipment.carrier}
        tracking={shipment.carrierTrackingNo}
        statusChangedToday={isBangkokToday(shipment.statusChangedAt)}
      />

      <section className="flex flex-col gap-3" data-testid="shipment-history">
        <h2 className="text-[22px] font-semibold">ประวัติรายการส่ง</h2>
        {events ? (
          <ShipmentEventsTimeline
            events={events}
            status={shipment.status}
            withSource
          />
        ) : (
          <p className="text-muted-foreground">
            อ่านประวัติไม่สำเร็จ กรุณาโหลดหน้านี้ใหม่
          </p>
        )}
      </section>

      <ShipmentProofs
        issueId={id}
        proofs={proofs}
        editable
        uploadEnabled={photosEnabled()}
        cancelled={shipment.status === "cancelled"}
      />

      <section className="flex flex-col gap-3">
        <h2 className="text-[22px] font-semibold">
          สินค้าที่ส่ง ({shipment.lines.length.toLocaleString("th-TH")})
        </h2>
        <DataTable
          caption="สินค้าในรายการส่ง"
          columns={columns}
          rows={shipment.lines}
          getRowKey={(line) => line.productId}
        />
      </section>
    </div>
  );
}

async function LiveShipment({
  params,
}: {
  params: PageProps<"/shipments/[id]">["params"];
}) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) return null;
  return (
    <LiveRefresh
      liveKey={`shipment-${id}`}
      subscriptions={[{ table: "outbound_issues", filter: `id=eq.${id}` }]}
      className="mb-3"
    />
  );
}

export default function ShipmentDetailPage(
  props: PageProps<"/shipments/[id]">,
) {
  return (
    <>
      <PageHeader
        title="รายการส่งของออก"
        backHref="/shipments"
        backLabel="ส่งของออก"
      />
      <Suspense fallback={null}>
        <LiveShipment params={props.params} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ShipmentView params={props.params} />
      </Suspense>
    </>
  );
}
