// Stock is counted in pieces. A pack and a carton are only ways to type and to show a number.

export type Unit = "piece" | "pack" | "carton";
export type PackSizes = {
  piecesPerPack: number | null;
  piecesPerCarton: number | null;
};

export const UNIT_LABELS: Record<Unit, string> = {
  carton: "ลัง",
  pack: "แพ็ค",
  piece: "ชิ้น",
};

export function unitSize(unit: Unit, sizes: PackSizes): number | null {
  if (unit === "piece") return 1;
  return unit === "pack" ? sizes.piecesPerPack : sizes.piecesPerCarton;
}

// The units a product can be typed in, the biggest first.
export function unitsOf(sizes: PackSizes): Unit[] {
  return (["carton", "pack", "piece"] as const).filter(
    (unit) => unitSize(unit, sizes) !== null,
  );
}

// 71 pieces of a product with 24 in a carton and 6 in a pack: { carton: 2, pack: 3, piece: 5 }.
export function splitPieces(
  pieces: number,
  sizes: PackSizes,
): Record<Unit, number> {
  let left = Math.abs(pieces);
  const result: Record<Unit, number> = { carton: 0, pack: 0, piece: 0 };
  for (const unit of unitsOf(sizes)) {
    const size = unitSize(unit, sizes) as number;
    result[unit] = Math.floor(left / size);
    left -= result[unit] * size;
  }
  return result;
}

// "2 ลัง 3 แพ็ค 5 ชิ้น", or "71 ชิ้น" for a product without packs.
export function formatPieces(pieces: number, sizes: PackSizes): string {
  const split = splitPieces(pieces, sizes);
  const parts = unitsOf(sizes)
    .filter((unit) => split[unit] > 0)
    .map(
      (unit) => `${split[unit].toLocaleString("th-TH")} ${UNIT_LABELS[unit]}`,
    );
  const text = parts.length > 0 ? parts.join(" ") : "0 ชิ้น";
  return pieces < 0 ? `-${text}` : text;
}

export function hasPacks(sizes: PackSizes): boolean {
  return sizes.piecesPerPack !== null || sizes.piecesPerCarton !== null;
}
