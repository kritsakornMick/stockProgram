import { describe, expect, it } from "vitest";

import { formatPieces, splitPieces, unitsOf } from "@/lib/units";

const MILK = { piecesPerPack: 6, piecesPerCarton: 24 };
const PLAIN = { piecesPerPack: null, piecesPerCarton: null };

describe("units", () => {
  it("offers the units a product has, the biggest first", () => {
    expect(unitsOf(MILK)).toEqual(["carton", "pack", "piece"]);
    expect(unitsOf({ piecesPerPack: null, piecesPerCarton: 12 })).toEqual([
      "carton",
      "piece",
    ]);
    expect(unitsOf(PLAIN)).toEqual(["piece"]);
  });

  it.each([
    [71, "2 ลัง 3 แพ็ค 5 ชิ้น"],
    [48, "2 ลัง"],
    [6, "1 แพ็ค"],
    [0, "0 ชิ้น"],
    [-30, "-1 ลัง 1 แพ็ค"],
  ])("writes %d pieces of milk as %s", (pieces, text) => {
    expect(formatPieces(pieces, MILK)).toBe(text);
  });

  it("writes a product without packs in pieces", () => {
    expect(formatPieces(1500, PLAIN)).toBe("1,500 ชิ้น");
  });

  it("never loses a piece", () => {
    for (const sizes of [MILK, { piecesPerPack: 7, piecesPerCarton: 30 }]) {
      for (let pieces = 0; pieces < 400; pieces++) {
        const split = splitPieces(pieces, sizes);
        expect(
          split.carton * sizes.piecesPerCarton +
            split.pack * sizes.piecesPerPack +
            split.piece,
        ).toBe(pieces);
      }
    }
  });
});
