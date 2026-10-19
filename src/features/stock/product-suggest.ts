// Matching and ranking of the product suggestions on the quick receive screen. Pure functions
// (no database, no server-only), so they are unit tested and shared by the server action that
// finds candidates and the client that shows them.

export const SUGGEST_LIMIT = 8;

type Matchable = {
  sku: string;
  name: string;
  barcode: string | null;
  isActive: boolean;
};

// Lower rank = better. null = no match (or the product is inactive).
//   0 exact SKU or barcode
//   1 SKU or barcode starts with the term
//   2 name starts with the term
//   3 SKU or barcode contains the term
//   4 name contains the term
export function matchRank(item: Matchable, query: string): number | null {
  if (!item.isActive) return null;
  const term = normalize(query);
  if (term === "") return 5;
  const sku = normalize(item.sku);
  const barcode = normalize(item.barcode ?? "");
  const name = normalize(item.name);
  if (sku === term || (barcode !== "" && barcode === term)) return 0;
  if (sku.startsWith(term) || (barcode !== "" && barcode.startsWith(term))) {
    return 1;
  }
  if (name.startsWith(term)) return 2;
  if (sku.includes(term) || (barcode !== "" && barcode.includes(term))) {
    return 3;
  }
  if (name.includes(term)) return 4;
  return null;
}

// The best `limit` active products for the term: exact SKU/barcode, then prefix, then contains;
// ties by SKU. An empty term keeps every active product, ordered by SKU.
export function rankProducts<T extends Matchable>(
  items: readonly T[],
  query: string,
  limit: number = SUGGEST_LIMIT,
): T[] {
  const ranked: { item: T; rank: number }[] = [];
  for (const item of items) {
    const rank = matchRank(item, query);
    if (rank === null) continue;
    ranked.push({ item, rank });
  }
  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      compareText(a.item.sku, b.item.sku) ||
      compareText(a.item.name, b.item.name),
  );
  return ranked.slice(0, Math.max(limit, 0)).map((entry) => entry.item);
}

// ILIKE patterns for the candidate queries. LIKE wildcards in the term are escaped so "50%"
// searches for the literal text. `null` for a blank term.
export function likePatterns(
  raw: string,
): { exact: string; prefix: string; contains: string } | null {
  const term = raw.trim().slice(0, 100);
  if (term === "") return null;
  const escaped = term.replace(/[\\%_]/g, (char) => `\\${char}`);
  return {
    exact: escaped,
    prefix: `${escaped}%`,
    contains: `%${escaped}%`,
  };
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
