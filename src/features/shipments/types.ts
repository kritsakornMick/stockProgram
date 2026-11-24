import type { ShipmentStatus } from "@/features/shipments/status";

export type ShipmentItem = { sku: string; name: string; qtyEa: number };

// A row of the shipment list. No money anywhere: a shipment is goods, a recipient and a carrier.
export type ShipmentRow = {
  sortKey: string;
  issueId: string;
  issueNo: string;
  createdAt: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  recipientName: string;
  recipientPhone: string | null;
  recipientAddress: string;
  recipientPostcode: string | null;
  carrier: string | null;
  carrierTrackingNo: string | null;
  status: ShipmentStatus;
  deliveredAt: string | null;
  statusNote: string | null;
  statusChangedAt: string | null;
  items: ShipmentItem[];
  // The activity / campaign the shipment belongs to (outbound_issues.activity_ref); the list reads
  // it with a second query, so it is missing on rows that did not.
  activityRef?: string | null;
};

export type ShipmentLine = {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  // What left the warehouse (positive), summed over the lots it came from.
  qtyEa: number;
};

export type ShipmentDetail = ShipmentRow & {
  warehouseCode: string;
  note: string | null;
  lines: ShipmentLine[];
};

export type ShipmentFilter = {
  customerId: string | null;
  status: ShipmentStatus | null;
  carrier: string | null;
  q: string | null;
  // Bangkok dates (YYYY-MM-DD) on the creation time; null = no limit.
  from?: string | null;
  to?: string | null;
  cursor: string | null;
};
