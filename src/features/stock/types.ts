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
  // THB per base unit, the default cost when none is typed at receiving.
  standardCost: number | null;
  // THB per base unit; null = no price set, 0 = free (samples, promotion goods).
  sellingPrice: number | null;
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
  // THB per EA and the value of this receipt line; null while no cost is known.
  unitCost: number | null;
  valueChange: number | null;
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
  // THB per EA and the revenue of this line; null when the issue had no price.
  unitPrice: number | null;
  revenue: number | null;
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

// A product shown in the suggestion list of the quick receive screen: the full match (so picking
// it needs no second lookup) and the stock on hand outside damaged locations, in base units.
export type ProductSuggestion = ProductMatch & { onHand: number };
