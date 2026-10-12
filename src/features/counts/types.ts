// Shapes the count pages and screens work with (Phase 5). The database functions of migration
// 20261012090001 produce the numbers; nothing is calculated in the browser.

export type CountStatus = "open" | "submitted" | "approved" | "cancelled";

export type CountScope =
  | { type: "all" }
  | { type: "locations"; locationIds: string[] }
  | { type: "products"; productIds: string[] };

export type CountListRow = {
  id: string;
  countNo: string;
  warehouseCode: string;
  status: CountStatus;
  blind: boolean;
  scope: CountScope;
  createdAt: string;
  createdByName: string;
  approvedAt: string | null;
};

export type CountHeader = {
  id: string;
  countNo: string;
  warehouseId: string;
  warehouseCode: string;
  status: CountStatus;
  blind: boolean;
  scope: CountScope;
  note: string | null;
  createdAt: string;
  createdByName: string;
  submittedAt: string | null;
  submittedByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
};

export type CountProgress = {
  locationsTotal: number;
  locationsDone: number;
  linesCounted: number;
  linesUncounted: number;
};

// One active line of a count. systemQty, delta and the current stock are null when they must not be
// shown (a staff user while the count is open and blind; the current stock only for an admin).
export type CountReviewLine = {
  lineId: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  customerCode: string;
  locationId: string;
  locationCode: string;
  lotId: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  countedQty: number;
  systemQty: number | null;
  delta: number | null;
  currentOnHand: number | null;
  afterApproval: number | null;
  versions: number;
  zeroConfirmed: boolean;
  appliedDelta: number | null;
  countedAt: string;
};

export type CountVariance = {
  lines: number;
  zeroVarianceLines: number;
  accuracyPct: number | null;
  unitsOver: number;
  unitsShort: number;
};

export type UncountedRow = {
  productId: string;
  sku: string;
  productName: string;
  locationId: string;
  locationCode: string;
  lotId: string | null;
  lotNo: string | null;
};

// A line as the scan screen lists it (no system quantity: the view does not have it).
export type CountedLine = {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  unit: string;
  locationId: string;
  locationCode: string;
  lotId: string | null;
  lotNo: string | null;
  countedQty: number;
  zeroConfirmed: boolean;
  countedAt: string;
};
