import { ChevronRightIcon, ImageIcon } from "lucide-react";
import Link from "next/link";

import { StatusBadge } from "@/components/status-badge";
import {
  CELL,
  MobileLabel,
  ResponsiveTable,
  ROW,
  Th,
} from "@/components/responsive-table";
import { ActivityTag } from "@/features/shipments/components/activity-tag";
import { TrackingNumber } from "@/features/shipments/components/tracking-number";
import {
  itemsTotal,
  type PortalShipmentRow,
} from "@/features/shipments/export-columns";
import { shipmentStatusKey } from "@/features/shipments/status";
import { formatDateTime, formatNumber } from "@/lib/dates";
import { cn } from "@/lib/utils";

// How many items a row lists before it says "+ N รายการ".
const SHOWN_ITEMS = 3;

export function portalShipmentHref(issueNo: string): string {
  return `/portal/shipments/${encodeURIComponent(issueNo)}`;
}

// The brand owner's shipments: number and date, recipient, items, carrier and tracking number (copy
// and the carrier's page), status, activity and proofs. The number opens the shipment page. On a
// phone each shipment is a card with its status at the top.
export function PortalShipmentsTable({
  rows,
}: {
  rows: readonly PortalShipmentRow[];
}) {
  return (
    <ResponsiveTable
      caption="รายการส่งของ"
      testId="portal-shipments-table"
      minWidth="md:min-w-[64rem]"
      head={
        <>
          <Th en="Shipment No." th="เลขที่ / วันที่สร้าง" className="w-40" />
          <Th en="Recipient" th="ผู้รับ" />
          <Th en="Items" th="สินค้า" className="w-44" />
          <Th en="Carrier / Tracking" th="ขนส่ง / เลขพัสดุ" className="w-52" />
          <Th en="Status" th="สถานะ" className="w-32" />
          <Th en="Activity" th="กิจกรรม" className="w-48" />
          <Th en="Proofs" th="หลักฐาน" className="w-32" />
        </>
      }
    >
      {rows.map((row) => {
        const href = portalShipmentHref(row.issueNo);
        const hidden = row.items.length - SHOWN_ITEMS;
        return (
          <tr
            key={row.issueNo}
            className={ROW}
            data-shipment-status={row.status}
          >
            <td className={cn(CELL, "col-start-1 row-start-1")}>
              <Link
                href={href}
                prefetch={false}
                className="inline-flex min-h-11 items-center gap-1 font-mono text-[14px] font-bold text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
              >
                {row.issueNo}
                <ChevronRightIcon
                  className="size-4 shrink-0 md:hidden"
                  aria-hidden="true"
                />
              </Link>
              <span className="block text-[13px] text-muted-foreground tabular-nums">
                {formatDateTime(row.createdAt)}
              </span>
            </td>
            <td className={cn(CELL, "col-span-2")}>
              <span className="block font-semibold">{row.recipientName}</span>
              {row.recipientPhone ? (
                <span className="block font-mono text-[13px]">
                  {row.recipientPhone}
                </span>
              ) : null}
              <span className="line-clamp-2 text-[13px] text-muted-foreground">
                {row.recipientAddress}
                {row.recipientPostcode ? ` ${row.recipientPostcode}` : ""}
              </span>
            </td>
            <td className={cn(CELL, "col-span-2")}>
              <MobileLabel>สินค้า</MobileLabel>
              <ul className="inline md:block">
                {row.items.slice(0, SHOWN_ITEMS).map((item) => (
                  <li
                    key={item.sku}
                    className="inline after:content-[',_'] last:after:content-none md:block md:after:content-none"
                  >
                    <span className="font-mono text-[13px]">{item.sku}</span>
                    <span className="text-[13px] tabular-nums">
                      {" "}
                      × {formatNumber(item.qtyEa)}
                    </span>
                  </li>
                ))}
              </ul>
              <span className="block text-[13px] text-muted-foreground">
                {hidden > 0 ? `+ อีก ${formatNumber(hidden)} รายการ · ` : ""}
                รวม {formatNumber(itemsTotal(row.items))} ชิ้น
              </span>
            </td>
            <td className={cn(CELL, "col-span-2")}>
              <TrackingNumber
                carrier={row.carrier}
                trackingNo={row.carrierTrackingNo}
                linkTestId="portal-track-link"
              />
            </td>
            <td
              className={cn(
                CELL,
                "col-start-2 row-start-1 text-right md:text-left",
              )}
            >
              <StatusBadge status={shipmentStatusKey(row.status)} />
              {row.status === "delivered" && row.deliveredAt ? (
                <span className="mt-1 block text-[13px] text-muted-foreground tabular-nums">
                  ถึง {formatDateTime(row.deliveredAt)}
                </span>
              ) : null}
            </td>
            <td
              className={cn(
                CELL,
                "col-start-1 self-center",
                !row.activityRef && "max-md:hidden",
              )}
            >
              {row.activityRef ? (
                <ActivityTag activity={row.activityRef} />
              ) : (
                <span className="text-muted-foreground">-</span>
              )}
            </td>
            <td
              className={cn(
                CELL,
                // On a phone the proofs link sits at the right of the card, next to the activity.
                "col-start-2 self-center text-right md:text-left",
                row.proofCount === 0 && "max-md:hidden",
              )}
            >
              {row.proofCount > 0 ? (
                <Link
                  href={`${href}#proofs`}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center gap-1.5 font-semibold whitespace-nowrap text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
                >
                  <ImageIcon className="size-4 shrink-0" aria-hidden="true" />
                  หลักฐาน ({row.proofCount})
                </Link>
              ) : (
                <span className="text-muted-foreground">-</span>
              )}
            </td>
          </tr>
        );
      })}
    </ResponsiveTable>
  );
}
