"use server";

import { z } from "zod";

import { withProductPrices } from "@/features/products/prices";
import {
  PRODUCT_SELECT,
  toProductMatch,
  type ProductRow,
} from "@/features/stock/product-match";
import type { ProductMatch } from "@/features/stock/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { cleanScan, parseScan } from "@/lib/qr";
import { createClient } from "@/lib/supabase/server";
import { formatPackQty } from "@/lib/uom";

// The "scan to look up" page (docs/phase-3b D6): one scan input that finds a product (by QR,
// barcode, pack barcode or material code), a location, or a serial number. Read only; staff and
// MFA-verified admins. The scanned code is untrusted: it is only ever a query parameter.

const STAFF = ["admin", "staff"] as const;

export type StockLine = {
  locationCode: string;
  warehouseCode: string;
  locationKind: string;
  customerCode: string;
  sku: string;
  productName: string;
  unit: string;
  lotNo: string | null;
  expiryDate: string | null;
  daysToExpiry: number | null;
  onHand: number;
  unitCost: number | null;
  valueThb: number | null;
};

export type ProductCard = {
  product: ProductMatch;
  totalEa: number;
  packDisplay: string;
  // Value of the stock from the database (pools without a cost are not in it).
  valueThb: number | null;
  linesWithoutCost: number;
  lines: StockLine[];
  movements: {
    id: number;
    createdAt: string;
    type: string;
    qtyChange: number;
    locationCode: string;
    lotNo: string | null;
    reason: string | null;
  }[];
};

export type ScanLookup =
  | { kind: "product"; card: ProductCard }
  | { kind: "choices"; products: ProductMatch[] }
  | {
      kind: "location";
      code: string;
      warehouseCode: string;
      locationKind: string;
      lines: StockLine[];
    }
  | {
      kind: "serial";
      serial: string;
      matches: {
        serialNo: string;
        sku: string;
        productName: string;
        customerCode: string;
        status: string;
        locationCode: string | null;
        lotNo: string | null;
        expiryDate: string | null;
      }[];
    }
  | { kind: "unknown"; code: string; looksLikeBarcode: boolean };

const inputSchema = z.object({ code: z.string().trim().min(1).max(100) });

function fail<T>(error: ReturnType<typeof actionError>): ActionResult<T> {
  return { ok: false, error };
}

const LINE_SELECT =
  "location_code, warehouse_code, location_kind, customer_code, sku, product_name, unit, lot_no, expiry_date, days_to_expiry, on_hand, unit_cost, value_thb";

type LineRow = {
  location_code: string | null;
  warehouse_code: string | null;
  location_kind: string | null;
  customer_code: string | null;
  sku: string | null;
  product_name: string | null;
  unit: string | null;
  lot_no: string | null;
  expiry_date: string | null;
  days_to_expiry: number | null;
  on_hand: number | null;
  unit_cost: number | null;
  value_thb: number | null;
};

function toLine(row: LineRow): StockLine {
  return {
    locationCode: row.location_code ?? "",
    warehouseCode: row.warehouse_code ?? "",
    locationKind: row.location_kind ?? "",
    customerCode: row.customer_code ?? "",
    sku: row.sku ?? "",
    productName: row.product_name ?? "",
    unit: row.unit ?? "EA",
    lotNo: row.lot_no,
    expiryDate: row.expiry_date,
    daysToExpiry: row.days_to_expiry,
    onHand: row.on_hand ?? 0,
    unitCost: row.unit_cost,
    valueThb: row.value_thb,
  };
}

export async function scanLookupAction(
  input: unknown,
): Promise<ActionResult<ScanLookup>> {
  const auth = await authorizeAction(STAFF);
  if (!auth.ok) return fail(auth.error);
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail(actionError("VALIDATION_FAILED"));
  const code = cleanScan(parsed.data.code);
  const typed = parsed.data.code;
  const scan = parseScan(code);
  const supabase = await createClient();

  // A location QR (or typed location code).
  if (scan.kind === "location" || scan.kind === "unknown") {
    const columns = scan.kind === "location" ? ["qr_code"] : ["code"];
    for (const column of columns) {
      const { data, error } = await supabase
        .from("locations")
        .select("id, code, kind, warehouses(code)")
        .eq(column, scan.kind === "location" ? code : code)
        .limit(1);
      if (error) {
        logger.error("scan.location_failed", error);
        return fail(actionError("UNKNOWN"));
      }
      const location = data?.[0];
      if (location) {
        const stock = await supabase
          .from("v_stock_on_hand")
          .select(LINE_SELECT)
          .eq("location_id", location.id)
          .order("sku")
          .limit(300);
        if (stock.error) {
          logger.error("scan.location_stock_failed", stock.error);
          return fail(actionError("UNKNOWN"));
        }
        return {
          ok: true,
          data: {
            kind: "location",
            code: location.code,
            warehouseCode: location.warehouses?.code ?? "",
            locationKind: location.kind,
            lines: (stock.data ?? []).map((row) => toLine(row as LineRow)),
          },
        };
      }
    }
  }

  // A serial number made by the system (S-...).
  if (scan.kind === "serial") {
    const serial = await serialMatches(code);
    if (!serial.ok) return fail(serial.error);
    if (serial.data.length > 0) {
      return {
        ok: true,
        data: { kind: "serial", serial: code, matches: serial.data },
      };
    }
  }

  // A product: QR code, barcode, material code, or the barcode of a pack size.
  const found = new Map<string, ProductMatch>();
  const candidates = [...new Set([code, typed.trim()])].filter(Boolean);
  for (const candidate of candidates) {
    for (const column of ["qr_code", "barcode", "sku"] as const) {
      const { data, error } = await supabase
        .from("products")
        .select(PRODUCT_SELECT)
        .eq(column, candidate)
        .limit(20);
      if (error) {
        logger.error("scan.product_failed", error);
        return fail(actionError("UNKNOWN"));
      }
      for (const row of (data ?? []) as unknown as ProductRow[]) {
        if (!found.has(row.id)) found.set(row.id, toProductMatch(row, null));
      }
    }
    const { data: packs, error: packError } = await supabase
      .from("product_uoms")
      .select(`uom, products!inner(${PRODUCT_SELECT})`)
      .eq("barcode", candidate)
      .limit(20);
    if (packError) {
      logger.error("scan.pack_failed", packError);
      return fail(actionError("UNKNOWN"));
    }
    for (const pack of (packs ?? []) as unknown as {
      uom: string;
      products: ProductRow;
    }[]) {
      if (!found.has(pack.products.id)) {
        found.set(pack.products.id, toProductMatch(pack.products, pack.uom));
      }
    }
  }
  // The cost and the selling price are not selectable columns; staff read them by function.
  const matches = await withProductPrices(supabase, [...found.values()]);
  if (matches.length > 1) {
    return {
      ok: true,
      data: { kind: "choices", products: matches },
    };
  }
  const only = matches[0];
  if (only) {
    const card = await productCard(only);
    return card.ok
      ? { ok: true, data: { kind: "product", card: card.data } }
      : fail(card.error);
  }

  // A serial number from the manufacturer.
  if (scan.kind === "barcode" || scan.kind === "unknown") {
    const serial = await serialMatches(typed.trim());
    if (!serial.ok) return fail(serial.error);
    if (serial.data.length > 0) {
      return {
        ok: true,
        data: { kind: "serial", serial: typed.trim(), matches: serial.data },
      };
    }
  }

  return {
    ok: true,
    data: {
      kind: "unknown",
      code,
      looksLikeBarcode: /^\S{4,64}$/.test(code),
    },
  };
}

async function serialMatches(
  serial: string,
): Promise<ActionResult<Extract<ScanLookup, { kind: "serial" }>["matches"]>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("serial_lookup", {
    p_serial_no: serial,
  });
  if (error) {
    // Serial numbers are switched off (the default, owner decision 2026-10-13): no code can be a
    // serial, so the scan goes on to "not found" instead of showing "feature disabled".
    if (error.message === "FEATURE_DISABLED") return { ok: true, data: [] };
    return fail(toActionError(error));
  }
  return {
    ok: true,
    data: data.map((row) => ({
      serialNo: row.serial_no,
      sku: row.sku,
      productName: row.product_name,
      customerCode: row.customer_code,
      status: row.status,
      locationCode: row.location_code,
      lotNo: row.lot_no,
      expiryDate: row.expiry_date,
    })),
  };
}

async function productCard(
  product: ProductMatch,
): Promise<ActionResult<ProductCard>> {
  const supabase = await createClient();
  const [stock, moves, summary] = await Promise.all([
    supabase
      .from("v_stock_on_hand")
      .select(LINE_SELECT)
      .eq("product_id", product.id)
      .order("expiry_date", { ascending: true, nullsFirst: false })
      .order("location_code")
      .limit(300),
    supabase
      .from("stock_movements")
      .select(
        "id, created_at, movement_type, qty_change, reason, locations(code), lots(lot_no)",
      )
      .eq("product_id", product.id)
      .order("id", { ascending: false })
      .limit(10),
    supabase.rpc("product_value_summary", { p_product_id: product.id }),
  ]);
  const total = summary.data?.[0];
  if (stock.error || moves.error || summary.error || !total) {
    logger.error(
      "scan.card_failed",
      stock.error ?? moves.error ?? summary.error,
    );
    return fail(actionError("UNKNOWN"));
  }
  const lines = (stock.data ?? []).map((row) => toLine(row as LineRow));
  const totalEa = Number(total.total_on_hand);
  const largest = [...product.uoms].sort(
    (a, b) => b.qtyPerUnit - a.qtyPerUnit,
  )[0];
  return {
    ok: true,
    data: {
      product,
      totalEa,
      packDisplay: formatPackQty(
        totalEa,
        { uom: largest?.uom ?? null, perUnit: largest?.qtyPerUnit ?? null },
        product.unit,
      ),
      valueThb: lines.length === 0 ? null : Number(total.value_thb),
      linesWithoutCost: Number(total.rows_without_cost),
      lines,
      movements: (moves.data ?? []).map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        type: row.movement_type,
        qtyChange: row.qty_change,
        locationCode: row.locations?.code ?? "",
        lotNo: row.lots?.lot_no ?? null,
        reason: row.reason,
      })),
    },
  };
}
