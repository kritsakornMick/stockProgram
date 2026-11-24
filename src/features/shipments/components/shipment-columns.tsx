import { TagIcon } from "lucide-react";
import Link from "next/link";

import { CarrierMark } from "@/components/carrier-mark";
import type { Column } from "@/components/data-table";
import { StatusBadge } from "@/components/status-badge";
import { itemsTotal } from "@/features/shipments/export-columns";
import { shipmentStatusKey } from "@/features/shipments/status";
import type { ShipmentRow } from "@/features/shipments/types";
import { carrierTrackingUrl } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";

const SHOWN_ITEMS = 2;

function NumberCell({ row }: { row: ShipmentRow }) {
  return (
    <span className="flex flex-col items-end md:items-start md:text-left">
      <Link
        href={`/shipments/${row.issueId}`}
        className="font-mono text-[14px] font-bold whitespace-nowrap text-primary hover:underline"
        data-testid="shipment-link"
      >
        {row.issueNo}
      </Link>
      <span className="text-[13px] text-muted-foreground">
        {formatDateTime(row.createdAt)}
      </span>
      <span className="font-mono text-[12px] text-muted-foreground">
        {row.customerCode}
      </span>
    </span>
  );
}

function RecipientCell({ row }: { row: ShipmentRow }) {
  return (
    <span className="flex max-w-[18rem] flex-col items-end md:items-start md:text-left">
      <span className="font-semibold">{row.recipientName}</span>
      {row.recipientPhone ? (
        <span className="font-mono text-[13px]">{row.recipientPhone}</span>
      ) : null}
      <span className="line-clamp-2 text-[13px] text-muted-foreground">
        {row.recipientAddress}
        {row.recipientPostcode ? ` ${row.recipientPostcode}` : ""}
      </span>
    </span>
  );
}

// "2B26100000221 × 42" for the first two products, then "+ อีก N รายการ · รวม T ชิ้น".
function ItemsCell({ row }: { row: ShipmentRow }) {
  const shown = row.items.slice(0, SHOWN_ITEMS);
  const more = row.items.length - shown.length;
  const total = itemsTotal(row.items);
  return (
    <span className="flex flex-col items-end gap-0.5 md:items-start md:text-left">
      {shown.map((item) => (
        <span
          key={item.sku}
          className="font-mono text-[13px] font-semibold"
          title={item.name}
        >
          {item.sku} × {item.qtyEa.toLocaleString("th-TH")}
        </span>
      ))}
      <span className="text-[13px] whitespace-nowrap text-muted-foreground">
        {more > 0 ? `+ อีก ${more} รายการ · ` : ""}รวม{" "}
        {total.toLocaleString("th-TH")} ชิ้น
      </span>
    </span>
  );
}

function TrackingCell({ row }: { row: ShipmentRow }) {
  if (!row.carrier && !row.carrierTrackingNo) {
    return <span className="text-muted-foreground">ยังไม่ใส่เลขพัสดุ</span>;
  }
  const url = carrierTrackingUrl(row.carrier, row.carrierTrackingNo);
  return (
    <span className="flex flex-col items-end gap-1 md:items-start md:text-left">
      <CarrierMark code={row.carrier} />
      {row.carrierTrackingNo ? (
        url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-[13px] text-info hover:underline"
          >
            {row.carrierTrackingNo}
          </a>
        ) : (
          <span className="font-mono text-[13px]">{row.carrierTrackingNo}</span>
        )
      ) : null}
    </span>
  );
}

function ActivityCell({ row }: { row: ShipmentRow }) {
  if (!row.activityRef) return <span className="text-muted-foreground">-</span>;
  return (
    <span className="inline-flex max-w-[14rem] items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-1 text-[13px] font-medium">
      <TagIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate" title={row.activityRef}>
        {row.activityRef}
      </span>
    </span>
  );
}

// The columns of the shipment list: English title with the Thai name under it. "หลักฐาน" (proof of
// delivery) has no data behind it yet, so it shows "-".
export const SHIPMENT_COLUMNS: Column<ShipmentRow>[] = [
  {
    key: "no",
    header: "Shipment No.",
    subheader: "เลขที่ / วันที่สร้าง",
    cell: (row) => <NumberCell row={row} />,
  },
  {
    key: "recipient",
    header: "Recipient",
    subheader: "ผู้รับ",
    cell: (row) => <RecipientCell row={row} />,
  },
  {
    key: "items",
    header: "Items",
    subheader: "สินค้า",
    cell: (row) => <ItemsCell row={row} />,
  },
  {
    key: "tracking",
    header: "Carrier / Tracking",
    subheader: "ขนส่ง / เลขพัสดุ",
    cell: (row) => <TrackingCell row={row} />,
  },
  {
    key: "status",
    header: "Status",
    subheader: "สถานะ",
    cell: (row) => <StatusBadge status={shipmentStatusKey(row.status)} />,
  },
  {
    key: "activity",
    header: "Activity",
    subheader: "กิจกรรม",
    cell: (row) => <ActivityCell row={row} />,
  },
  {
    key: "proofs",
    header: "Proofs",
    subheader: "หลักฐาน",
    cell: () => <span className="text-muted-foreground">-</span>,
  },
];
