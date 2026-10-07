import "server-only";

import { z } from "zod";

import {
  MAX_FILE_BYTES,
  parseProductFile,
  type ImportRow,
  type ParsedRow,
} from "@/features/products/import-parser";
import { authorizeAction } from "@/lib/auth";
import { actionError, toActionError, type ActionError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

// Shared by the import preview and commit route handlers (file uploads do not fit server
// actions: their body limit is small and this file can be 5 MB).

const requestSchema = z.object({
  customerId: z.uuid(),
  updateExisting: z
    .enum(["true", "false"])
    .transform((value) => value === "true"),
  idempotencyKey: z.uuid().optional(),
});

export type ImportRequest = {
  customerId: string;
  updateExisting: boolean;
  idempotencyKey?: string;
  fileName: string;
  bytes: Uint8Array;
};

export type RequestFailure = {
  status: number;
  error: ActionError | { message: string };
};

export async function readImportRequest(
  request: Request,
): Promise<
  { ok: true; value: ImportRequest } | { ok: false; failure: RequestFailure }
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

  const meta = requestSchema.safeParse({
    customerId: form.get("customerId"),
    updateExisting: form.get("updateExisting") ?? "false",
    idempotencyKey: form.get("idempotencyKey") ?? undefined,
  });
  const file = form.get("file");
  if (!meta.success || !(file instanceof File)) {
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
      ...meta.data,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    },
  };
}

// Looks up which SKUs of the file already exist for the customer (user-scoped client, RLS applies).
export async function findExistingSkus(
  customerId: string,
  skus: string[],
): Promise<Set<string>> {
  const supabase = await createClient();
  const existing = new Set<string>();
  const chunks: string[][] = [];
  for (let i = 0; i < skus.length; i += 100)
    chunks.push(skus.slice(i, i + 100));

  for (let i = 0; i < chunks.length; i += 6) {
    const results = await Promise.all(
      chunks
        .slice(i, i + 6)
        .map((chunk) =>
          supabase
            .from("products")
            .select("sku")
            .eq("customer_id", customerId)
            .in("sku", chunk),
        ),
    );
    for (const { data, error } of results) {
      if (error) logger.error("import.existing_lookup_failed", error);
      for (const row of data ?? []) existing.add(row.sku);
    }
  }
  return existing;
}

export type PreviewRow = {
  row: number;
  sku: string;
  name: string;
  action: "insert" | "update" | null;
  errors: string[];
};

export async function buildPreview(input: ImportRequest) {
  const parsed = await parseProductFile(input.fileName, input.bytes);
  if (!parsed.ok) return { ok: false as const, error: parsed.error };

  const skus = parsed.rows.flatMap((row) =>
    row.values ? [row.values.sku] : [],
  );
  const existing =
    skus.length > 0
      ? await findExistingSkus(input.customerId, skus)
      : new Set<string>();

  const rows: PreviewRow[] = parsed.rows.map((row) => {
    const errors = [...row.errors];
    let action: PreviewRow["action"] = null;
    if (row.values) {
      const exists = existing.has(row.values.sku);
      if (exists && !input.updateExisting) {
        errors.push(
          'รหัสสินค้านี้มีอยู่แล้ว (เลือก "อัปเดตสินค้าเดิม" ถ้าต้องการแก้ไข)',
        );
      } else {
        action = exists ? "update" : "insert";
      }
    }
    return {
      row: row.row,
      sku: row.values?.sku ?? "",
      name: row.values?.name ?? "",
      action: errors.length > 0 ? null : action,
      errors,
    };
  });

  return {
    ok: true as const,
    headerErrors: parsed.headerErrors,
    rows,
    rowsWithValues: parsed.rows,
  };
}

export type CommitResult =
  | { ok: true; inserted: number; updated: number }
  | { ok: false; error: ActionError };

export async function commitImport(
  input: ImportRequest,
  rows: ParsedRow[],
): Promise<CommitResult> {
  const payload: ImportRow[] = rows.flatMap((row) =>
    row.values ? [row.values] : [],
  );
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("import_products", {
    p_customer_id: input.customerId,
    p_rows: payload,
    p_update_existing: input.updateExisting,
    p_idempotency_key: input.idempotencyKey ?? crypto.randomUUID(),
  });
  if (error) return { ok: false, error: toActionError(error) };

  const result = z
    .object({ inserted: z.number(), updated: z.number() })
    .safeParse(data);
  if (!result.success) {
    logger.error("import.bad_rpc_result", {
      message: "unexpected response shape",
    });
    return { ok: false, error: actionError("UNKNOWN") };
  }
  return { ok: true, ...result.data };
}
