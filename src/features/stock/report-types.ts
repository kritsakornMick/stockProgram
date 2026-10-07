// Shapes shared by the movements report page and its server action.

export type MovementRow = {
  id: number;
  createdAt: string;
  movementType: string;
  sku: string;
  productName: string;
  customerCode: string;
  warehouseCode: string;
  locationCode: string;
  lotNo: string | null;
  expiryDate: string | null;
  qtyChange: number;
  balanceAfter: number;
  enteredUom: string | null;
  enteredQty: number | null;
  reason: string | null;
  referenceNo: string | null;
  actorName: string | null;
};

export const MOVEMENTS_PAGE = 50;
