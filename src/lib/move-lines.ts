import type { PickedProduct } from "@/lib/queries";
import { UNIT_LABELS, unitSize, type Unit } from "@/lib/units";

// One row of the receive or take-out screen, as typed.
export type MoveLine = {
  id: string;
  product: PickedProduct;
  unit: Unit;
  qty: string;
  // Goods in: the date typed. Goods out: "" = let the system choose, or one of the dates on hand.
  expiry: string;
};

export function linePieces(line: MoveLine): number | null {
  const size = unitSize(line.unit, line.product);
  const text = line.qty.replace(/,/g, "").trim();
  if (size === null || !/^\d{1,8}$/.test(text)) return null;
  const pieces = Number(text) * size;
  return pieces > 0 && pieces <= 10_000_000 ? pieces : null;
}

// How many pieces a take-out row can use: the date it names, or everything that is not expired.
export function lineAvailable(line: MoveLine, today: string): number {
  return line.product.balances
    .filter((balance) =>
      line.expiry
        ? balance.expiry === line.expiry
        : balance.expiry === null || balance.expiry >= today,
    )
    .reduce((sum, balance) => sum + balance.qty, 0);
}

// What is wrong with each row, in Thai; no entry = the row is fine. The database checks everything again.
export function checkLines(
  kind: "in" | "out",
  lines: MoveLine[],
  today: string,
): Map<string, string> {
  const problems = new Map<string, string>();
  const used = new Map<string, number>();
  for (const line of lines) {
    const pieces = linePieces(line);
    if (pieces === null) {
      problems.set(
        line.id,
        line.qty.trim() === "" ? "ใส่จำนวน" : "จำนวนไม่ถูกต้อง",
      );
      continue;
    }
    if (kind === "in") {
      if (line.product.tracksExpiry && !line.expiry) {
        problems.set(line.id, "ใส่วันหมดอายุ");
      }
      continue;
    }
    // Two rows of the same goods share what is on hand.
    const key = `${line.product.id} ${line.expiry}`;
    const available = lineAvailable(line, today) - (used.get(key) ?? 0);
    if (pieces > available) {
      problems.set(
        line.id,
        `ของไม่พอ เบิกได้อีก ${Math.max(0, available).toLocaleString("th-TH")} ${UNIT_LABELS.piece}`,
      );
    }
    used.set(key, (used.get(key) ?? 0) + pieces);
  }
  return problems;
}
