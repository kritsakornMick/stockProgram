// Shapes returned by the stock server actions to the scan screens.

export type ProductUom = { uom: string; label: string; qtyPerUnit: number };

export type ProductMatch = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  customerId: string;
  customerCode: string;
  qrCode: string;
  barcode: string | null;
  isActive: boolean;
  trackLots: boolean;
  trackExpiry: boolean;
  trackSerial: boolean;
  uoms: ProductUom[];
  // Set when the scanned code was the barcode of a pack size.
  matchedUom: string | null;
};

export type LocationMatch = {
  id: string;
  code: string;
  qrCode: string;
  kind: "storage" | "receiving" | "damaged" | "shipping";
  isActive: boolean;
  warehouseId: string;
  warehouseCode: string;
};

export type ReceiveResult = {
  movementId: number;
  qtyEa: number;
  balanceAfter: number;
  lotId: string | null;
  serials: string[];
};

export type FefoRow = {
  locationId: string | null;
  locationCode: string | null;
  lotId: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  qty: number;
};

export type FefoSuggestion = { rows: FefoRow[]; shortfall: number };

export type IssueResult = {
  qtyEa: number;
  override: boolean;
  allocations: {
    movementId: number;
    locationId: string;
    lotId: string | null;
    qty: number;
    balanceAfter: number;
  }[];
};

export type StockRow = {
  locationId: string;
  locationCode: string;
  locationKind: LocationMatch["kind"];
  lotId: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  daysToExpiry: number | null;
  onHand: number;
};

export type TransferResult = { fromBalance: number; toBalance: number };

export type AdjustResult = { balanceAfter: number; damagedMoved: boolean };

export type ReconciliationStatus =
  "ok" | "short" | "over" | "unexpected" | "bbd_mismatch";

export type ReconciliationRow = {
  productId: string;
  sku: string;
  productName: string;
  lotNo: string | null;
  expectedQty: number | null;
  receivedQty: number;
  difference: number | null;
  expectedExpiry: string | null;
  receivedExpiry: string | null;
  status: ReconciliationStatus;
};
