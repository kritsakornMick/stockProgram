import { describe, expect, it } from "vitest";

import { checkLines, type MoveLine } from "@/lib/move-lines";
import type { PickedProduct } from "@/lib/queries";

const TODAY = "2026-12-29";
const MILK: PickedProduct = {
  id: "milk",
  code: "MILK-1",
  name: "นม",
  categoryName: "Product Complaints",
  piecesPerPack: 6,
  piecesPerCarton: 24,
  tracksExpiry: true,
  imageFile: null,
  qty: 40,
  balances: [
    { expiry: "2026-12-01", qty: 10 },
    { expiry: "2027-06-30", qty: 30 },
  ],
};

let next = 0;
const line = (values: Partial<MoveLine>): MoveLine => ({
  id: `line-${++next}`,
  product: MILK,
  unit: "piece",
  qty: "1",
  expiry: "",
  ...values,
});
const problems = (kind: "in" | "out", ...lines: MoveLine[]) => {
  const found = checkLines(kind, lines, TODAY);
  return lines.map((item) => found.get(item.id) ?? null);
};

describe("checkLines", () => {
  it.each(["", "0", "-1", "1.5", "abc"])("refuses the number %j", (qty) => {
    expect(problems("in", line({ qty, expiry: "2027-01-01" }))[0]).not.toBe(
      null,
    );
  });

  it("asks for the expiry date of goods in", () => {
    expect(problems("in", line({}))).toEqual(["ใส่วันหมดอายุ"]);
    expect(problems("in", line({ expiry: "2027-01-01" }))).toEqual([null]);
  });

  it("does not count expired goods, unless their date is chosen", () => {
    expect(problems("out", line({ qty: "30" }))).toEqual([null]);
    expect(problems("out", line({ qty: "31" }))).toEqual([
      "ของไม่พอ เบิกได้อีก 30 ชิ้น",
    ]);
    expect(problems("out", line({ qty: "10", expiry: "2026-12-01" }))).toEqual([
      null,
    ]);
  });

  it("counts in the unit that is chosen", () => {
    expect(problems("out", line({ qty: "1", unit: "carton" }))).toEqual([null]);
    expect(problems("out", line({ qty: "2", unit: "carton" }))[0]).toMatch(
      "ของไม่พอ",
    );
  });

  it("lets two rows of the same goods share what is on hand", () => {
    expect(problems("out", line({ qty: "20" }), line({ qty: "20" }))).toEqual([
      null,
      "ของไม่พอ เบิกได้อีก 10 ชิ้น",
    ]);
  });
});
