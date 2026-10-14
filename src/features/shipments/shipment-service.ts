import "server-only";

import { z } from "zod";

import {
  countShipments,
  mapDatabaseRows,
  parseShipmentFile,
  toImportRows,
  type ParsedShipmentRow,
} from "@/features/shipments/shipment-file";
import { authorizeAction } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { MAX_FILE_BYTES } from "@/lib/table-file";

// Shared by the preview and commit route handlers of the shipment import (file uploads do not fit
// server actions). Rows are checked here against the rules of import_shipments, so the preview can
// show every bad row with its number; the database still validates again when it saves.

export type ShipmentImportRequest = {
  customerId: string;
  warehouseId: string;
  fileName: string;
  bytes: Uint8Array;
  idempotencyKey: string | null;
};

export type RequestFailure = {
  status: number;
  error: ActionError | { message: string };
};

export async function readShipmentImportRequest(
  request: Request,
): Promise<
  | { ok: true; value: ShipmentImportRequest }
  | { ok: false; failure: RequestFailure }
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
  const file = form.get("file");
  const key = form.get("idempotencyKey");
  const base = z
    .object({ customerId: z.uuid(), warehouseId: z.uuid() })
    .safeParse({
      customerId: form.get("customerId"),
      warehouseId: form.get("warehouseId"),
    });
  const keyOk = key === null || key === "" || z.uuid().safeParse(key).success;
  if (!base.success || !(file instanceof File) || !keyOk) {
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
      idempotencyKey: typeof key === "string" && key !== "" ? key : null,
    },
  };
}

type ProductInfo = { id: string; sku: string; isActive: boolean };

async function loadProducts(
  customerId: string,
  skus: string[],
): Promise<Map<string, ProductInfo>> {
  const supabase = await createUserDb();
  const found = new Map<string, ProductInfo>();
  for (let i = 0; i < skus.length; i += 100) {
    const { data, error } = await supabase
      .from("products")
      .select("id, sku, is_active")
      .eq("customer_id", customerId)
      .in("sku", skus.slice(i, i + 100));
    if (error) {
      logger.error("shipments.import_products_failed", error);
      continue;
    }
    for (const row of data ?? []) {
      found.set(row.sku, { id: row.id, sku: row.sku, isActive: row.is_active });
    }
  }
  return found;
}

export type ShipmentPreviewRow = {
  row: number;
  ref: string | null;
  recipient: string;
  sku: string;
  qty: number | null;
  errors: string[];
};

export type Shortage = { sku: string; requested: number; available: number };

export type ShipmentPreview = {
  headerErrors: string[];
  rows: ShipmentPreviewRow[];
  shortages: Shortage[];
  shipments: number;
  checked: ParsedShipmentRow[];
};

export async function buildShipmentPreview(
  input: ShipmentImportRequest,
): Promise<
  { ok: true; preview: ShipmentPreview } | { ok: false; error: string }
> {
  const parsed = await parseShipmentFile(input.fileName, input.bytes);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.headerErrors.length > 0) {
    return {
      ok: true,
      preview: {
        headerErrors: parsed.headerErrors,
        rows: [],
        shortages: [],
        shipments: 0,
        checked: [],
      },
    };
  }

  const lines = parsed.rows.flatMap((row) => (row.values ? [row.values] : []));
  const products = await loadProducts(input.customerId, [
    ...new Set(lines.map((line) => line.sku)),
  ]);

  // The same checks as the database makes, so a bad row is named before anything is saved.
  const needed = new Map<string, number>();
  const checked: ParsedShipmentRow[] = parsed.rows.map((item) => {
    const errors = [...item.errors];
    const line = item.values;
    if (line) {
      const product = products.get(line.sku);
      if (!product) {
        errors.push("รหัสสินค้า: ไม่พบสินค้านี้ของเจ้าของสินค้าที่เลือก");
      } else if (!product.isActive) {
        errors.push("สินค้านี้ถูกปิดใช้งานอยู่");
      } else if (errors.length === item.errors.length) {
        needed.set(product.id, (needed.get(product.id) ?? 0) + line.qty);
      }
    }
    return { row: item.row, values: item.values, errors };
  });

  // What can still be sent, checked across the whole file (stock minus what open orders hold).
  const shortages: Shortage[] = [];
  if (needed.size > 0 && checked.every((item) => item.errors.length === 0)) {
    const supabase = await createUserDb();
    const { data, error } = await rpc(supabase, "available_for_products", {
      p_warehouse_id: input.warehouseId,
      p_product_ids: [...needed.keys()].slice(0, 200),
    });
    if (error) logger.error("shipments.import_available_failed", error);
    const skuOf = new Map([...products.values()].map((p) => [p.id, p.sku]));
    for (const row of data ?? []) {
      const requested = needed.get(row.product_id) ?? 0;
      if (requested > Math.max(row.available, 0)) {
        shortages.push({
          sku: skuOf.get(row.product_id) ?? "",
          requested,
          available: Math.max(row.available, 0),
        });
      }
    }
  }

  return {
    ok: true,
    preview: {
      headerErrors: [],
      rows: checked.map((item) => ({
        row: item.row,
        ref: item.values?.ref ?? null,
        recipient: item.values?.name ?? "",
        sku: item.values?.sku ?? "",
        qty: item.values?.qty ?? null,
        errors: item.errors,
      })),
      shortages,
      shipments: countShipments(checked),
      checked,
    },
  };
}

export type ShipmentImportResult =
  | { ok: true; shipments: number; issueNos: string[] }
  | { ok: false; error: ActionError; status: number };

const importedSchema = z.object({
  count: z.number(),
  shipments: z.array(z.object({ issue_no: z.string() })),
});

export async function commitShipmentImport(
  input: ShipmentImportRequest,
): Promise<ShipmentImportResult> {
  const built = await buildShipmentPreview(input);
  if (!built.ok) {
    return {
      ok: false,
      error: { code: "VALIDATION_FAILED", message: built.error },
      status: 422,
    };
  }
  const { preview } = built;
  if (
    preview.headerErrors.length > 0 ||
    preview.rows.length === 0 ||
    preview.rows.some((row) => row.errors.length > 0) ||
    preview.shortages.length > 0
  ) {
    return { ok: false, error: actionError("VALIDATION_FAILED"), status: 422 };
  }

  const { payload, fileRows } = toImportRows(preview.checked);
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "import_shipments", {
    p_customer_id: input.customerId,
    p_warehouse_id: input.warehouseId,
    p_rows: payload,
    p_idempotency_key: input.idempotencyKey ?? crypto.randomUUID(),
  });
  if (error) {
    const mapped = toActionError(error);
    return {
      ok: false,
      error: {
        ...mapped,
        detail: mapped.detail
          ? mapDatabaseRows(mapped.detail, fileRows)
          : mapped.detail,
      },
      status: 422,
    };
  }
  const result = importedSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: actionError("UNKNOWN"), status: 500 };
  }
  return {
    ok: true,
    shipments: result.data.count,
    issueNos: result.data.shipments.map((item) => item.issue_no),
  };
}
