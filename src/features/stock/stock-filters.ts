import {
  signedIntParam,
  oneOf,
  textParam,
  uuidParam,
  type RawParams,
} from "@/lib/search-params";

// Filters of the stock list and its Excel export, read from URL parameters.

export const LOCATION_KINDS = [
  "storage",
  "receiving",
  "damaged",
  "shipping",
] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

export type StockFilters = {
  customerId: string;
  warehouseId: string;
  kind: LocationKind | "";
  q: string;
  withinDays: number | null;
  // Only the rows whose cost is unknown ("ไม่มีต้นทุน").
  noCost: boolean;
};

// Characters that mean something inside a PostgREST filter are removed from search text.
export function searchTerm(raw: string): string {
  return raw
    .replace(/[,()%_*"\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

export function parseStockFilters(params: RawParams): StockFilters {
  return {
    customerId: uuidParam(params.customer),
    warehouseId: uuidParam(params.warehouse),
    kind: oneOf(params.kind, ["", ...LOCATION_KINDS] as const, ""),
    q: searchTerm(textParam(params.q)),
    // "bbdWithin" is the name used by the dashboard links; -1 means already expired.
    withinDays: signedIntParam(params.bbdWithin ?? params.within, -1, 3650),
    noCost: textParam(params.nocost) === "1",
  };
}

export function stockFilterParams(filters: StockFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.customerId) query.set("customer", filters.customerId);
  if (filters.warehouseId) query.set("warehouse", filters.warehouseId);
  if (filters.kind) query.set("kind", filters.kind);
  if (filters.q) query.set("q", filters.q);
  if (filters.withinDays !== null)
    query.set("within", String(filters.withinDays));
  if (filters.noCost) query.set("nocost", "1");
  return query;
}
