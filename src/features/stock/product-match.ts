import type { ProductMatch } from "@/features/stock/types";

// How a products row (with its customer and pack sizes) becomes the ProductMatch the scan
// screens use. Shared by the lookup actions.

export const PRODUCT_SELECT =
  "id, sku, name, unit, customer_id, qr_code, barcode, is_active, track_lots, track_expiry, track_serial, standard_cost, selling_price, customers(code), product_uoms(uom, label, qty_per_unit, is_active)";

export type ProductRow = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  customer_id: string;
  qr_code: string;
  barcode: string | null;
  is_active: boolean;
  track_lots: boolean;
  track_expiry: boolean;
  track_serial: boolean;
  standard_cost: number | null;
  selling_price: number | null;
  customers: { code: string } | null;
  product_uoms: {
    uom: string;
    label: string;
    qty_per_unit: number;
    is_active: boolean;
  }[];
};

export function toProductMatch(
  row: ProductRow,
  matchedUom: string | null,
): ProductMatch {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    customerId: row.customer_id,
    customerCode: row.customers?.code ?? "",
    qrCode: row.qr_code,
    barcode: row.barcode,
    isActive: row.is_active,
    trackLots: row.track_lots,
    trackExpiry: row.track_expiry,
    trackSerial: row.track_serial,
    standardCost: row.standard_cost,
    sellingPrice: row.selling_price,
    uoms: row.product_uoms
      .filter((uom) => uom.is_active)
      .map((uom) => ({
        uom: uom.uom,
        label: uom.label,
        qtyPerUnit: uom.qty_per_unit,
      }))
      .sort((a, b) => a.qtyPerUnit - b.qtyPerUnit),
    matchedUom,
  };
}
