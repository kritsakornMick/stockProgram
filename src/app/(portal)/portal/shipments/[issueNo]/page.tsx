import {
  CalendarIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileTextIcon,
  MapPinIcon,
  PackageIcon,
  StickyNoteIcon,
  TruckIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { CarrierMark } from "@/components/carrier-mark";
import { CopyButton } from "@/components/copy-button";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Timeline } from "@/components/timeline";
import { ShipmentDetailSkeleton } from "@/features/portal/components/portal-skeleton";
import { ActivityTag } from "@/features/shipments/components/activity-tag";
import { ShipmentEventsTimeline } from "@/features/shipments/components/shipment-events-timeline";
import { ShipmentProofs } from "@/features/shipments/components/shipment-proofs";
import type { PortalShipmentLine } from "@/features/shipments/detail";
import { itemsTotal } from "@/features/shipments/export-columns";
import {
  loadPortalShipmentDetail,
  type PortalShipmentDetail,
} from "@/features/shipments/proof-queries";
import { shipmentStatusKey } from "@/features/shipments/status";
import { shipmentTimelineSteps } from "@/features/shipments/timeline";
import { carrierLabel, carrierTrackingUrl } from "@/lib/carriers";
import { formatBbd, formatDateTime, formatNumber } from "@/lib/dates";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "รายการส่งของ · Pinnacle Express",
};

function Card({
  title,
  icon: Icon,
  aside,
  children,
}: {
  title: string;
  icon: typeof TruckIcon;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[18px] font-semibold md:text-[20px]">
          <Icon
            className="size-5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Lines({ lines }: { lines: readonly PortalShipmentLine[] }) {
  return (
    <div>
      <div
        aria-hidden="true"
        className="hidden grid-cols-[minmax(0,1fr)_10rem_7rem_6rem] gap-x-4 border-b border-border pb-2 text-[13px] font-semibold text-muted-foreground md:grid"
      >
        <span>สินค้า</span>
        <span>ล็อต</span>
        <span>BBD</span>
        <span className="text-right">จำนวน (EA)</span>
      </div>
      <ul className="divide-y divide-border" aria-label="รายการสินค้า">
        {lines.map((line) => {
          const noLot = line.lotNo === null && line.expiryDate === null;
          return (
            <li
              key={line.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3 md:grid-cols-[minmax(0,1fr)_10rem_7rem_6rem] md:items-center"
            >
              <div className="min-w-0">
                <span className="block leading-snug font-semibold">
                  {line.name}
                </span>
                <span className="block truncate font-mono text-[13px] text-muted-foreground">
                  {line.sku}
                </span>
                {line.description ? (
                  <span className="line-clamp-1 text-[13px] text-muted-foreground">
                    {line.description}
                  </span>
                ) : null}
              </div>
              <span
                className={cn(
                  "col-start-1 text-[14px] md:col-start-auto",
                  noLot && "max-md:hidden",
                )}
              >
                <span className="text-muted-foreground md:hidden">ล็อต </span>
                <span className="font-mono">{line.lotNo ?? "-"}</span>
              </span>
              <span
                className={cn(
                  "col-start-2 row-start-2 text-right text-[14px] tabular-nums md:col-start-auto md:row-start-auto md:text-left",
                  noLot && "max-md:hidden",
                )}
              >
                <span className="text-muted-foreground md:hidden">BBD </span>
                {formatBbd(line.expiryDate)}
              </span>
              <span className="col-start-2 row-start-1 text-right text-[18px] font-bold tabular-nums md:col-start-auto md:row-start-auto md:text-[16px]">
                {formatNumber(line.qtyEa)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Detail({ data }: { data: PortalShipmentDetail }) {
  const shipment = data.shipment;
  const trackingUrl = shipment
    ? carrierTrackingUrl(shipment.carrier, shipment.carrierTrackingNo)
    : null;
  const total = data.lines
    ? data.lines.reduce((sum, line) => sum + line.qtyEa, 0)
    : shipment
      ? itemsTotal(shipment.items)
      : 0;
  const carrierText = shipment?.carrier
    ? [carrierLabel(shipment.carrier), shipment.carrierTrackingNo]
        .filter(Boolean)
        .join(" · ")
    : null;

  return (
    <div className="flex flex-col gap-4 md:gap-5" data-testid="portal-shipment">
      <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-muted-foreground">
              เลขที่รายการส่ง
            </p>
            <p className="flex items-center gap-1">
              <span className="font-mono text-[20px] font-bold md:text-[22px]">
                {data.issueNo}
              </span>
              <CopyButton
                value={data.issueNo}
                label={`เลขที่รายการส่ง ${data.issueNo}`}
              />
            </p>
          </div>
          {shipment ? (
            <StatusBadge
              status={shipmentStatusKey(shipment.status)}
              size="scan"
            />
          ) : null}
        </div>

        {shipment ? (
          <div className="flex flex-col gap-3 border-t border-border pt-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground">
                <TruckIcon className="size-4" aria-hidden="true" />
                เลขพัสดุ
              </p>
              {shipment.carrier ? (
                <CarrierMark code={shipment.carrier} className="mt-1" />
              ) : null}
              {shipment.carrierTrackingNo ? (
                <p className="flex items-center gap-1">
                  <span
                    className="truncate font-mono text-[24px] font-bold tracking-wide md:text-[28px]"
                    data-testid="portal-shipment-tracking"
                  >
                    {shipment.carrierTrackingNo}
                  </span>
                  <CopyButton
                    value={shipment.carrierTrackingNo}
                    label={`เลขพัสดุ ${shipment.carrierTrackingNo}`}
                  />
                </p>
              ) : (
                <p className="text-[16px] text-muted-foreground">
                  ยังไม่มีเลขพัสดุ คลังจะใส่ให้เมื่อส่งของกับขนส่ง
                </p>
              )}
            </div>
            {trackingUrl ? (
              <a
                href={trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 w-fit items-center gap-2 rounded-full border border-border bg-secondary px-4 font-semibold whitespace-nowrap text-secondary-foreground shadow-[0_2px_8px_rgb(26_26_26/0.12)] outline-none hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <ExternalLinkIcon className="size-5" aria-hidden="true" />
                ติดตามพัสดุที่เว็บขนส่ง
                <span className="sr-only">(เปิดแท็บใหม่)</span>
              </a>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px] text-muted-foreground">
          {shipment ? (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <CalendarIcon className="size-4" aria-hidden="true" />
              สร้างเมื่อ {formatDateTime(shipment.createdAt)}
            </span>
          ) : null}
          {shipment?.status === "delivered" && shipment.deliveredAt ? (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <CheckCircle2Icon className="size-4" aria-hidden="true" />
              ถึงผู้รับ {formatDateTime(shipment.deliveredAt)}
            </span>
          ) : null}
          {data.deliveryDocNo &&
          data.deliveryDocNo !== shipment?.carrierTrackingNo ? (
            <span className="inline-flex items-center gap-1.5">
              <FileTextIcon className="size-4" aria-hidden="true" />
              เอกสารการส่ง{" "}
              <span className="font-mono text-foreground">
                {data.deliveryDocNo}
              </span>
            </span>
          ) : null}
          {data.activityRef ? (
            <ActivityTag activity={data.activityRef} />
          ) : null}
        </div>
      </section>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex flex-col gap-4 md:gap-5 lg:col-start-2 lg:row-start-1">
          <Card title="สถานะการจัดส่ง" icon={TruckIcon}>
            {shipment && data.events && data.events.length > 0 ? (
              <ShipmentEventsTimeline
                events={data.events}
                status={shipment.status}
              />
            ) : shipment ? (
              <Timeline
                testId="shipment-timeline"
                steps={shipmentTimelineSteps({
                  status: shipment.status,
                  createdAt: shipment.createdAt,
                  deliveredAt: shipment.deliveredAt,
                  carrierText,
                }).map((step) => ({
                  key: step.key,
                  label: step.label,
                  state: step.state,
                  detail: step.at ? formatDateTime(step.at) : step.note,
                }))}
              />
            ) : (
              <p className="text-muted-foreground">
                อ่านสถานะไม่สำเร็จ กรุณาโหลดหน้านี้ใหม่
              </p>
            )}
          </Card>
          {data.note ? (
            <Card title="หมายเหตุ" icon={StickyNoteIcon}>
              <p className="break-words">{data.note}</p>
            </Card>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:col-start-1 lg:row-start-1">
          {shipment ? (
            <Card title="ผู้รับ" icon={MapPinIcon}>
              <div className="flex flex-col gap-0.5">
                <p className="text-[17px] font-semibold">
                  {shipment.recipientName}
                </p>
                {shipment.recipientPhone ? (
                  <p className="font-mono text-[14px]">
                    {shipment.recipientPhone}
                  </p>
                ) : null}
                <p className="text-muted-foreground">
                  {shipment.recipientAddress}
                  {shipment.recipientPostcode
                    ? ` ${shipment.recipientPostcode}`
                    : ""}
                </p>
              </div>
            </Card>
          ) : null}

          <Card
            title="รายการสินค้า"
            icon={PackageIcon}
            aside={
              total > 0 ? (
                <span className="text-[14px] text-muted-foreground tabular-nums">
                  รวม {formatNumber(total)} ชิ้น
                </span>
              ) : null
            }
          >
            {data.lines && data.lines.length > 0 ? (
              <Lines lines={data.lines} />
            ) : shipment && shipment.items.length > 0 ? (
              <Lines
                lines={shipment.items.map((item) => ({
                  key: item.sku,
                  sku: item.sku,
                  name: item.name,
                  description: null,
                  lotNo: null,
                  expiryDate: null,
                  qtyEa: item.qtyEa,
                }))}
              />
            ) : (
              <p className="text-muted-foreground">
                {shipment?.status === "cancelled"
                  ? "รายการนี้ถูกยกเลิกแล้ว สินค้ากลับเข้าสต็อก"
                  : "ไม่มีรายการสินค้า"}
              </p>
            )}
          </Card>

          <ShipmentProofs issueId={data.id} proofs={data.proofs} />
        </div>
      </div>
    </div>
  );
}

async function Shipment({ params }: { params: Promise<{ issueNo: string }> }) {
  const { issueNo } = await params;
  if (!/^GI-[0-9]{8}-[0-9]+$/.test(issueNo)) notFound();
  const data = await loadPortalShipmentDetail(issueNo);
  if (!data) notFound();
  return <Detail data={data} />;
}

// One shipment of the brand owner: number and status, the tracking number to copy, the recipient,
// the items with their lot and BBD, the status timeline and the proofs of delivery. Read only.
export default function PortalShipmentPage({
  params,
}: {
  params: Promise<{ issueNo: string }>;
}) {
  return (
    <>
      <PageHeader
        title="รายละเอียดการส่ง"
        backHref="/portal?tab=shipments"
        backLabel="รายการส่งของ"
      />
      <Suspense fallback={<ShipmentDetailSkeleton />}>
        <Shipment params={params} />
      </Suspense>
    </>
  );
}
