import "server-only";

import { z } from "zod";
import { createGuardedClient } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { daysBetween, parseYmd } from "@/lib/report-dates";
import type { ShipmentReportLine } from "./line-columns";
import { SHIPMENT_STATUSES } from "./status";

const date = z.string().refine((value) => parseYmd(value) !== null);
export const shipmentLinesFilterSchema = z
  .object({
    from: date,
    to: date,
    customer: z.uuid().nullable(),
    status: z.enum(SHIPMENT_STATUSES).nullable(),
    q: z.string().trim().max(100),
  })
  .refine((value) => {
    const days = daysBetween(value.from, value.to);
    return days !== null && days >= 0 && days <= 365;
  });
export type ShipmentLinesFilter = z.infer<typeof shipmentLinesFilterSchema>;

export async function loadShipmentLines(
  filters: ShipmentLinesFilter,
  portal: boolean,
  cursor: string | null = null,
  limit = 200,
): Promise<ShipmentReportLine[] | null> {
  const db = await createGuardedClient(
    portal ? ["customer"] : ["admin", "staff"],
  );
  const args = {
    p_from: filters.from,
    p_to: filters.to,
    p_status: filters.status ?? undefined,
    p_search: filters.q || undefined,
    p_cursor: cursor ?? undefined,
    p_limit: limit,
  };
  const result = portal
    ? await db.rpc("portal_shipment_lines", args)
    : await db.rpc("report_shipment_lines", {
        ...args,
        p_customer_id: filters.customer ?? undefined,
      });
  if (result.error) {
    logger.error("shipments.line_report_failed", result.error);
    return null;
  }
  return result.data;
}
