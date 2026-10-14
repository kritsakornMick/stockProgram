import { z } from "zod";

import type { ShipmentItem } from "@/features/shipments/types";

const itemsSchema = z.array(
  z.object({ sku: z.string(), name: z.string(), qty_ea: z.number() }),
);

// The `items` column of shipments_list / portal_shipments: [{ sku, name, qty_ea }]. Anything else
// reads as "no items" instead of breaking the page.
export function parseItems(value: unknown): ShipmentItem[] {
  const parsed = itemsSchema.safeParse(value);
  return parsed.success
    ? parsed.data.map((item) => ({
        sku: item.sku,
        name: item.name,
        qtyEa: item.qty_ea,
      }))
    : [];
}
