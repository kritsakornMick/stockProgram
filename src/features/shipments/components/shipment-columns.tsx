import { PaperclipIcon } from "lucide-react";
import type { Column } from "@/components/data-table";
import { LinkButton } from "@/components/link-button";
import { CarrierMark } from "@/components/carrier-mark";
import { StatusBadge } from "@/components/status-badge";
import { shipmentStatusKey } from "@/features/shipments/status";
import type { ShipmentRow } from "@/features/shipments/types";
import { carrierTrackingUrl } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";

function TrackingCell({ row }: { row: ShipmentRow }) {
  if (!row.carrier && !row.carrierTrackingNo) {
    return <span className="text-muted-foreground">ยังไม่ใส่เลขพัสดุ</span>;
  }
  const url = carrierTrackingUrl(row.carrier, row.carrierTrackingNo);
  return (
    <span className="flex flex-col items-end md:items-start">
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

// The id of the print form on the list page (form="..."): a checkbox is submitted with that form
// wherever it sits, so the table needs no client code to select shipments for printing.
export const SLIP_FORM_ID = "slip-form";

export const SHIPMENT_COLUMNS: Column<ShipmentRow>[] = [
  {
    key: "select",
    header: "เลือกพิมพ์",
    cell: (row) =>
      row.status === "pending" || row.status === "shipped" ? (
        <input
          type="checkbox"
          name="id"
          value={row.issueId}
          form={SLIP_FORM_ID}
          aria-label={`เลือกพิมพ์ใบปะหน้า ${row.issueNo}`}
          data-testid="slip-select"
          className="size-6 accent-primary"
        />
      ) : null,
  },
  {
    key: "no",
    header: "เลขที่",
    cell: (row) => (
      <LinkButton
        href={`/shipments/${row.issueId}`}
        variant="secondary"
        size="sm"
      >
        {row.issueNo}
      </LinkButton>
    ),
  },
  {
    key: "date",
    header: "วันที่สร้าง",
    cell: (row) => formatDateTime(row.createdAt),
  },
  {
    key: "customer",
    header: "เจ้าของสินค้า",
    cell: (row) => row.customerCode,
    mono: true,
  },
  {
    key: "recipient",
    header: "ผู้รับ",
    cell: (row) => (
      <span className="flex flex-col items-end md:items-start">
        <span>{row.recipientName}</span>
        {row.recipientPhone ? (
          <span className="text-[13px] text-muted-foreground">
            {row.recipientPhone}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    key: "items",
    header: "สินค้า",
    cell: (row) => {
      const total = row.items.reduce((sum, item) => sum + item.qtyEa, 0);
      const first = row.items[0];
      return (
        <span className="flex flex-col items-end md:items-start">
          <span>
            {first ? `${first.sku}` : "-"}
            {row.items.length > 1 ? ` +${row.items.length - 1}` : ""}
          </span>
          <span className="text-[13px] text-muted-foreground">
            รวม {total.toLocaleString("th-TH")} ชิ้น
          </span>
        </span>
      );
    },
  },
  { key: "activity", header: "กิจกรรม", cell: (row) => row.activityRef ?? "-" },
  {
    key: "proofs",
    header: "หลักฐาน",
    cell: (row) =>
      row.proofCount > 0 ? (
        <LinkButton
          href={`/shipments/${row.issueId}#proofs`}
          variant="secondary"
          size="sm"
        >
          <PaperclipIcon aria-hidden="true" />
          {row.proofCount} ไฟล์
        </LinkButton>
      ) : (
        "-"
      ),
  },
  {
    key: "tracking",
    header: "ขนส่ง / เลขพัสดุ",
    cell: (row) => <TrackingCell row={row} />,
  },
  {
    key: "status",
    header: "สถานะ",
    cell: (row) => <StatusBadge status={shipmentStatusKey(row.status)} />,
  },
];
