import type { Database } from "@/types/database";

type LineApiRow =
  Database["public"]["Functions"]["portal_shipment_lines"]["Returns"][number];

// One line of a shipment as the customer's shipment page shows it: the product, the lot and its
// BBD, and how many left the warehouse. No money, no location, no staff name.
export type PortalShipmentLine = {
  key: string;
  sku: string;
  name: string;
  description: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  qtyEa: number;
};

// The lines of one shipment from portal_shipment_lines. The function searches with "contains", so
// only the rows of exactly this shipment number are kept, and only the fields the page shows.
export function toShipmentDetailLines(
  rows: readonly LineApiRow[],
  issueNo: string,
): PortalShipmentLine[] {
  return rows
    .filter((row) => row.issue_no === issueNo)
    .map((row) => ({
      key: row.sort_key,
      sku: row.sku,
      name: row.product_name,
      description: row.product_description,
      lotNo: row.lot_no,
      expiryDate: row.expiry_date,
      qtyEa: Number(row.qty_ea),
    }));
}

// The shipment's own note and delivery document number, from the first line of that shipment.
export function shipmentLineExtras(
  rows: readonly LineApiRow[],
  issueNo: string,
): { note: string | null; deliveryDocNo: string | null } {
  const first = rows.find((row) => row.issue_no === issueNo);
  return {
    note: first?.note ?? null,
    deliveryDocNo: first?.delivery_doc_no ?? null,
  };
}
