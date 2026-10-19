import "server-only";

import { z } from "zod";

import {
  describeRowError,
  parseTrackingFile,
  toTrackingPayload,
  type ParsedTrackingRow,
} from "@/features/shipments/tracking-file";
import { authorizeAction } from "@/lib/auth";
import { isCarrierCode, type CarrierCode } from "@/lib/carriers";
import { rpc } from "@/lib/db/rpc";
import { createUserDb } from "@/lib/db/server";
import { actionError, toActionError, type ActionError } from "@/lib/errors";
import { MAX_FILE_BYTES } from "@/lib/table-file";

// Shared by the preview and commit route handlers of the tracking number import (นำเข้าเลขพัสดุ).
// The file is parsed here on every request; the database (preview_shipment_tracking and
// import_shipment_tracking) checks every row against the live shipments, and the import saves
// nothing unless every row is good.

export type TrackingImportRequest = {
  defaultCarrier: CarrierCode | null;
  fileName: string;
  bytes: Uint8Array;
  idempotencyKey: string | null;
};

export type RequestFailure = {
  status: number;
  error: ActionError | { message: string };
};

export async function readTrackingImportRequest(
  request: Request,
): Promise<
  | { ok: true; value: TrackingImportRequest }
  | { ok: false; failure: RequestFailure }
> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok)
    return { ok: false, failure: { status: 403, error: auth.error } };

  const tooBig = {
    ok: false as const,
    failure: { status: 413, error: { message: "ไฟล์ใหญ่เกิน 5 MB" } },
  };
  if (
    Number(request.headers.get("content-length") ?? 0) >
    MAX_FILE_BYTES + 64 * 1024
  ) {
    return tooBig;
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
  const carrier = form.get("defaultCarrier");
  const keyOk = key === null || key === "" || z.uuid().safeParse(key).success;
  const carrierOk =
    carrier === null || carrier === "" || isCarrierCode(carrier);
  if (!(file instanceof File) || !keyOk || !carrierOk) {
    return {
      ok: false,
      failure: { status: 400, error: actionError("VALIDATION_FAILED") },
    };
  }
  if (file.size > MAX_FILE_BYTES) return tooBig;
  return {
    ok: true,
    value: {
      defaultCarrier:
        typeof carrier === "string" && carrier !== ""
          ? (carrier as CarrierCode)
          : null,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      idempotencyKey: typeof key === "string" && key !== "" ? key : null,
    },
  };
}

export type TrackingPreviewRow = {
  row: number;
  issueNo: string;
  carrier: string | null;
  tracking: string;
  // shipped = a new number, corrected = replaces the number, unchanged = same as now
  action: "shipped" | "corrected" | "unchanged" | null;
  errors: string[];
};

export type TrackingPreview = {
  headerErrors: string[];
  rows: TrackingPreviewRow[];
};

const answerSchema = z.object({
  applied: z.boolean(),
  count: z.number(),
  errors: z.number(),
  shipped: z.number().optional(),
  corrected: z.number().optional(),
  unchanged: z.number().optional(),
  rows: z.array(
    z.object({
      row: z.number(),
      status: z.enum(["ok", "error"]),
      error: z.string().optional(),
      detail: z.string().optional(),
      action: z.enum(["shipped", "corrected", "unchanged"]).optional(),
    }),
  ),
});

type Answer = z.infer<typeof answerSchema>;

// The parsed rows with the database's verdict added (its "row N" is the position among the rows
// that were sent, so it is turned back into the row of the file).
function mergeRows(
  parsed: ParsedTrackingRow[],
  fileRows: number[],
  answer: Answer | null,
): TrackingPreviewRow[] {
  const byFileRow = new Map<number, Answer["rows"][number]>();
  for (const item of answer?.rows ?? []) {
    const fileRow = fileRows[item.row - 1];
    if (fileRow !== undefined) byFileRow.set(fileRow, item);
  }
  return parsed.map((item) => {
    const verdict = byFileRow.get(item.row);
    const errors = [...item.errors];
    if (verdict?.status === "error" && verdict.error) {
      errors.push(describeRowError(verdict.error, verdict.detail));
    }
    return {
      row: item.row,
      issueNo: item.issueNo,
      carrier: item.carrier,
      tracking: item.tracking,
      action: errors.length === 0 ? (verdict?.action ?? null) : null,
      errors,
    };
  });
}

export async function buildTrackingPreview(
  input: TrackingImportRequest,
): Promise<
  { ok: true; preview: TrackingPreview } | { ok: false; error: string }
> {
  const parsed = await parseTrackingFile(input.fileName, input.bytes, {
    defaultCarrier: input.defaultCarrier,
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.headerErrors.length > 0) {
    return {
      ok: true,
      preview: { headerErrors: parsed.headerErrors, rows: [] },
    };
  }
  const { payload, fileRows } = toTrackingPayload(parsed.rows);
  let answer: Answer | null = null;
  if (payload.length > 0) {
    const supabase = await createUserDb();
    const { data, error } = await rpc(supabase, "preview_shipment_tracking", {
      p_rows: payload,
    });
    if (error) return { ok: false, error: toActionError(error).message };
    const checked = answerSchema.safeParse(data);
    if (!checked.success) {
      return { ok: false, error: actionError("UNKNOWN").message };
    }
    answer = checked.data;
  }
  return {
    ok: true,
    preview: {
      headerErrors: [],
      rows: mergeRows(parsed.rows, fileRows, answer),
    },
  };
}

export type TrackingImportResult =
  | {
      ok: true;
      count: number;
      shipped: number;
      corrected: number;
      unchanged: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      // Set when the database refused rows: the same rows as the preview, with their errors.
      rows?: TrackingPreviewRow[];
    };

export async function commitTrackingImport(
  input: TrackingImportRequest,
): Promise<TrackingImportResult> {
  const parsed = await parseTrackingFile(input.fileName, input.bytes, {
    defaultCarrier: input.defaultCarrier,
  });
  if (!parsed.ok) return { ok: false, status: 422, error: parsed.error };
  if (
    parsed.headerErrors.length > 0 ||
    parsed.rows.length === 0 ||
    parsed.rows.some((row) => row.errors.length > 0)
  ) {
    return {
      ok: false,
      status: 422,
      error: "ไฟล์ยังมีแถวที่ผิด ไม่มีข้อมูลถูกบันทึก กรุณาตรวจไฟล์ใหม่",
    };
  }
  const { payload, fileRows } = toTrackingPayload(parsed.rows);
  const supabase = await createUserDb();
  const { data, error } = await rpc(supabase, "import_shipment_tracking", {
    p_rows: payload,
    p_idempotency_key: input.idempotencyKey ?? crypto.randomUUID(),
  });
  if (error) {
    return { ok: false, status: 422, error: toActionError(error).message };
  }
  const answer = answerSchema.safeParse(data);
  if (!answer.success) {
    return { ok: false, status: 500, error: actionError("UNKNOWN").message };
  }
  if (!answer.data.applied) {
    return {
      ok: false,
      status: 422,
      error: "มีแถวที่ไม่ผ่านการตรวจ ไม่มีข้อมูลถูกบันทึก",
      rows: mergeRows(parsed.rows, fileRows, answer.data),
    };
  }
  return {
    ok: true,
    count: answer.data.count,
    shipped: answer.data.shipped ?? 0,
    corrected: answer.data.corrected ?? 0,
    unchanged: answer.data.unchanged ?? 0,
  };
}
