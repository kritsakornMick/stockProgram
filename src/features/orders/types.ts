import type { OrderStatusValue } from "@/lib/order-sla";

// Shapes returned by the order queries and actions.

export type OrderListRow = {
  id: string;
  orderNo: string;
  customerCode: string;
  warehouseCode: string;
  recipientName: string;
  status: OrderStatusValue;
  slaDueAt: string;
  createdAt: string;
  carrier: string | null;
  carrierOther: string | null;
  carrierTrackingNo: string | null;
  returnedQty: number;
  units: number;
  pickedUnits: number;
};

export type OrderItemRow = {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  trackSerial: boolean;
  trackLots: boolean;
  qty: number;
  pickedQty: number;
  returnedQty: number;
  unitPrice: number | null;
};

export type OrderPickRow = {
  id: string;
  orderItemId: string;
  sku: string;
  locationCode: string;
  lotNo: string | null;
  expiryDate: string | null;
  qty: number;
  pickedAt: string;
  overrideReason: string | null;
  reversed: boolean;
  serials: string[];
};

export type OrderReturnRow = {
  id: string;
  returnNo: string;
  reason: string;
  receivedAt: string;
  units: number;
};

export type OrderDetail = {
  id: string;
  orderNo: string;
  qrCode: string;
  trackingCode: string;
  status: OrderStatusValue;
  customerId: string;
  customerCode: string;
  customerName: string;
  warehouseId: string;
  warehouseCode: string;
  recipientName: string;
  recipientPhone: string | null;
  recipientAddress: string;
  recipientPostcode: string | null;
  carrier: string | null;
  carrierOther: string | null;
  carrierTrackingNo: string | null;
  note: string | null;
  slaDueAt: string;
  createdAt: string;
  pickingStartedAt: string | null;
  packedAt: string | null;
  shippedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  returnedQty: number;
};

export type PickSuggestion = {
  orderItemId: string;
  productId: string;
  locationId: string;
  locationCode: string;
  lotId: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  onHand: number;
  rank: number;
};

// What the pack and ship stations need to know about a scanned order.
export type OrderBrief = {
  id: string;
  orderNo: string;
  qrCode: string;
  status: OrderStatusValue;
  customerCode: string;
  recipientName: string;
  slaDueAt: string;
  items: { sku: string; name: string; qty: number; pickedQty: number }[];
  carrier: string | null;
  carrierTrackingNo: string | null;
};

export type AvailableRow = {
  productId: string;
  onHand: number;
  reserved: number;
  available: number;
};

export type ProductHit = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  sellingPrice: number | null;
  uoms: { uom: string; label: string; qtyPerUnit: number }[];
};

// A shipped order as the return form sees it.
export type ReturnableOrder = {
  id: string;
  orderNo: string;
  customerId: string;
  customerCode: string;
  warehouseId: string;
  status: OrderStatusValue;
  lines: {
    productId: string;
    sku: string;
    name: string;
    unit: string;
    trackSerial: boolean;
    trackLots: boolean;
    shipped: number;
    returned: number;
    lots: { id: string; lotNo: string }[];
  }[];
};

export type LocationOption = { id: string; code: string; kind: string };
