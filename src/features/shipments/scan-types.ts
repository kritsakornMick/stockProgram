import type { ShipmentStatus } from "@/features/shipments/status";
import type { ShipmentRow } from "@/features/shipments/types";

// A shipment as the dispatch scan screen shows it. Staff see the full recipient phone (they
// already do on the shipment list and detail). No money, no internal customer id beyond what the
// filter needs.
export type ScanShipment = {
  issueId: string;
  issueNo: string;
  status: ShipmentStatus;
  createdAt: string;
  customerCode: string;
  customerName: string;
  recipientName: string;
  recipientPhone: string | null;
  recipientAddress: string;
  recipientPostcode: string | null;
  carrier: string | null;
  trackingNo: string | null;
  activityRef: string | null;
  items: { sku: string; name: string; qtyEa: number }[];
};

export function toScanShipment(row: ShipmentRow): ScanShipment {
  return {
    issueId: row.issueId,
    issueNo: row.issueNo,
    status: row.status,
    createdAt: row.createdAt,
    customerCode: row.customerCode,
    customerName: row.customerName,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    recipientAddress: row.recipientAddress,
    recipientPostcode: row.recipientPostcode,
    carrier: row.carrier,
    trackingNo: row.carrierTrackingNo,
    activityRef: row.activityRef,
    items: row.items.map((item) => ({
      sku: item.sku,
      name: item.name,
      qtyEa: item.qtyEa,
    })),
  };
}
