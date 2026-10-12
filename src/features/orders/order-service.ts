import "server-only";

import { z } from "zod";

import {
  parseOrderFile,
  type OrderFileLine,
  type ParsedOrderLine,
} from "@/features/orders/order-file";
import { authorizeAction } from "@/lib/auth";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { MAX_FILE_BYTES } from "@/lib/table-file";

// Shared by the preview and commit route handlers of the order import (file uploads do not fit
// server actions). Rows are checked here against the same rules as import_orders, so the preview
// can show every bad row with its number; the database still validates again when it saves.

export type OrderImportRequest = {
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

export async function readOrderImportRequest(
  request: Request,
): Promise<
  | { ok: true; value: OrderImportRequest }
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

type ProductInfo = {
  id: string;
  sku: string;
  unit: string;
  isActive: boolean;
  packs: Map<string, number>;
};

async function loadProducts(
  customerId: string,
  skus: string[],
): Promise<Map<string, ProductInfo>> {
  const supabase = await createUserDb();
  const found = new Map<string, ProductInfo>();
  for (let i = 0; i < skus.length; i += 100) {
    const { data, error } = await supabase
      .from("products")
      .select(
        "id, sku, unit, is_active, product_uoms(uom, qty_per_unit, is_active)",
      )
      .eq("customer_id", customerId)
      .in("sku", skus.slice(i, i + 100));
    if (error) {
      logger.error("orders.import_products_failed", error);
      continue;
    }
    for (const row of data ?? []) {
      found.set(row.sku, {
        id: row.id,
        sku: row.sku,
        unit: row.unit,
        isActive: row.is_active,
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

async function existingOrderNos(
  customerId: string,
  orderNos: string[],
): Promise<Set<string>> {
  const supabase = await createUserDb();
  const found = new Set<string>();
  for (let i = 0; i < orderNos.length; i += 100) {
    const { data, error } = await supabase
      .from("orders")
      .select("order_no")
      .eq("customer_id", customerId)
      .in("order_no", orderNos.slice(i, i + 100));
    if (error) logger.error("orders.import_numbers_failed", error);
    for (const row of data ?? []) found.add(row.order_no);
  }
  return found;
}

export type OrderPreviewRow = {
  row: number;
  orderNo: string;
  recipientName: string;
  sku: string;
  qty: number | null;
  uom: string | null;
  unitPrice: string | null;
  errors: string[];
};

export type Shortage = { sku: string; requested: number; available: number };

export type OrderPreview = {
  headerErrors: string[];
  rows: OrderPreviewRow[];
  shortages: Shortage[];
  orders: number;
  checked: { row: number; line: OrderFileLine | null; errors: string[] }[];
};

export async function buildOrderPreview(
  input: OrderImportRequest,
): Promise<{ ok: true; preview: OrderPreview } | { ok: false; error: string }> {
  const parsed = await parseOrderFile(input.fileName, input.bytes);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.headerErrors.length > 0) {
    return {
      ok: true,
      preview: {
        headerErrors: parsed.headerErrors,
        rows: [],
        shortages: [],
        orders: 0,
        checked: [],
      },
    };
  }

  const lines = parsed.rows.flatMap((row) => (row.values ? [row.values] : []));
  const products = await loadProducts(input.customerId, [
    ...new Set(lines.map((line) => line.sku)),
  ]);
  const existing = await existingOrderNos(input.customerId, [
    ...new Set(lines.map((line) => line.orderNo)),
  ]);

  const needed = new Map<string, number>();
  const checked = parsed.rows.map((row: ParsedOrderLine) => {
    const errors = [...row.errors];
    const line = row.values;
    if (line) {
      const product = products.get(line.sku);
      if (!product) {
        errors.push("รหัสสินค้า: ไม่พบสินค้านี้ของร้านที่เลือก");
      } else {
        if (!product.isActive) errors.push("สินค้านี้ถูกปิดใช้งานอยู่");
        let perUnit = 1;
        if (line.uom && line.uom !== product.unit.toUpperCase()) {
          const pack = product.packs.get(line.uom);
          if (pack === undefined) {
            errors.push(`หน่วย: ไม่พบหน่วยบรรจุ ${line.uom} ของสินค้านี้`);
          } else {
            perUnit = pack;
          }
        }
        if (errors.length === row.errors.length) {
          needed.set(
            product.id,
            (needed.get(product.id) ?? 0) + line.qty * perUnit,
          );
        }
      }
      if (existing.has(line.orderNo)) {
        errors.push(`เลขที่ออเดอร์ ${line.orderNo} มีอยู่แล้วในระบบ`);
      }
    }
    return { row: row.row, line, errors };
  });

  // What can still be promised, checked across the whole file.
  const shortages: Shortage[] = [];
  if (needed.size > 0 && checked.every((item) => item.errors.length === 0)) {
    const supabase = await createUserDb();
    const { data, error } = await rpc(supabase, "available_for_products", {
      p_warehouse_id: input.warehouseId,
      p_product_ids: [...needed.keys()].slice(0, 200),
    });
    if (error) logger.error("orders.import_available_failed", error);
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

  const orders = new Set(lines.map((line) => line.orderNo)).size;
  return {
    ok: true,
    preview: {
      headerErrors: [],
      rows: checked.map((item) => ({
        row: item.row,
        orderNo: item.line?.orderNo ?? "",
        recipientName: item.line?.recipientName ?? "",
        sku: item.line?.sku ?? "",
        qty: item.line?.qty ?? null,
        uom: item.line?.uom ?? null,
        unitPrice: item.line?.unitPrice ?? null,
        errors: item.errors,
      })),
      shortages,
      orders,
      checked,
    },
  };
}

export type OrderImportResult =
  | { ok: true; orders: number; lines: number }
  | { ok: false; error: ActionError; status: number };

export async function commitOrderImport(
  input: OrderImportRequest,
): Promise<OrderImportResult> {
  const built = await buildOrderPreview(input);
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

  const payload = preview.checked.flatMap((item) =>
    item.line
      ? [
          {
            order_no: item.line.orderNo,
            recipient_name: item.line.recipientName,
            recipient_address: item.line.recipientAddress,
            ...(item.line.recipientPhone
              ? { recipient_phone: item.line.recipientPhone }
              : {}),
            ...(item.line.recipientPostcode
              ? { recipient_postcode: item.line.recipientPostcode }
              : {}),
            ...(item.line.note ? { note: item.line.note } : {}),
            sku: item.line.sku,
            qty: item.line.qty,
            ...(item.line.uom ? { uom: item.line.uom } : {}),
            ...(item.line.unitPrice ? { unit_price: item.line.unitPrice } : {}),
          },
        ]
      : [],
  );

  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "import_orders", {
    p_customer_id: input.customerId,
    p_warehouse_id: input.warehouseId,
    p_rows: payload,
    p_idempotency_key: input.idempotencyKey ?? crypto.randomUUID(),
  });
  if (error) return { ok: false, error: toActionError(error), status: 422 };
  const result = z
    .object({ orders: z.number(), lines: z.number() })
    .safeParse(data);
  if (!result.success) {
    return { ok: false, error: actionError("UNKNOWN"), status: 500 };
  }
  return { ok: true, orders: result.data.orders, lines: result.data.lines };
}
