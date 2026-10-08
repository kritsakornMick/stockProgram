import "server-only";

import { z } from "zod";

import {
  parseLineFile,
  type FileLine,
  type LineKind,
  type ParsedLine,
} from "@/features/stock/line-file";
import { dateString } from "@/features/stock/schemas";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError, type ActionError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { MAX_FILE_BYTES } from "@/lib/table-file";
import { createClient } from "@/lib/supabase/server";
import { rpc } from "@/lib/supabase/rpc";

// Shared by the preview and commit route handlers of the expected-list upload and the stock
// import (file uploads do not fit server actions). Rows are checked here against the same rules
// as the database functions, so the preview can show every bad row with its row number; the
// database still validates again when the data is saved.

const baseSchema = z.object({
  kind: z.enum(["expected", "import"]),
  customerId: z.uuid(),
  warehouseId: z.uuid().nullable(),
});

export type LineRequest = z.infer<typeof baseSchema> & {
  fileName: string;
  bytes: Uint8Array;
  supplierInvoiceNo: string | null;
  activityRef: string | null;
  receivedDate: string | null;
  idempotencyKey: string | null;
};

export type RequestFailure = {
  status: number;
  error: ActionError | { message: string };
};

const optionalField = (value: FormDataEntryValue | null): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

export async function readLineRequest(
  request: Request,
): Promise<
  { ok: true; value: LineRequest } | { ok: false; failure: RequestFailure }
> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok)
    return { ok: false, failure: { status: 403, error: auth.error } };

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES + 64 * 1024) {
    return {
      ok: false,
      failure: { status: 413, error: { message: "ไฟล์ใหญ่เกิน 5 MB" } },
    };
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return {
      ok: false,
      failure: { status: 400, error: actionError("VALIDATION_FAILED") },
    };
  }

  const base = baseSchema.safeParse({
    kind: form.get("kind"),
    customerId: form.get("customerId"),
    warehouseId: optionalField(form.get("warehouseId")),
  });
  const file = form.get("file");
  const receivedDate = optionalField(form.get("receivedDate"));
  const idempotencyKey = optionalField(form.get("idempotencyKey"));
  if (
    !base.success ||
    !(file instanceof File) ||
    (receivedDate !== null && !dateString.safeParse(receivedDate).success) ||
    (idempotencyKey !== null && !z.uuid().safeParse(idempotencyKey).success) ||
    (base.data.kind === "import" && base.data.warehouseId === null)
  ) {
    return {
      ok: false,
      failure: { status: 400, error: actionError("VALIDATION_FAILED") },
    };
  }
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      failure: { status: 413, error: { message: "ไฟล์ใหญ่เกิน 5 MB" } },
    };
  }

  return {
    ok: true,
    value: {
      ...base.data,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      supplierInvoiceNo: optionalField(form.get("supplierInvoiceNo")),
      activityRef: optionalField(form.get("activityRef")),
      receivedDate,
      idempotencyKey,
    },
  };
}

type ProductInfo = {
  id: string;
  sku: string;
  unit: string;
  isActive: boolean;
  trackLots: boolean;
  trackExpiry: boolean;
  trackSerial: boolean;
  packs: Map<string, number>;
};

async function loadProducts(
  customerId: string,
  skus: string[],
): Promise<Map<string, ProductInfo>> {
  const supabase = await createClient();
  const found = new Map<string, ProductInfo>();
  for (let i = 0; i < skus.length; i += 100) {
    const { data, error } = await supabase
      .from("products")
      .select(
        "id, sku, unit, is_active, track_lots, track_expiry, track_serial, product_uoms(uom, qty_per_unit, is_active)",
      )
      .eq("customer_id", customerId)
      .in("sku", skus.slice(i, i + 100));
    if (error) {
      logger.error("lines.products_lookup_failed", error);
      continue;
    }
    for (const row of data ?? []) {
      found.set(row.sku, {
        id: row.id,
        sku: row.sku,
        unit: row.unit,
        isActive: row.is_active,
        trackLots: row.track_lots,
        trackExpiry: row.track_expiry,
        trackSerial: row.track_serial,
        packs: new Map(
          row.product_uoms
            .filter((pack) => pack.is_active)
            .map((pack) => [pack.uom, pack.qty_per_unit]),
        ),
      });
    }
  }
  return found;
}

export type CheckedLine = {
  row: number;
  line: FileLine | null;
  errors: string[];
};

// Applies the database rules to every parsed row and returns Thai errors per row.
export async function checkLines(input: {
  kind: LineKind;
  customerId: string;
  warehouseId: string | null;
  rows: ParsedLine[];
}): Promise<CheckedLine[]> {
  const lines = input.rows.flatMap((row) => (row.values ? [row.values] : []));
  const products = await loadProducts(input.customerId, [
    ...new Set(lines.map((line) => line.sku)),
  ]);

  const supabase = await createClient();

  // Existing lots, to catch a BBD that differs from the lot already stored.
  const lotExpiry = new Map<string, string | null>();
  const lotKeys = lines.flatMap((line) => {
    const product = products.get(line.sku);
    return product && line.lotNo ? [{ product, lotNo: line.lotNo }] : [];
  });
  const productIds = [...new Set(lotKeys.map((key) => key.product.id))];
  for (let i = 0; i < productIds.length; i += 50) {
    const { data, error } = await supabase
      .from("lots")
      .select("product_id, lot_no, expiry_date")
      .in("product_id", productIds.slice(i, i + 50))
      .limit(5000);
    if (error) logger.error("lines.lots_lookup_failed", error);
    for (const lot of data ?? []) {
      lotExpiry.set(`${lot.product_id}\u0000${lot.lot_no}`, lot.expiry_date);
    }
  }

  const locations = new Map<string, { kind: string; isActive: boolean }>();
  if (input.kind === "import" && input.warehouseId) {
    const { data, error } = await supabase
      .from("locations")
      .select("code, kind, is_active")
      .eq("warehouse_id", input.warehouseId)
      .limit(5000);
    if (error) logger.error("lines.locations_lookup_failed", error);
    for (const location of data ?? []) {
      locations.set(location.code, {
        kind: location.kind,
        isActive: location.is_active,
      });
    }
  }

  return input.rows.map((parsed) => {
    const errors = [...parsed.errors];
    const line = parsed.values;
    if (!line) return { row: parsed.row, line: null, errors };

    const product = products.get(line.sku);
    if (!product) {
      errors.push("รหัสสินค้า: ไม่พบสินค้านี้ของเจ้าของสินค้าที่เลือก");
    } else {
      if (!product.isActive) errors.push("สินค้านี้ถูกปิดใช้งานอยู่");
      if (line.uom && line.uom !== product.unit.toUpperCase()) {
        const perUnit = product.packs.get(line.uom);
        if (perUnit === undefined) {
          errors.push(`หน่วย: ไม่พบหน่วยบรรจุ ${line.uom} ของสินค้านี้`);
        } else if (line.qty * perUnit > 1_000_000) {
          errors.push("จำนวนรวมเกิน 1,000,000 ชิ้น");
        }
      }
      if (!product.trackLots && (line.lotNo || line.expiryDate)) {
        errors.push("สินค้านี้ไม่ติดตามล็อต/BBD จึงระบุล็อตหรือ BBD ไม่ได้");
      }
      if (input.kind === "import") {
        if (product.trackSerial) {
          errors.push("สินค้านี้ติดตาม Serial นำเข้าด้วยไฟล์นี้ไม่ได้");
        }
        if (product.trackLots && !line.lotNo) {
          errors.push("เลขล็อต: สินค้านี้ต้องระบุเลขล็อต");
        }
        if (product.trackExpiry && !line.expiryDate) {
          errors.push("BBD: สินค้านี้ต้องระบุวันหมดอายุ");
        }
      }
      if (line.lotNo && line.expiryDate) {
        const key = `${product.id}\u0000${line.lotNo}`;
        if (lotExpiry.has(key) && lotExpiry.get(key) !== line.expiryDate) {
          errors.push(
            `BBD: ล็อต ${line.lotNo} มีอยู่แล้วด้วยวันหมดอายุ ${lotExpiry.get(key) ?? "-"}`,
          );
        }
      }
    }

    if (input.kind === "import") {
      const code = line.locationCode ?? "RECEIVING";
      const location = locations.get(code);
      if (!location) {
        errors.push(`ตำแหน่ง: ไม่พบ ${code} ในคลังที่เลือก`);
      } else if (!location.isActive) {
        errors.push(`ตำแหน่ง: ${code} ถูกปิดใช้งาน`);
      } else if (!["storage", "receiving"].includes(location.kind)) {
        errors.push(`ตำแหน่ง: ${code} เป็นตำแหน่งชนิดที่รับเข้าไม่ได้`);
      }
    }
    return { row: parsed.row, line, errors };
  });
}

export type LinePreviewRow = {
  row: number;
  sku: string;
  qty: number | null;
  uom: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  locationCode: string | null;
  unitCost: string | null;
  costUom: string | null;
  errors: string[];
};

export async function buildLinePreview(input: LineRequest) {
  const parsed = await parseLineFile(input.fileName, input.bytes, input.kind);
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const checked =
    parsed.headerErrors.length > 0
      ? []
      : await checkLines({
          kind: input.kind,
          customerId: input.customerId,
          warehouseId: input.warehouseId,
          rows: parsed.rows,
        });
  const rows: LinePreviewRow[] = checked.map((item) => ({
    row: item.row,
    sku: item.line?.sku ?? "",
    qty: item.line?.qty ?? null,
    uom: item.line?.uom ?? null,
    lotNo: item.line?.lotNo ?? null,
    expiryDate: item.line?.expiryDate ?? null,
    locationCode: item.line?.locationCode ?? null,
    unitCost: item.line?.unitCost ?? null,
    costUom: item.line?.costUom ?? null,
    errors: item.errors,
  }));
  return {
    ok: true as const,
    headerErrors: parsed.headerErrors,
    rows,
    checked,
  };
}

export type ImportCommitResult =
  | {
      ok: true;
      receiptId: string;
      receiptNo: string;
      rows: number;
      qtyEa: number;
    }
  | { ok: false; error: ActionError; status: number };

export async function commitStockImport(
  input: LineRequest,
): Promise<ImportCommitResult> {
  if (input.kind !== "import" || !input.warehouseId) {
    return { ok: false, error: actionError("VALIDATION_FAILED"), status: 400 };
  }
  const preview = await buildLinePreview(input);
  if (!preview.ok) {
    return {
      ok: false,
      error: { code: "VALIDATION_FAILED", message: preview.error },
      status: 422,
    };
  }
  if (
    preview.headerErrors.length > 0 ||
    preview.rows.length === 0 ||
    preview.rows.some((row) => row.errors.length > 0)
  ) {
    return { ok: false, error: actionError("VALIDATION_FAILED"), status: 422 };
  }

  const payload = preview.checked.flatMap((item) =>
    item.line
      ? [
          {
            sku: item.line.sku,
            qty: item.line.qty,
            ...(item.line.uom ? { uom: item.line.uom } : {}),
            ...(item.line.lotNo ? { lot_no: item.line.lotNo } : {}),
            ...(item.line.expiryDate
              ? { expiry_date: item.line.expiryDate }
              : {}),
            ...(item.line.locationCode
              ? { location_code: item.line.locationCode }
              : {}),
            ...(item.line.unitCost
              ? {
                  unit_cost: Number(item.line.unitCost),
                  ...(item.line.costUom ? { cost_uom: item.line.costUom } : {}),
                }
              : {}),
          },
        ]
      : [],
  );

  const supabase = await createClient();
  const { data, error } = await rpc(supabase, "import_stock", {
    p_customer_id: input.customerId,
    p_warehouse_id: input.warehouseId,
    p_supplier_invoice_no: input.supplierInvoiceNo,
    p_activity_ref: input.activityRef,
    p_received_date: input.receivedDate,
    p_rows: payload,
    p_idempotency_key: input.idempotencyKey ?? crypto.randomUUID(),
  });
  if (error) return { ok: false, error: toActionError(error), status: 422 };

  const result = z
    .object({
      receipt_id: z.string(),
      receipt_no: z.string(),
      rows: z.number(),
      qty_ea: z.number(),
    })
    .safeParse(data);
  if (!result.success) {
    return { ok: false, error: actionError("UNKNOWN"), status: 500 };
  }
  return {
    ok: true,
    receiptId: result.data.receipt_id,
    receiptNo: result.data.receipt_no,
    rows: result.data.rows,
    qtyEa: result.data.qty_ea,
  };
}
