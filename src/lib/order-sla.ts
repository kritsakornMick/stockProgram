// Display rules for the delivery deadline of an order (the database computes the due time:
// private.compute_sla_due). An order is overdue while it is still open and the due time has passed.

export type OrderStatusValue =
  "pending" | "picking" | "packed" | "shipped" | "cancelled";

export function isOpenOrder(status: OrderStatusValue): boolean {
  return status === "pending" || status === "picking" || status === "packed";
}

export function isOverdue(
  status: OrderStatusValue,
  slaDueAt: string,
  now: Date = new Date(),
): boolean {
  if (!isOpenOrder(status)) return false;
  const due = new Date(slaDueAt).getTime();
  return !Number.isNaN(due) && now.getTime() > due;
}

// "เกินกำหนด 3 ชม." or "เหลือ 5 ชม." (whole hours, or minutes under an hour).
export function slaText(
  status: OrderStatusValue,
  slaDueAt: string,
  now: Date = new Date(),
): string | null {
  if (!isOpenOrder(status)) return null;
  const due = new Date(slaDueAt).getTime();
  if (Number.isNaN(due)) return null;
  const diffMinutes = Math.round((due - now.getTime()) / 60_000);
  const minutes = Math.abs(diffMinutes);
  const span =
    minutes >= 60
      ? `${Math.floor(minutes / 60).toLocaleString("th-TH")} ชม.`
      : `${minutes.toLocaleString("th-TH")} นาที`;
  return diffMinutes < 0 ? `เกินกำหนด ${span}` : `เหลือ ${span}`;
}
